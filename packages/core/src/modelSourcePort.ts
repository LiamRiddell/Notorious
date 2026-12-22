/**
 * @module
 * What the core needs to ask a model a question (#107, ADR-0213), and the source that has none.
 * A question reaches the network, which the core worker may not: the shell host starts a model
 * worker for each call, fenced to the one host of the model asked and nothing else
 * (apps/desktop/modelThread.ts), and the core reaches it through the host (coreService.ts). A
 * core with no host to ask uses NO_MODEL_SOURCE, which refuses every call by name.
 *
 * ```mermaid
 * flowchart LR
 *   CORE["Core: key from the key store"] -->|"model.complete"| HOST["Shell host"]
 *   HOST -->|"start, net: the model's host only"| WORKER["Model worker"]
 *   WORKER -->|"POST"| PROVIDER["The person's provider"]
 *   WORKER -->|"text, or one fixed reason"| HOST
 *   HOST --> CORE
 * ```
 */
import { check, ownField } from "@notorious/validation";
import {
  MODEL_FAILURES,
  MODEL_TOOL_CALLS,
  type ModelCall,
  type ModelOutcome,
} from "./modelProvider.ts";
import { messageText } from "@notorious/protocol";
import type { TurnSource } from "./turnSourcePort.ts";
import type { Discovery } from "@notorious/ai-providers/discovery";
import type { DiscoverCall } from "./modelDiscover.ts";
import { MAX_REPLY_TEXT } from "./modelProvider.ts";

/**
 * The model worker's module.
 */
export const MODEL_WORKER_URL: URL = new URL("./modelWorker.ts", import.meta.url);

/**
 * How long the core waits for one call: the adapter's own limit and a little more, so the
 * adapter's fixed "took too long" reason arrives before this gives up.
 */
export const MODEL_TIMEOUT_MS = 130_000;

/**
 * Where the core's answers from models come from: whether a model can be reached from here, and
 * one call, answered with the reply text or one fixed reason. A call never rejects.
 */
export interface ModelSource {
  readonly available: boolean;
  /**
   * Where the chat's turns run (ADR-0536); a source without it cannot run a turn.
   */
  readonly turns?: TurnSource;
  complete(call: ModelCall, timeoutMs?: number): Promise<ModelOutcome>;
  /**
   * Asks a provider for its models in a worker fenced to its one host and port (ADR-0539 decision
   * 3). Never rejects: no list is a reason. A source without it cannot discover.
   */
  discover?(call: DiscoverCall, timeoutMs?: number): Promise<Discovery>;
}

/**
 * The source of a core with no host to ask: never available, and every call refused with the
 * reason a person is told when a provider cannot be reached.
 */
export const NO_MODEL_SOURCE: ModelSource = {
  available: false,
  complete: () =>
    Promise.resolve({ ok: false, reason: "The provider could not be reached." } as const),
};

/**
 * Reads an outcome the host answered. The host is a different thread, so what it sends is read
 * like any input: a reply is cut to the limit with hidden characters out, and a failure must be
 * one of the fixed reasons or it is read as the provider being unreachable, so no text of
 * another's making reaches the person as a reason. Tool calls are read against their schema, and a
 * list that does not read makes the whole outcome unreachable rather than a reply cut short.
 */
export function readOutcome(value: unknown): ModelOutcome {
  const unreachable = { ok: false, reason: "The provider could not be reached." } as const;
  if (typeof value !== "object" || value === null) return unreachable;
  if (ownField(value, "ok") === true) {
    const reply = ownField(value, "text");
    if (typeof reply !== "string") return unreachable;
    const text = messageText(reply, MAX_REPLY_TEXT);
    const asked = ownField(value, "calls");
    if (asked === undefined) return { ok: true, text };
    const calls = check(MODEL_TOOL_CALLS, asked);
    if (!calls.ok) return unreachable;
    return calls.value.length === 0 ? { ok: true, text } : { ok: true, text, calls: calls.value };
  }
  const reason = ownField(value, "reason");
  const known = MODEL_FAILURES.find((failure) => failure === reason);
  return known === undefined ? unreachable : { ok: false, reason: known };
}
