/**
 * @module
 * `SemanticChecker`, the interface we own over checking a script's types against a session's
 * declarations (ADR-0626), and `ChildSemanticChecker`, its loader side: TypeScript 6's language
 * service in a child process of its own that holds no permission, runs under a V8 heap cap and is
 * killed at its limits. A script that makes the checker spin or grow (security review H3, poc 11)
 * ends that process and is refused calmly; the loader's own heap is never involved.
 *
 * Two limits bound a check (ADR-0723). `SEMANTIC_DEADLINE_MS` is work: a watch in the child counts
 * the processor time a check uses, so a correct script is not refused because the computer is busy.
 * `CHECK_GUARD_MS` is time on the clock, for a child that neither works nor answers.
 *
 * The child is started on first need, kept warm for the checks after, and started again after it
 * ends. Checks go through one at a time, in the order they arrive: the loader's run slots already
 * share runs fairly across keys, and a check is held inside a run's slot and charged to its key.
 * What the child says is untrusted, so it is read through a schema.
 */
import {
  boolean,
  checkJson,
  dictionary,
  fieldsOf,
  type Infer,
  list,
  number,
  optional,
  text,
} from "@notorious/validation";
import { logFailure } from "@notorious/validation/errorReports";
import { UnexpectedError } from "@notorious/validation/errors";
import { checkerCommand, type ChildCommand } from "../childCommand.ts";
import { type ChildEnd, ChildProcess } from "../childProcess.ts";
import { PERMISSION_NAMES } from "../isolate/permissions.ts";
import { MAX_ERROR_MESSAGE } from "../runTypes.ts";
import { MAX_CHECK_ERRORS, MAX_CHECK_REQUEST_BYTES } from "./checkLimits.ts";
import { CHECK_GUARD_MS, tooBusyWords } from "./checkWork.ts";
import type { CheckError } from "./typeCheck.ts";

/**
 * How long one check may work before the child is killed and the script refused: the processor time
 * it uses, never the time it waits for the processor (ADR-0723, `workWatch.ts`).
 */
export const SEMANTIC_DEADLINE_MS = 2_000;

/**
 * How long the child may take to load TypeScript and say it is ready.
 */
export const SEMANTIC_START_MS = 10_000;

/**
 * How long after a failed start no new child is started, doubling with each failure up to the longest,
 * so a checker that never starts is not spawned again by every run.
 */
export const SEMANTIC_BACKOFF_MS = 2_000;

/**
 * The longest backoff after failed starts.
 */
export const SEMANTIC_BACKOFF_MAX_MS = 60_000;

/**
 * The longest line the loader reads from the checker child, in bytes: ten errors of the longest
 * message, four bytes a character, and an envelope.
 */
const MAX_ANSWER_BYTES = 4 * (MAX_CHECK_ERRORS * (MAX_ERROR_MESSAGE + 64)) + 4_096;

/**
 * What a check answers: the script is clean, it has errors (at most ten, by line) or went past a
 * bound and is refused with the reason, the computer was too busy to check it, or no checker could
 * be had (the run goes on unchecked). `workMs` is the processor time the check used, or the most it
 * can have used, and is left out where nobody knows.
 */
export type SemanticAnswer =
  | { readonly kind: "clean"; readonly workMs?: number }
  | {
    readonly kind: "errors";
    readonly errors: readonly CheckError[];
    readonly workMs?: number;
  }
  | { readonly kind: "busy"; readonly message: string; readonly workMs: number }
  | { readonly kind: "unavailable" };

/**
 * Checks a script's types, bounded.
 */
export interface SemanticChecker {
  /**
   * The script's type errors against `declarations`. Never throws, and once it is this script's
   * turn never waits longer than the child's start limit plus its guard.
   */
  check(source: string, declarations: string): Promise<SemanticAnswer>;
  /**
   * Ends the checker; checks waiting are answered `unavailable`.
   */
  close(): void;
}

/**
 * An answer from the child, read through its schema.
 */
const CHECK_ANSWER = fieldsOf({
  id: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
  errors: list(
    fieldsOf({
      line: number({ min: 0, max: 1e9, whole: true }),
      message: text({ max: MAX_ERROR_MESSAGE }),
      code: number({ min: 0, max: 1e6, whole: true }),
    }),
    { max: MAX_CHECK_ERRORS },
  ),
  workMs: optional(number({ min: 0, max: 1e9 })),
  overLimit: optional(boolean()),
  retire: optional(boolean()),
});

/**
 * The one error a script gets when its check could not be had, on its first line: `reason` says
 * what happened, in the words of what was true.
 */
function refusal(reason: string): SemanticAnswer {
  const message =
    `the script could not be checked: ${reason}; write it with fewer and simpler types`;
  return { kind: "errors", errors: [{ line: 1, message, code: 0 }] };
}

/**
 * Why a child that ended while it held a script ended, as the script is told.
 */
function endedReason(end: ChildEnd): string {
  if (end.reason === "exited") {
    return `the checker ended (exit code ${end.code}) while it checked it`;
  }
  if (end.reason === "oversized") return "the checker's answer was larger than it may be";
  if (end.reason === "backlogged") return "the checker could not keep up with what it was sent";
  return "the checker could not be read";
}

/**
 * Logs a failure of the checker, with safe facts only (counts and codes, never the script).
 */
function failed(message: string, context: Record<string, number | string> = {}): void {
  logFailure(new UnexpectedError({ code: "codemode.isolate", message, context }));
}

/**
 * The check being waited on: its id, how it is answered, and the guard that bounds the wait.
 */
interface Waiting {
  readonly id: number;
  readonly resolve: (answer: SemanticAnswer) => void;
  readonly guard: ReturnType<typeof setTimeout>;
}

/**
 * The checker over a child process.
 */
export class ChildSemanticChecker implements SemanticChecker {
  readonly #command: ChildCommand;
  readonly #deadlineMs: number;
  readonly #guardMs: number;
  #child: ChildProcess | null = null;
  #ready: Promise<boolean> | null = null;
  #waiting: Waiting | null = null;
  #queue: Promise<unknown> = Promise.resolve();
  #retire = false;
  #retryAt = 0;
  #backoffMs = 0;
  #closed = false;
  #nextId = 0;

  /**
   * A checker whose child starts from `command`, the package's own unless given, and whose checks
   * end after `deadlineMs` of work or `guardMs` on the clock.
   */
  constructor(
    command: ChildCommand = checkerCommand(),
    deadlineMs: number = SEMANTIC_DEADLINE_MS,
    guardMs: number = CHECK_GUARD_MS,
  ) {
    this.#command = command;
    this.#deadlineMs = deadlineMs;
    this.#guardMs = guardMs;
  }

  /**
   * The process id of the child, or null when none is started, for a test that checks it is gone.
   */
  get pid(): number | null {
    return this.#child?.pid ?? null;
  }

  check(source: string, declarations: string): Promise<SemanticAnswer> {
    const turn = this.#queue.then(() => this.#checkNow(source, declarations));
    // The queue never rejects: #checkNow answers every failure.
    this.#queue = turn;
    return turn;
  }

  close(): void {
    this.#closed = true;
    this.#end();
  }

  async #checkNow(source: string, declarations: string): Promise<SemanticAnswer> {
    if (this.#closed) return { kind: "unavailable" };
    const limitMs = this.#deadlineMs;
    const request = JSON.stringify({ id: this.#nextId++, source, declarations, limitMs });
    // A request past what the child reads is not sent: the child would end on it.
    if (new TextEncoder().encode(request).length > MAX_CHECK_REQUEST_BYTES) {
      return refusal("it and the declarations are larger than the checker reads");
    }
    if (this.#retire) this.#end();
    if (!await this.#start()) return { kind: "unavailable" };
    const child = this.#child;
    if (child === null) return { kind: "unavailable" };
    return await new Promise<SemanticAnswer>((resolve) => {
      const id = this.#nextId - 1;
      const guard = setTimeout(() => {
        // The child says when a check is past its work, so one that has said nothing until now is
        // starved or hangs. It is killed, and the next check starts a fresh one.
        failed("the checker did not answer in time", { seconds: this.#guardMs / 1_000 });
        this.#waiting = null;
        this.#end();
        const message = tooBusyWords(this.#guardMs, limitMs);
        resolve({ kind: "busy", message, workMs: limitMs });
      }, this.#guardMs);
      this.#waiting = { id, resolve, guard };
      child.postMessage(request);
    });
  }

  /**
   * The child, started on first need; answers false when it did not get ready, and after a failed
   * start answers false at once until the backoff is over.
   */
  #start(): Promise<boolean> {
    if (this.#ready !== null && this.#child !== null && !this.#child.closed) return this.#ready;
    if (performance.now() < this.#retryAt) return Promise.resolve(false);
    let child: ChildProcess;
    try {
      child = ChildProcess.start(this.#command, MAX_ANSWER_BYTES);
    } catch (error) {
      // A program that cannot be started: logged, and the script runs unchecked.
      logFailure(error);
      this.#startFailed();
      return Promise.resolve(false);
    }
    this.#child = child;
    this.#retire = false;
    // The first line the child says is its ready line, with its permission states; every line
    // after answers a check. It is ready only if it reports none granted, within its start limit.
    const ready = new Promise<boolean>((resolve) => {
      let saidReady = false;
      const timer = setTimeout(() => {
        failed("the checker did not say ready in time", { seconds: SEMANTIC_START_MS / 1_000 });
        this.#end();
        this.#startFailed();
        resolve(false);
      }, SEMANTIC_START_MS);
      child.onmessage = (line) => {
        clearTimeout(timer);
        if (!isFenced(line)) {
          failed("the checker was not ready with no permission, and was ended");
          this.#end();
          this.#startFailed();
          resolve(false);
          return;
        }
        saidReady = true;
        this.#backoffMs = 0;
        child.onmessage = (next) => this.#heard(next);
        resolve(true);
      };
      child.onclose = (end) => {
        clearTimeout(timer);
        // A child that ended on its own before it was ready is a failed start; one killed here was
        // already logged where it was ended.
        if (!saidReady && end.reason !== "killed") {
          failed("the checker ended before it was ready", { reason: end.reason });
          this.#startFailed();
        }
        resolve(false);
        this.#closedBy(child, end);
      };
    });
    this.#ready = ready;
    return ready;
  }

  /**
   * Starts the backoff after a failed start: no new child for a while, longer each time.
   */
  #startFailed(): void {
    this.#backoffMs = Math.min(
      SEMANTIC_BACKOFF_MAX_MS,
      this.#backoffMs === 0 ? SEMANTIC_BACKOFF_MS : this.#backoffMs * 2,
    );
    this.#retryAt = performance.now() + this.#backoffMs;
  }

  /**
   * One answer line from the child.
   */
  #heard(line: string): void {
    const waiting = this.#waiting;
    if (waiting === null) return;
    const read = readAnswer(line);
    if (read === null || read.id !== waiting.id) {
      // An answer that is not the one asked for is a child that is not to be trusted: it is ended,
      // the failure logged, and the script runs unchecked.
      failed(
        read === null
          ? "the checker sent an answer that is not one"
          : "the checker answered another request",
      );
      this.#waiting = null;
      clearTimeout(waiting.guard);
      this.#end();
      waiting.resolve({ kind: "unavailable" });
      return;
    }
    this.#waiting = null;
    clearTimeout(waiting.guard);
    if (read.overLimit) {
      // The check still holds the child's thread, and only a kill ends it; the next starts fresh.
      this.#end();
      const words = `checking took longer than ${this.#deadlineMs} ms of processor time`;
      waiting.resolve(refusal(words));
      return;
    }
    if (read.retire) this.#retire = true;
    const { errors, workMs } = read;
    const cost = workMs === undefined ? {} : { workMs };
    waiting.resolve(
      errors.length === 0 ? { kind: "clean", ...cost } : { kind: "errors", errors, ...cost },
    );
  }

  /**
   * The child ended on its own: a check it was holding is refused with why it ended.
   */
  #closedBy(child: ChildProcess, end: ChildEnd): void {
    if (this.#child !== child) return;
    this.#child = null;
    this.#ready = null;
    const waiting = this.#waiting;
    this.#waiting = null;
    if (waiting === null) return;
    clearTimeout(waiting.guard);
    if (end.reason === "killed") {
      waiting.resolve({ kind: "unavailable" });
      return;
    }
    // A child that ended while it held a script is the script's doing, as far as can be known: the
    // script is refused with what happened, and the next check starts a fresh child.
    failed("the checker ended while it held a script", {
      reason: end.reason,
      ...(end.reason === "exited" ? { code: end.code } : {}),
    });
    waiting.resolve(refusal(endedReason(end)));
  }

  /**
   * Kills the child, if any.
   */
  #end(): void {
    const child = this.#child;
    this.#child = null;
    this.#ready = null;
    const waiting = this.#waiting;
    this.#waiting = null;
    if (waiting !== null) {
      clearTimeout(waiting.guard);
      waiting.resolve({ kind: "unavailable" });
    }
    child?.kill();
  }
}

/**
 * What a child says when it is ready: that it is, and each permission's state.
 */
const READY_LINE = fieldsOf({
  type: text({ max: 16 }),
  permissions: dictionary(text({ max: 16 }), { max: 16 }),
});

/**
 * Whether `line` is a ready line that reports no permission granted (the fence check of
 * ADR-0490, as the isolate hosts get it): a child that says anything else, or holds a permission,
 * is never given a script.
 */
export function isFenced(line: string): boolean {
  const read = checkJson(READY_LINE, line, "checker");
  if (!read.ok || read.value.type !== "ready") return false;
  // Every permission is reported: a child that reports fewer has not been asked about them all.
  return PERMISSION_NAMES.every((name) => {
    const state = read.value.permissions[name];
    return state !== undefined && state !== "granted";
  });
}

/**
 * The answer in `line`, or null when it is not one.
 */
function readAnswer(line: string): Infer<typeof CHECK_ANSWER> | null {
  const read = checkJson(CHECK_ANSWER, line, "checker");
  return read.ok ? read.value : null;
}
