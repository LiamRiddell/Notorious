/**
 * @module
 * Running the chat's turns for the core (agent chat step 6, ADR-0536, ADR-0532). The core worker
 * reaches no network beyond this computer, so when it starts a turn the shell host starts a stream
 * worker for that one turn, fenced to the one host and port of the model asked and nothing else
 * (and, of the system, the host name the AI SDK reads when it loads), and hands the core what the
 * worker reports. The host never calls a model itself.
 *
 * A turn is one thread: it starts with the turn, ends with it and is closed, so a worker that
 * crashes takes only its own turn and the next turn starts a fresh one. A worker that stops or
 * stalls ends its turn as failed with the code of a model that cannot be reached, never as a
 * hang; the person's Stop is a message to the worker and, when the worker does not answer it, a
 * timer in the core that ends the turn anyway (`hostTurns.ts`).
 *
 * The key travels in the core's message to the host and the host's message to the worker, and no
 * further: it is never kept, logged or put in a report, and a failure is a code from a table of
 * ours, never a word the model's server sent.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Core
 *   participant Host as Shell host
 *   participant Worker as Stream worker (fenced)
 *   Core->>Host: turn.start (history, tools, key)
 *   Host->>Worker: start, net: the model's host and port only
 *   Host->>Worker: stream.start
 *   Worker-->>Host: stream.event, tool.call
 *   Host-->>Core: turn.report
 *   Core->>Host: turn.tool
 *   Host->>Worker: tool.result
 *   Worker-->>Host: stream.ended
 *   Host-->>Core: turn.report ended
 *   Host->>Worker: close
 * ```
 */
import {
  readTurnReport,
  type RunningThread,
  startThread,
  type ThreadSpecification,
  type TurnCall,
  type TurnHandle,
  type TurnReport,
  type TurnSource,
} from "@notorious/core";
import { checkModelAddress, STREAM_WORKER_URL } from "@notorious/ai-providers/host";
import { ownField } from "@notorious/validation";
import { NotoriousError, UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";

/**
 * The most turns running at once on this host: a chat runs one turn at a time, so a few windows
 * and an agent or two fit, and a turn past it is refused by name rather than left to queue.
 */
export const MAX_STREAM_TURNS = 4;

/**
 * How long a turn may go without one message of its worker before the host ends it as failed, in
 * milliseconds: past the longest wait the worker itself keeps for a model's first word (five
 * minutes for a model on this computer, which may be loading), so a worker that is still working
 * is never cut short and one that was stopped without a word is not waited on for ever.
 */
export const QUIET_LIMIT_MS = 330_000;

/**
 * Starts the stream worker thread for a turn, fenced to `fence`.
 */
export type StreamStarter = (fence: string) => Promise<RunningThread>;

/**
 * The stream worker as a thread: its module, and only the host and port of the model on the
 * network, no file, no environment, nothing to run, and of the system the host name alone.
 */
export function streamThread(fence: string): ThreadSpecification {
  return {
    role: "model",
    module: STREAM_WORKER_URL,
    access: () => ({ read: [], write: [], net: [fence], sys: ["hostname"] }),
  };
}

/**
 * The report for a turn that ends as failed with `code`.
 */
function failedWith(code: string): TurnReport {
  return { kind: "ended", outcome: "failed", code };
}

/**
 * The most characters of the model's words one report carries; a longer piece (a server that does
 * not stream sends its whole reply at once) goes as several reports, in order.
 */
export const REPORT_PIECE = 16_000;

/**
 * `text` in pieces of at most `REPORT_PIECE` characters, none cut between the two halves of a
 * character that takes two code units.
 */
export function piecesOf(text: string): string[] {
  const pieces: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + REPORT_PIECE);
    const last = text.charCodeAt(end - 1);
    // A high surrogate at the cut belongs with the low one after it.
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end -= 1;
    pieces.push(text.slice(start, end));
    start = end;
  }
  return pieces;
}

/**
 * What a message of the worker means for the core, as reports that have been read: none for a
 * message that says nothing the core needs (the worker's ready notice), several for a long piece
 * of the model's words.
 */
function reportsOf(data: Readonly<Record<string, unknown>>): TurnReport[] {
  const event = ownField(data, "event");
  if (
    ownField(data, "type") === "stream.event" && ownField(event, "type") === "text" &&
    typeof ownField(event, "text") === "string"
  ) {
    const text = String(ownField(event, "text"));
    return piecesOf(text).flatMap((piece) => {
      const report = readTurnReport({ kind: "event", event: { type: "text", text: piece } });
      return report === null ? [] : [report];
    });
  }
  const report = reportOf(data);
  return report === null ? [] : [report];
}

/**
 * What a message of the worker means for the core, as one report that has been read; null for a
 * message that says nothing the core needs.
 */
function reportOf(data: Readonly<Record<string, unknown>>): TurnReport | null {
  const type = ownField(data, "type");
  if (type === "stream.event") {
    return readTurnReport({ kind: "event", event: ownField(data, "event") });
  }
  if (type === "tool.call") {
    return readTurnReport({
      kind: "tool",
      callId: ownField(data, "callId"),
      name: ownField(data, "name"),
      input: ownField(data, "input"),
    });
  }
  if (type === "stream.ended") {
    const code = ownField(data, "code");
    const truncated = ownField(data, "truncated");
    return readTurnReport({
      kind: "ended",
      outcome: ownField(data, "outcome"),
      code: typeof code === "string" ? code : null,
      ...(truncated === undefined ? {} : { truncated }),
    });
  }
  return null;
}

/**
 * The turns of this host, each in a worker of its own.
 */
export class StreamFetcher implements TurnSource {
  readonly available: boolean;
  readonly #start: StreamStarter;
  readonly #quiet: number;
  #running = 0;

  constructor(available: boolean, start?: StreamStarter, quietMilliseconds = QUIET_LIMIT_MS) {
    this.available = available;
    this.#quiet = quietMilliseconds;
    this.#start = start ??
      ((fence) => startThread(streamThread(fence), { vault: "", searchIndex: "" }));
  }

  /**
   * How many turns are running now.
   */
  get running(): number {
    return this.#running;
  }

  start(call: TurnCall, onReport: (report: TurnReport) => void): TurnHandle {
    const turn = new RunningTurn(onReport, this.#quiet);
    if (!this.available) {
      queueMicrotask(() => turn.end(failedWith("model.unreachable")));
    } else if (this.#running >= MAX_STREAM_TURNS) {
      queueMicrotask(() => turn.end(failedWith("model.request-refused")));
    } else {
      this.#running += 1;
      void this.#run(call, turn).finally(() => {
        this.#running -= 1;
      });
    }
    return turn.handle;
  }

  /**
   * Starts the worker and the turn in it, and leaves the rest to the worker's messages. Whatever
   * goes wrong before the first message ends the turn as failed.
   */
  async #run(call: TurnCall, turn: RunningTurn): Promise<void> {
    let thread: RunningThread | undefined;
    try {
      // The address is checked here for the fence and again in the worker for the call: the
      // worker is the one that refuses, this only names the one host and port to hold it to.
      const address = checkModelAddress(call.endpoint);
      thread = await this.#start(address.fence);
      turn.attach(thread, call, address.base);
      await turn.finished;
    } catch (error) {
      // The failure can hold the call and its key, so only its code leaves, and it is logged by
      // its kind (a typed error of ours says its own).
      if (!(error instanceof NotoriousError)) logError(streamFault(error));
      turn.end(failedWith(error instanceof NotoriousError ? error.code : "model.unreachable"));
    } finally {
      thread?.channel.close();
    }
  }
}

/**
 * One turn on the host: where its reports go, the thread it runs in and whether it has ended.
 */
export class RunningTurn {
  readonly handle: TurnHandle;
  readonly finished: Promise<void>;
  readonly #onReport: (report: TurnReport) => void;
  #settle: () => void = () => {};
  #ended = false;
  #thread: RunningThread | null = null;
  #stream: { readonly id: number; readonly end: () => void } | null = null;
  #stopped = false;
  /**
   * The calls the model asked for that the core has not answered: while one is out, the worker is
   * waiting on the core (a slow tool, a person deciding), so its silence is not a failure.
   */
  readonly #calls = new Set<string>();
  readonly #quietMilliseconds: number;
  #quiet: ReturnType<typeof setTimeout> | null = null;

  constructor(onReport: (report: TurnReport) => void, quietMilliseconds: number) {
    this.#onReport = onReport;
    this.#quietMilliseconds = quietMilliseconds;
    this.finished = new Promise<void>((resolve) => {
      this.#settle = resolve;
    });
    this.handle = {
      answer: (callId, ok, text) => {
        this.#post({ type: "tool.result", callId, ok, text });
        // The core's answer ends the wait on its call, and the worker's silence counts again.
        this.#calls.delete(callId);
        if (!this.#ended && this.#stream !== null) this.#listen();
      },
      stop: () => {
        this.#stopped = true;
        this.#post({ type: "stream.stop" });
      },
    };
  }

  /**
   * Starts the turn in `thread`: the start message with the address, and the stream the worker's
   * messages come back on. A thread that fails ends the turn.
   */
  attach(thread: RunningThread, call: TurnCall, address: string): void {
    // A turn that ended before its worker was ready (Stop's timer, a failed channel) sends nothing:
    // the key goes to no worker and no timer is armed.
    if (this.#ended) return;
    this.#thread = thread;
    const { channel } = thread;
    channel.onFailure(() => this.end(failedWith("model.unreachable")));
    // The worker's refusal of the start message has no id: it is a notice for the whole thread.
    channel.onNotice((data) => {
      if (ownField(data, "type") === "stream.refused") {
        this.end(failedWith("model.request-refused"));
      }
    });
    this.#stream = channel.stream(
      {
        type: "stream.start",
        shape: call.shape,
        address,
        model: call.model,
        key: call.key,
        messages: call.messages,
        tools: call.tools,
      },
      (data) => this.#heard(data),
    );
    this.#listen();
    // A stop pressed before the worker was ready goes now.
    if (this.#stopped) this.#post({ type: "stream.stop" });
  }

  /**
   * Starts, or starts again, the wait for the worker's next message: a worker that goes silent
   * past the limit has stopped, and the turn ends as failed.
   */
  #listen(): void {
    if (this.#quiet !== null) clearTimeout(this.#quiet);
    if (this.#calls.size > 0) return;
    this.#quiet = setTimeout(
      () => this.end(failedWith("model.unreachable")),
      this.#quietMilliseconds,
    );
  }

  /**
   * Hears one message of the worker for this turn.
   */
  #heard(data: Readonly<Record<string, unknown>>): void {
    if (this.#ended) return;
    this.#listen();
    for (const report of reportsOf(data)) {
      if (this.#ended) return;
      if (report.kind === "ended") this.end(report);
      else {
        if (report.kind === "tool") {
          this.#calls.add(report.callId);
          this.#listen();
        }
        this.#onReport(report);
      }
    }
  }

  /**
   * Posts a message about this turn to the worker, with the turn's id.
   */
  #post(message: Readonly<Record<string, unknown>> & { readonly type: string }): void {
    if (this.#ended || this.#thread === null || this.#stream === null) return;
    try {
      this.#thread.channel.post({ ...message, id: this.#stream.id });
    } catch (error) {
      // A channel that is closed has nothing left to stop: the failure listener ends the turn.
      if (!(error instanceof NotoriousError)) logError(streamFault(error));
    }
  }

  /**
   * Ends the turn once with `report`, and lets its thread go.
   */
  end(report: TurnReport): void {
    if (this.#ended) return;
    this.#ended = true;
    if (this.#quiet !== null) clearTimeout(this.#quiet);
    this.#stream?.end();
    this.#onReport(report);
    this.#settle();
  }
}

/**
 * The log entry of a host failure of a kind it never should have: the kind of what was thrown and
 * nothing else, since its message or cause can hold the call and its key.
 */
function streamFault(thrown: unknown): UnexpectedError {
  const kind = thrown instanceof Error ? thrown.name : typeof thrown;
  return new UnexpectedError({
    message: "the stream thread failed in a way it never should",
    part: "shell",
    context: { kind: kind.slice(0, 40) },
  });
}
