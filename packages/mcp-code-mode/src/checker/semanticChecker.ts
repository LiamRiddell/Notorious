/**
 * @module
 * `SemanticChecker`, the interface we own over checking a script's types against a session's
 * declarations (ADR-0626), and `ChildSemanticChecker`, its loader side: TypeScript 6's language
 * service in a child process of its own that holds no permission, runs under a V8 heap cap and is
 * killed at its deadline. A script that makes the checker spin or grow (security review H3, poc 11)
 * ends that process and is refused calmly; the loader's own heap is never involved.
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
import { MAX_CHECK_REQUEST_BYTES } from "./semanticMain.ts";
import { type CheckError, MAX_CHECK_ERRORS } from "./typeCheck.ts";

/**
 * How long one check may take, from when the child is handed the script, before the child is
 * killed and the script refused.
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
 * What a check answers: the script is clean, it has errors (at most ten, by line), it went past a
 * bound and is refused with the reason, or no checker could be had (the run goes on unchecked).
 */
export type SemanticAnswer =
  | { readonly kind: "clean" }
  | { readonly kind: "errors"; readonly errors: readonly CheckError[] }
  | { readonly kind: "unavailable" };

/**
 * Checks a script's types, bounded.
 */
export interface SemanticChecker {
  /**
   * The script's type errors against `declarations`. Never throws and never waits longer than the
   * child's start limit plus its deadline.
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
 * The check being waited on: its id, how it is answered, and the deadline that bounds it.
 */
interface Waiting {
  readonly id: number;
  readonly resolve: (answer: SemanticAnswer) => void;
  readonly deadline: ReturnType<typeof setTimeout>;
}

/**
 * The checker over a child process.
 */
export class ChildSemanticChecker implements SemanticChecker {
  readonly #command: ChildCommand;
  readonly #deadlineMs: number;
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
   * end at `deadlineMs`.
   */
  constructor(
    command: ChildCommand = checkerCommand(),
    deadlineMs: number = SEMANTIC_DEADLINE_MS,
  ) {
    this.#command = command;
    this.#deadlineMs = deadlineMs;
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
    const request = JSON.stringify({ id: this.#nextId++, source, declarations });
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
      const deadline = setTimeout(() => {
        // Past its deadline the child is killed, which ends whatever it was doing; the next check
        // starts a fresh one.
        this.#waiting = null;
        this.#end();
        resolve(refusal(`checking took longer than ${this.#deadlineMs} ms`));
      }, this.#deadlineMs);
      this.#waiting = { id, resolve, deadline };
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
      clearTimeout(waiting.deadline);
      this.#end();
      waiting.resolve({ kind: "unavailable" });
      return;
    }
    this.#waiting = null;
    clearTimeout(waiting.deadline);
    if (read.retire) this.#retire = true;
    waiting.resolve(
      read.errors.length === 0 ? { kind: "clean" } : { kind: "errors", errors: read.errors },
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
    clearTimeout(waiting.deadline);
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
      clearTimeout(waiting.deadline);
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
function readAnswer(line: string): { id: number; errors: CheckError[]; retire: boolean } | null {
  const read = checkJson(CHECK_ANSWER, line, "checker");
  if (!read.ok) return null;
  return { id: read.value.id, errors: [...read.value.errors], retire: read.value.retire === true };
}
