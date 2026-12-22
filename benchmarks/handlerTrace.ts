/**
 * @module
 * Names what runs when a thread stalls (#1532): a benchmark that hosts the core on its own thread
 * asks `traceHandlers` to time every message handler and timer callback the thread runs, and
 * `stallsOf` to say, for a stall the benchmark saw, which of them started inside it. A stall with
 * none is a continuation of a promise, whose work follows the handler that settled it.
 *
 * Only the benchmark's own thread is traced: workers run their own handlers, and what a handler
 * says of a message is its `type`, `method`, `kind` or `command` field (never its contents), so a
 * report holds names and times only. Nothing here is imported by the app.
 *
 * ```mermaid
 * flowchart LR
 *   EVENT["message event, timer"] --> WRAP["wrapped listener: start, end"]
 *   WRAP --> LOG["log: label, start, duration"]
 *   STALL["a stall from t0 to t1"] --> ASK["stallsOf"]
 *   LOG --> ASK
 *   ASK --> NAMES["handlers that started in it, longest first"]
 * ```
 */
import { roundToTenth } from "./sampling.ts";

/**
 * One handler run: what it was, when it started and how long it ran.
 */
export interface HandlerRun {
  readonly label: string;
  readonly startMs: number;
  readonly durationMs: number;
}

/**
 * The most runs kept: a run of ten minutes of messages cannot grow the log without end.
 */
export const MAX_RUNS = 200_000;

/**
 * The runs of at least this long are kept, so the log holds the slow ones and a count of the rest.
 */
export const KEEP_FROM_MS = 1;

/**
 * What a message says of itself: its `type`, `method`, `kind` or `command` when that is a short
 * string, else the names of its first fields. Never a value from inside it.
 */
export function labelOf(data: unknown): string {
  if (typeof data !== "object" || data === null) return typeof data;
  // A link's batch (`[[to, kind, message], ...]`) is named by its size and its first message.
  if (Array.isArray(data)) {
    const frame: unknown = data[0];
    const message: unknown = Array.isArray(frame) && frame.length === 3 ? frame[2] : undefined;
    return message === undefined
      ? `list of ${data.length}`
      : `batch of ${data.length}, ${labelOf(message)}`;
  }
  for (const key of ["type", "method", "kind", "command"]) {
    // Own data fields only: a getter is never run to name a message.
    const value: unknown = Object.getOwnPropertyDescriptor(data, key)?.value;
    if (typeof value === "string" && value.length <= 80) return `${value}${sizesOf(data)}`;
  }
  return `{${Object.keys(data).slice(0, 4).join(",")}}`;
}

/**
 * The sizes a message carries, as numbers only: the bytes of its `update`, and how many of its
 * `commits`, `blocks`, `set` and `released` there are, as ` (12 KB, 2 commits)`; empty when it
 * carries none. Own data fields only, and never a value from inside.
 */
export function sizesOf(data: object): string {
  const parts: string[] = [];
  const own = (key: string): unknown => Object.getOwnPropertyDescriptor(data, key)?.value;
  const update = own("update");
  if (update instanceof Uint8Array) parts.push(`${Math.round(update.byteLength / 1024)} KB`);
  for (const key of ["commits", "blocks", "set", "released"]) {
    const list = own(key);
    if (Array.isArray(list)) parts.push(`${list.length} ${key}`);
  }
  return parts.length === 0 ? "" : ` (${parts.join(", ")})`;
}

/**
 * The first frame of a stack that is not this module's or the runtime's, as `file:line`, to name a
 * timer's callback by where it was set.
 */
export function placeOf(stack: string | undefined): string {
  for (const line of (stack ?? "").split("\n").slice(1)) {
    if (line.includes("handlerTrace.ts") || line.includes("ext:")) continue;
    const found = /([^/\\()\s]+\.tsx?:\d+)/.exec(line);
    if (found !== null) return found[1] ?? "unknown";
  }
  return "unknown";
}

/**
 * What a timer's callback is called in a report: its own name when it has one, else the start of
 * its source text on one line, which names the call it makes (`() => this.#deliver()`). Reading
 * the text of a function costs far less than taking a stack for every timer, which a busy core
 * sets thousands of (a stack for each made the vault worker miss its ping at 100,000 blocks).
 */
export function callbackLabel(callback: unknown): string {
  if (typeof callback !== "function") return typeof callback;
  if (callback.name !== "") return callback.name;
  return Function.prototype.toString.call(callback).replace(/\s+/g, " ").slice(0, 60);
}

/**
 * The runs that started inside `[from, to]`, longest first, at most `limit`.
 */
export function stallsOf(
  runs: readonly HandlerRun[],
  from: number,
  to: number,
  limit = 5,
): HandlerRun[] {
  return runs.filter((run) => run.startMs >= from - 1 && run.startMs <= to)
    .sort((left, right) => right.durationMs - left.durationMs)
    .slice(0, Math.max(0, limit));
}

/**
 * The runs of `minMs` or more, longest first, at most `limit`: what held the thread, read from the
 * handlers themselves and not from a timer, whose resolution on Windows is about 15.6 ms.
 */
export function slowestRuns(runs: readonly HandlerRun[], minMs: number, limit = 20): HandlerRun[] {
  return runs.filter((run) => run.durationMs >= minMs)
    .sort((left, right) => right.durationMs - left.durationMs)
    .slice(0, Math.max(0, limit));
}

/**
 * A run as a line of a report.
 */
export function describeRun(run: HandlerRun): string {
  return `${run.label} ${roundToTenth(run.durationMs)} ms`;
}

/**
 * The listeners this module made.
 */
const WRAPPED = new WeakSet<object>();

/**
 * Wraps `listener` so each call is logged, keeping the call's `this` and result.
 */
function wrapListener(
  listener: EventListenerOrEventListenerObject,
  log: (run: HandlerRun) => void,
  prefix: string,
): EventListener {
  // A listener already wrapped (the runtime sets an attribute through `addEventListener`) is not
  // wrapped twice, or each run would be counted twice.
  if (typeof listener === "function" && WRAPPED.has(listener)) return listener;
  const made = function (this: unknown, event: Event) {
    const started = performance.now();
    try {
      if (typeof listener === "function") listener.call(this, event);
      else listener.handleEvent(event);
    } finally {
      const data: unknown = Reflect.get(event, "data");
      log({
        label: `${prefix}${labelOf(data)}`,
        startMs: started,
        durationMs: performance.now() - started,
      });
    }
  };
  WRAPPED.add(made);
  return made;
}

/**
 * A trace in progress: the runs kept so far (those of `KEEP_FROM_MS` or more), live, and `stop`,
 * which puts every function the trace replaced back.
 */
export interface HandlerTrace {
  readonly runs: readonly HandlerRun[];
  stop(): void;
}

/**
 * Wraps the message listeners and the `onmessage` attribute of workers and ports, answering how to
 * put them back.
 */
function traceMessages(log: (run: HandlerRun) => void): (() => void)[] {
  const undo: (() => void)[] = [];
  // Set while the runtime registers an attribute's handler through `addEventListener` itself, which
  // must not be wrapped a second time.
  let inAttribute = false;
  for (const target of [Worker.prototype, MessagePort.prototype]) {
    const original = target.addEventListener;
    const kind = target === Worker.prototype ? "worker " : "port ";
    target.addEventListener = function (
      this: EventTarget,
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | AddEventListenerOptions,
    ) {
      // A null listener adds nothing, as the platform's own call does.
      if (listener === null) return undefined;
      const given = type === "message" && !inAttribute
        ? wrapListener(listener, log, kind)
        : listener;
      return original.call(this, type, given, options);
    };
    undo.push(() => {
      target.addEventListener = original;
    });
    // The `onmessage` attribute, which the channels of the core set, is wrapped the same way.
    const attribute = Object.getOwnPropertyDescriptor(target, "onmessage");
    if (attribute?.set === undefined) continue;
    const { get, set } = attribute;
    Object.defineProperty(target, "onmessage", {
      configurable: true,
      enumerable: attribute.enumerable ?? true,
      ...(get === undefined ? {} : { get }),
      set(this: EventTarget, handler: EventListenerOrEventListenerObject | null) {
        inAttribute = true;
        try {
          set.call(this, handler === null ? null : wrapListener(handler, log, kind));
        } finally {
          inAttribute = false;
        }
      },
    });
    undo.push(() => Object.defineProperty(target, "onmessage", attribute));
  }
  return undo;
}

/**
 * Wraps `setTimeout` and `setInterval` so each callback is timed and named by where its timer was
 * set, answering how to put them back.
 */
function traceTimers(log: (run: HandlerRun) => void): (() => void)[] {
  const undo: (() => void)[] = [];
  const timers = [["setTimeout", globalThis.setTimeout], [
    "setInterval",
    globalThis.setInterval,
  ]] as const;
  for (const [name, original] of timers) {
    Reflect.set(globalThis, name, (callback: unknown, delay?: number, ...rest: unknown[]) => {
      if (typeof callback !== "function") {
        return Reflect.apply(original, globalThis, [callback, delay, ...rest]);
      }
      const where = `${name} ${callbackLabel(callback)}`;
      const timed = (...given: unknown[]) => {
        const started = performance.now();
        try {
          return Reflect.apply(callback, globalThis, given);
        } finally {
          log({ label: where, startMs: started, durationMs: performance.now() - started });
        }
      };
      return Reflect.apply(original, globalThis, [timed, delay, ...rest]);
    });
    undo.push(() => {
      Reflect.set(globalThis, name, original);
    });
  }
  return undo;
}

/**
 * Starts timing this thread's message handlers, and its timer callbacks too when `timers` is true,
 * each named by `callbackLabel`.
 */
export function traceHandlers(timers = false): HandlerTrace {
  const runs: HandlerRun[] = [];
  const log = (run: HandlerRun) => {
    if (run.durationMs >= KEEP_FROM_MS && runs.length < MAX_RUNS) runs.push(run);
  };
  const undo = [...traceMessages(log), ...(timers ? traceTimers(log) : [])];
  return {
    runs,
    stop: () => {
      for (const restore of undo.reverse()) restore();
    },
  };
}
