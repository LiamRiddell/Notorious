/**
 * @module
 * Asking a model for the core (#107, ADR-0213). The core worker reaches no network beyond this
 * computer, so when it asks a model a question the shell host starts a model worker for that
 * one call, fenced to the one host of the model asked (and its one port) and nothing else, and
 * hands back what it answers. The host holds the process's wider network grant and nothing
 * else uses it: the host never fetches, only starts workers, and each worker gets one host.
 *
 * The key travels in the core's message to the host and the host's message to the worker, and
 * no further. It is never kept, logged or put in a reply, and a failure is one of the adapter's
 * fixed sentences, which hold neither the key nor the address.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Core
 *   participant Host as Shell host
 *   participant Worker as Model worker
 *   Core->>Host: model.complete (the call, the key)
 *   Host->>Worker: start, fenced to the model's host and port
 *   Host->>Worker: model.complete
 *   Worker-->>Host: model.completed (the text, or one fixed reason)
 *   Host->>Worker: close
 *   Host-->>Core: the outcome
 * ```
 */
import {
  callAddress,
  DISCOVER_TIMEOUT_MS,
  type DiscoverCall,
  MODEL_TIMEOUT_MS,
  MODEL_WORKER_URL,
  type ModelCall,
  type ModelOutcome,
  type ModelSource,
  readDiscovery,
  readOutcome,
  type RunningThread,
  startThread,
  type ThreadSpecification,
  type TurnSource,
  UNREACHABLE_DISCOVERY,
  withinLimits,
} from "@notorious/core";
import type { Discovery } from "@notorious/ai-providers/discovery";
import { StreamFetcher } from "./streamThread.ts";
import { NotoriousError, UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";

/**
 * The most calls that run at once; a further call waits its turn.
 */
export const MAX_MODEL_CALLS = 3;

/**
 * The reason a call that could not be made at all is given.
 */
const UNREACHABLE: ModelOutcome = { ok: false, reason: "The provider could not be reached." };

/**
 * The reason a call that is not a call this host will make is given.
 */
const INVALID: ModelOutcome = { ok: false, reason: "The request was not valid." };

/**
 * The network permission that fences a worker to a model's host and its one port, or null when
 * the endpoint is not one a call may go to. `https` without a port means 443 and `http` (only
 * on this computer) means 80, so a worker never holds a host with every port.
 */
export function modelFence(endpoint: string): string | null {
  const local = endpoint.startsWith("http://");
  if (callAddress(endpoint, local) === null) return null;
  const url = new URL(endpoint);
  const port = url.port === "" ? (url.protocol === "https:" ? "443" : "80") : url.port;
  return `${url.hostname}:${port}`;
}

/**
 * The model worker for one call: it may reach `fence` and read nothing but its own code.
 */
export function modelThread(fence: string): ThreadSpecification {
  return {
    role: "model",
    module: MODEL_WORKER_URL,
    access: () => ({ read: [], write: [], net: [fence] }),
  };
}

/**
 * True when this process may reach a host beyond this computer, so it can start a worker that
 * does.
 */
export function modelsAvailable(): boolean {
  return Deno.permissions.querySync({ name: "net", host: "example.com" }).state === "granted";
}

/**
 * Starts the model worker fenced to `fence`; the tests pass their own.
 */
export type ModelStarter = (fence: string) => Promise<RunningThread>;

/**
 * The models as the host asks them: each call in its own fenced worker, at most MAX_MODEL_CALLS
 * at once. A call never rejects.
 */
export class ModelFetcher implements ModelSource {
  readonly available: boolean;
  /**
   * Where the chat's turns run (ADR-0536): each in a stream worker of its own.
   */
  readonly turns: TurnSource;
  readonly #start: ModelStarter;
  readonly #waiting: Array<() => void> = [];
  #running = 0;

  constructor(
    available: boolean = modelsAvailable(),
    start?: ModelStarter,
    turns?: TurnSource,
  ) {
    this.available = available;
    this.turns = turns ?? new StreamFetcher(available);
    this.#start = start ??
      ((fence) => startThread(modelThread(fence), { vault: "", searchIndex: "" }));
  }

  /**
   * The model's answer to `call`, or one fixed reason.
   */
  async complete(call: ModelCall, timeoutMs: number = MODEL_TIMEOUT_MS): Promise<ModelOutcome> {
    const fence = modelFence(call.endpoint);
    if (!this.available) return UNREACHABLE;
    if (fence === null || !withinLimits(call.messages, call.tools)) return INVALID;
    await this.#turn();
    try {
      return await this.#ask(fence, call, timeoutMs);
    } finally {
      this.#running -= 1;
      this.#waiting.shift()?.();
    }
  }

  /**
   * The models a provider lists, asked in a worker fenced to its one host and port (ADR-0539), or
   * the one reason there is no list. A call never rejects.
   */
  async discover(call: DiscoverCall, timeoutMs: number = DISCOVER_TIMEOUT_MS): Promise<Discovery> {
    const fence = modelFence(call.endpoint);
    if (!this.available || fence === null) return UNREACHABLE_DISCOVERY;
    await this.#turn();
    let thread: RunningThread | undefined;
    try {
      thread = await this.#start(fence);
      const { endpoint, kind, key } = call;
      const reply = await thread.channel.call(
        { type: "model.discover", endpoint, kind, key },
        [],
        timeoutMs,
      );
      return readDiscovery(reply["discovery"]);
    } catch (error) {
      // As for a question: the thread's failure can hold the call and its key, so it is neither
      // logged nor kept; only the reason leaves here.
      if (!(error instanceof NotoriousError)) logError(modelThreadFault(error));
      return UNREACHABLE_DISCOVERY;
    } finally {
      thread?.channel.close();
      this.#running -= 1;
      this.#waiting.shift()?.();
    }
  }

  async #turn(): Promise<void> {
    if (this.#running >= MAX_MODEL_CALLS) {
      await new Promise<void>((resolve) => this.#waiting.push(resolve));
    }
    this.#running += 1;
  }

  async #ask(fence: string, call: ModelCall, timeoutMs: number): Promise<ModelOutcome> {
    let thread: RunningThread | undefined;
    try {
      thread = await this.#start(fence);
      const { endpoint, model, key, messages, tools } = call;
      const reply = await thread.channel.call(
        {
          type: "model.complete",
          endpoint,
          model,
          key,
          messages,
          ...(tools === undefined ? {} : { tools }),
        },
        [],
        timeoutMs,
      );
      return readOutcome(reply["outcome"]);
    } catch (error) {
      // Any failure of the thread is answered as unreachable, and on purpose its error is
      // neither logged nor kept: it can hold the call, its key among it, so only the fixed reason
      // leaves here. The thread and its channel fail with typed errors; anything else is a fault,
      // logged by its kind alone.
      if (!(error instanceof NotoriousError)) logError(modelThreadFault(error));
      return UNREACHABLE;
    } finally {
      thread?.channel.close();
    }
  }
}

/**
 * The log entry of a model thread failing in a way it never should: the kind of what it threw
 * and nothing else, since its message or cause can hold the call and its key.
 */
export function modelThreadFault(thrown: unknown): UnexpectedError {
  const kind = thrown instanceof Error ? thrown.name : typeof thrown;
  return new UnexpectedError({
    message: "the model thread failed in a way it never should",
    part: "shell",
    context: { kind: kind.slice(0, 40) },
  });
}
