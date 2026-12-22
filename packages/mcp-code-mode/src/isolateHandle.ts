/**
 * @module
 * One started isolate host (ADR-0413, ADR-0490): a child process that holds no permission, ready
 * once it has been given its limits, loaded the engine, made its first isolate and reported its
 * fence. After a run that ended cleanly it is asked to prepare a fresh isolate and is ready again,
 * so the engine loads once a host and each script still runs in an isolate of its own. The fence
 * is checked like a thread's answer to a ping: a host that reports any permission granted is
 * killed and never given a script. What the host says is untrusted, so it is read through a
 * schema. A host is ended by killing its process, which stops it whatever it is doing.
 */
import { checkJson, type Infer } from "@notorious/validation";
import { UnexpectedError } from "@notorious/validation/errors";
import { type ChildCommand, childCommand } from "./childCommand.ts";
import { type ChildEnd, ChildProcess } from "./childProcess.ts";
import {
  DEFAULT_LIMITS,
  ISOLATE_MESSAGE,
  MEMORY_CEILING_BYTES,
  MESSAGE_OVERHEAD,
  QUICKJS_HEAP_BYTES,
  QUICKJS_STACK_BYTES,
} from "./runTypes.ts";

/**
 * How long a new host may take to start its process, load the engine and report it is ready: a
 * process takes about a tenth of a second here and seconds on a machine under load.
 */
export const READY_DEADLINE_MS = 20_000;

/**
 * How long a loaded host may take to make its next isolate: about 1 ms, so a host past this is
 * stuck and is ended.
 */
export const PREPARE_DEADLINE_MS = 2_000;

/**
 * Runs one host serves before it is ended for a new one, so whatever its engine holds between
 * isolates never builds up.
 */
export const RUNS_PER_HOST = 64;

/**
 * The most characters JSON writes for one character of a string: a control character is six
 * (), a quotation mark or a backslash two. A call's input is checked at its own limit
 * after the line is read, so the line may be as long as an input of control characters written
 * out (J1 of the security review: a limit on the line that was tighter than the isolate's limit
 * on the input ended a child that had done nothing wrong, and let a key pause Code Mode).
 */
export const JSON_ESCAPE_FACTOR = 6;

/**
 * The most bytes one line from a host may hold: a binding input at its largest, written with
 * every character escaped, and an envelope. A longer line ends the host.
 */
export const MAX_LINE_BYTES = JSON_ESCAPE_FACTOR * DEFAULT_LIMITS.inputCharacters +
  MESSAGE_OVERHEAD;

/**
 * How many lines before `ready` a starting child may print that are not messages: the packaged
 * app's launcher writes two banner lines to standard output before the app runs ("Runtime loaded
 * successfully from ...", "Runtime started"). Past the allowance, or after `ready`, a line that is
 * not a message ends the child.
 */
export const BANNER_LINES = 4;

/**
 * A message from the isolate, read.
 */
export type IsolateMessage = Infer<typeof ISOLATE_MESSAGE>;

/**
 * Reads a message from the isolate, or null for anything that is not one: not text, longer than
 * a binding input written out and its envelope (the call's own input is checked by the schema), not JSON or not of a known shape.
 */
export function readIsolateMessage(data: unknown, inputCharacters: number): IsolateMessage | null {
  if (
    typeof data !== "string" ||
    data.length > JSON_ESCAPE_FACTOR * inputCharacters + MESSAGE_OVERHEAD
  ) return null;
  const read = checkJson(ISOLATE_MESSAGE, data, "isolate");
  return read.ok ? read.value : null;
}

/**
 * Whether every permission the isolate reported is withheld.
 */
function fenced(permissions: Readonly<Record<string, string>>): boolean {
  return Object.values(permissions).every((state) => state !== "granted");
}

/**
 * How a host is made: the command that starts its process, the package's own unless a test's
 * stand-in breaks it on purpose.
 */
export interface StartOptions {
  readonly command?: ChildCommand;
  /**
   * How long the host may take to say it is ready; READY_DEADLINE_MS unless a test gives less.
   */
  readonly readyMs?: number;
}

/**
 * A started isolate host, ready with a fresh isolate for its next script.
 */
export class StartedIsolate {
  readonly child: ChildProcess;
  readonly startMs: number;
  readonly #stopping = new AbortController();
  #runs = 0;

  private constructor(child: ChildProcess, startMs: number) {
    this.child = child;
    this.startMs = startMs;
  }

  /**
   * Ends the host: its process is killed, so nothing it was doing goes on. Safe to call twice.
   * With `tellTheRun`, a run holding the host hears that its process was ended (the app is
   * closing); otherwise nothing is told.
   */
  stop(tellTheRun = false): void {
    // A host still making its next isolate stops waiting for it.
    this.#stopping.abort();
    if (!tellTheRun) {
      this.child.onmessage = null;
      this.child.onclose = null;
    }
    this.child.kill();
  }

  /**
   * Whether the loader has ended the host, as opposed to the host ending on its own.
   */
  get stopped(): boolean {
    return this.#stopping.signal.aborted;
  }

  /**
   * Whether the host has served all the runs it may.
   */
  get spent(): boolean {
    return this.#runs >= RUNS_PER_HOST;
  }

  /**
   * Counts a run handed to the host's ready isolate.
   */
  ran(): void {
    this.#runs += 1;
  }

  /**
   * Asks the host for a fresh isolate and waits for it, answering how long it took. Throws an
   * UnexpectedError (`codemode.isolate`) when the host fails, stays silent or reports a
   * permission; the caller ends the host then.
   */
  async prepare(): Promise<number> {
    const started = performance.now();
    await waitReady(this.child, PREPARE_DEADLINE_MS, () => {
      this.child.postMessage(JSON.stringify({ type: "prepare" }));
    }, this.#stopping.signal);
    return performance.now() - started;
  }

  /**
   * Starts a host and waits for it to be ready and fenced. Throws an UnexpectedError
   * (`codemode.isolate`) when it reports a permission, fails or stays silent, and the process
   * is killed then.
   */
  static async start(options: StartOptions = {}): Promise<StartedIsolate> {
    const started = performance.now();
    const command = options.command ?? childCommand();
    let child: ChildProcess;
    try {
      child = ChildProcess.start(command, MAX_LINE_BYTES);
    } catch (error) {
      // A program that will not start (no permission to run it, no such file) is the isolate
      // failing to start, with the cause kept.
      throw new UnexpectedError({
        code: "codemode.isolate",
        message: "the isolate's process could not be started",
        cause: error,
      });
    }
    try {
      await waitReady(
        child,
        options.readyMs ?? READY_DEADLINE_MS,
        () =>
          child.postMessage(JSON.stringify({
            type: "setup",
            ceilingBytes: MEMORY_CEILING_BYTES,
            heapBytes: QUICKJS_HEAP_BYTES,
            stackBytes: QUICKJS_STACK_BYTES,
          })),
      );
    } catch (error) {
      child.onmessage = null;
      child.onclose = null;
      child.kill();
      throw error;
    }
    return new StartedIsolate(child, performance.now() - started);
  }
}

/**
 * What a child's end is called in a log and a result.
 */
export function endWords(end: ChildEnd): string {
  switch (end.reason) {
    case "exited":
      return "the isolate's process exited";
    case "oversized":
      return "the isolate sent a message longer than it may";
    case "unreadable":
      return "the isolate's process could not be read";
    case "backlogged":
      return "the isolate's process did not read what was sent to it";
    case "killed":
      return "the isolate's process was ended";
  }
}

/**
 * Sends what `ask` sends and waits for the host's next message to be a well-formed `ready` with
 * every permission withheld; a failure, a silence past `deadlineMs` or anything else refuses it.
 */
function waitReady(
  child: ChildProcess,
  deadlineMs: number,
  ask: () => void,
  stopping?: AbortSignal,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const refuse = (message: string) =>
      reject(new UnexpectedError({ code: "codemode.isolate", message }));
    const deadline = setTimeout(() => refuse("the isolate did not start in time"), deadlineMs);
    stopping?.addEventListener("abort", () => {
      clearTimeout(deadline);
      refuse("the isolate was ended while it started");
    }, { once: true });
    child.onclose = (end) => {
      clearTimeout(deadline);
      refuse(`${endWords(end)} while it started`);
    };
    let banner = 0;
    child.onmessage = (line) => {
      // The launcher's banner lines, which are not JSON, are passed over while the child starts.
      if (!line.startsWith("{") && line.length <= 1_000 && banner < BANNER_LINES) {
        banner += 1;
        return;
      }
      clearTimeout(deadline);
      const message = readIsolateMessage(line, 0);
      if (message?.type !== "ready") return refuse("the isolate did not start");
      if (!fenced(message.permissions)) return refuse("the isolate holds a permission");
      child.onmessage = null;
      child.onclose = null;
      resolve();
    };
    ask();
  });
}
