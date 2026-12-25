/**
 * @module
 * `TypeStripper`, the interface we own over turning a script's TypeScript into JavaScript
 * (ADR-0413), and `CheckerStripper`, its loader side: a long-lived checker worker with no
 * permissions, started on first need and started again after it fails. What the worker answers is
 * untrusted, so it is read through a schema.
 *
 * One checker serves every key, so it is bounded (security review H3). It checks one script at a
 * time, taken from the keys' queues in turn, so one key's scripts never wait in front of another
 * key's. Each check may work for CHECKER_DEADLINE_MS; past it, that one script is refused
 * `codemode.types` and the scripts still waiting go to a fresh checker. The checker is a thread of
 * this process, so it has worked for no longer than the process has: the processor time the process
 * used is what is counted, and a wait for a busy computer is not (ADR-0723).
 *
 * `Worker.terminate()` does not stop a worker that is busy (Deno 2.9.8, ADR-0413): a checker
 * still checking runs on after it. So the checker shares a life with its supervisor (ADR-0451):
 * it is stopped with `stopWorker`, which asks it to stop, gives it a moment to go idle, ends it
 * and counts one still busy as a runaway, and no checker is started while two of Code Mode's own runaways stand.
 * Scripts waiting then are answered `unavailable`, which the loader turns into a calm "could not
 * be prepared". The checker's own refusal of type-level code (typeLevel.ts) is what keeps a check
 * short; the deadline answers the agent on time.
 */
import { lifeMessage, newWorkerLife } from "@notorious/protocol/workerLife";
import { assertCodeModeMayStart, stopCodeModeWorker } from "./runawayLedger.ts";
import { boolean, checkJson, fieldsOf, list, number, optional, text } from "@notorious/validation";
import { logFailure } from "@notorious/validation/errorReports";
import { ignoreExpected, LimitExceededError, UnexpectedError } from "@notorious/validation/errors";
import { CHECK_GUARD_MS, processorTimeMs, tooBusyWords } from "./checker/checkWork.ts";
import { FENCED_WORKER, MAX_ERROR_MESSAGE, MAX_SCRIPT_CHARACTERS } from "./runTypes.ts";

/**
 * A script as JavaScript, or why it cannot be, with its line, or that the computer was too busy to
 * say (`busy`, in words for the agent). `checkMs` is the processor time the check took, at most.
 */
export type StripAnswer =
  | {
    readonly ok: true;
    readonly code: string;
    readonly checkMs?: number;
  }
  | {
    readonly ok: false;
    readonly line: number;
    readonly message: string;
    readonly checkMs?: number;
    /**
     * Every type error found, at most ten, when the script was type-checked.
     */
    readonly errors?: readonly CheckError[];
  }
  | { readonly ok: false; readonly busy: string; readonly checkMs?: number }
  | { readonly ok: false; readonly unavailable: true };

/**
 * Turns TypeScript into JavaScript, keeping every line.
 */
export interface TypeStripper {
  /**
   * The script as JavaScript. With `declarations`, a script that declares or computes with types
   * is refused first; the semantic type check is not run here but in the checker child process
   * (ADR-0626, `checker/semanticChecker.ts`).
   * `key` names whose script it is, so scripts are checked fairly across keys. With `session`, the
   * script's own top-level declarations are put on the context's global, so a script session's
   * next run finds them (#1776).
   */
  strip(
    source: string,
    declarations?: string,
    key?: string,
    session?: boolean,
  ): Promise<StripAnswer>;
  close(): void;
}

/**
 * One type error in a script: its line, what was wrong and TypeScript's code for it.
 */
export interface CheckError {
  readonly line: number;
  readonly message: string;
  readonly code: number;
}

/**
 * The checker worker's module.
 */
export const CHECKER_WORKER_URL: URL = new URL("./checker/worker.ts", import.meta.url);

/**
 * How long one check may work, from when the checker is handed the script, before the checker is
 * ended and the script refused.
 */
export const CHECKER_DEADLINE_MS = 2_000;

/**
 * How long the checker may take to load TypeScript and say it is ready.
 */
export const CHECKER_START_MS = 60_000;

/**
 * An answer from the checker, read through its schema. Blanking keeps the script's length, so
 * the code is at most as long as the largest script.
 */
const CHECKER_ANSWER = fieldsOf({
  id: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
  ok: boolean(),
  code: optional(text({ max: MAX_SCRIPT_CHARACTERS })),
  line: optional(number({ min: 0, max: 1e9, whole: true })),
  message: optional(text({ max: MAX_ERROR_MESSAGE })),
  errors: optional(
    list(
      fieldsOf({
        line: number({ min: 0, max: 1e9, whole: true }),
        message: text({ max: MAX_ERROR_MESSAGE }),
        code: number({ min: 0, max: 1e6, whole: true }),
      }),
      { max: 10 },
    ),
  ),
  retire: optional(boolean()),
});

/**
 * The answer a strip gets when the checker cannot answer it.
 */
const UNAVAILABLE: StripAnswer = { ok: false, unavailable: true };

/**
 * A script refused because checking it went past a bound: the one error it gets, on its first line.
 */
function overBound(message: string): StripAnswer {
  return { ok: false, line: 1, message, errors: [{ line: 1, message, code: 0 }] };
}

/**
 * A script waiting to be checked: its request as the worker reads it, and how it is answered.
 */
interface Pending {
  readonly id: number;
  readonly request: string;
  readonly resolve: (answer: StripAnswer) => void;
}

/**
 * The script being checked: when it was sent, the processor time the process had used by then, and
 * the timer of the next look at whether it is past its limits.
 */
interface Checking {
  readonly pending: Pending;
  readonly sent: number;
  readonly usedBefore: number;
  nextLook: ReturnType<typeof setTimeout>;
}

/**
 * The loader's side of the checker worker.
 */
export class CheckerStripper implements TypeStripper {
  readonly #url: URL;
  readonly #guardMs: number;
  #worker: Worker | null = null;
  #ready: Promise<boolean> | null = null;
  /**
   * Each key's waiting scripts; a key is moved to the back each time one of its scripts is taken.
   */
  readonly #queues = new Map<string, Pending[]>();
  #checking: Checking | null = null;
  /**
   * The life the current checker shares with this supervisor (ADR-0451).
   */
  #life: Int32Array | null = null;
  #starting = false;
  /**
   * Answers a start still under way as failed, so ending the checker never leaves it waiting.
   */
  #cancelStart: (() => void) | null = null;
  #nextId = 0;

  /**
   * A stripper over the checker at `url`, the package's own unless given, whose checks end after
   * `guardMs` on the clock when they have not worked for their limit by then.
   */
  constructor(url: URL = CHECKER_WORKER_URL, guardMs: number = CHECK_GUARD_MS) {
    this.#url = url;
    this.#guardMs = guardMs;
  }

  /**
   * The script as JavaScript; a checker that fails or stays silent answers `unavailable`, and a
   * script past a bound is refused with its reason.
   */
  strip(source: string, declarations?: string, key = "", session = false): Promise<StripAnswer> {
    return new Promise<StripAnswer>((resolve) => {
      const id = this.#nextId++;
      const request = JSON.stringify({
        id,
        source,
        ...(declarations === undefined ? {} : { declarations }),
        ...(session ? { session: true } : {}),
      });
      const queue = this.#queues.get(key) ?? [];
      queue.push({ id, request, resolve });
      this.#queues.set(key, queue);
      void this.#pump();
    });
  }

  /**
   * Ends the checker and answers every waiting strip with `unavailable`.
   */
  close(): void {
    this.#end();
    const checking = this.#checking;
    this.#checking = null;
    if (checking !== null) this.#settle(checking, UNAVAILABLE);
    for (const queue of this.#queues.values()) {
      for (const pending of queue) pending.resolve(UNAVAILABLE);
    }
    this.#queues.clear();
  }

  /**
   * The next waiting script, taken from the keys in turn.
   */
  #next(): Pending | undefined {
    for (const [key, queue] of this.#queues) {
      const pending = queue.shift();
      this.#queues.delete(key);
      if (queue.length > 0) this.#queues.set(key, queue);
      if (pending !== undefined) return pending;
    }
    return undefined;
  }

  /**
   * Hands the checker the next waiting script when it holds none, starting it first if needed.
   */
  async #pump(): Promise<void> {
    if (this.#checking !== null || this.#starting || this.#queues.size === 0) return;
    this.#starting = true;
    const ready = await this.#start();
    this.#starting = false;
    const worker = this.#worker;
    if (!ready || worker === null) {
      // A checker that cannot start answers every waiting script, rather than leaving them.
      for (let pending = this.#next(); pending !== undefined; pending = this.#next()) {
        pending.resolve(UNAVAILABLE);
      }
      return;
    }
    const pending = this.#next();
    if (pending !== undefined) this.#send(worker, pending);
  }

  /**
   * Hands `worker` one script, bounded by its limits.
   */
  #send(worker: Worker, pending: Pending): void {
    const nextLook = setTimeout(() => this.#look(), CHECKER_DEADLINE_MS);
    const usedBefore = processorTimeMs();
    this.#checking = { pending, sent: performance.now(), usedBefore, nextLook };
    worker.postMessage(pending.request);
  }

  /**
   * Looks whether the script being checked is past its limits. One that is not is looked at again
   * after as long as it has left to work, the soonest its checker could be done with it.
   */
  #look(): void {
    const checking = this.#checking;
    if (checking === null) return;
    const leftMs = CHECKER_DEADLINE_MS - (processorTimeMs() - checking.usedBefore);
    const guardLeftMs = this.#guardMs - (performance.now() - checking.sent);
    if (leftMs <= 0) {
      const words = `the script took longer than ${CHECKER_DEADLINE_MS} ms of processor time to ` +
        "check; write it with fewer and simpler types";
      this.#abandon(checking, overBound(words));
    } else if (guardLeftMs <= 0) {
      logFailure(
        new UnexpectedError({ code: "codemode.isolate", message: "the checker did not answer" }),
      );
      const busy = tooBusyWords(this.#guardMs, CHECKER_DEADLINE_MS);
      this.#abandon(checking, { ok: false, busy });
    } else {
      // A clock's tick, about 15 ms, is the least worth waiting.
      const wait = Math.max(Math.min(leftMs, guardLeftMs), 15);
      checking.nextLook = setTimeout(() => this.#look(), wait);
    }
  }

  /**
   * Refuses the script past a limit with `answer`, stops the checker busy with it, and moves on. A
   * checker that will not stop is counted a runaway, and the next starts only while fewer than two
   * stand.
   */
  #abandon(checking: Checking, answer: StripAnswer): void {
    this.#checking = null;
    this.#end();
    this.#settle(checking, answer);
    void this.#pump();
  }

  /**
   * Stops looking at a check and answers its script, with the most it can have worked: the time
   * that passed, or the processor time the process used if that is less.
   */
  #settle(checking: Checking, answer: StripAnswer): void {
    clearTimeout(checking.nextLook);
    const usedMs = processorTimeMs() - checking.usedBefore;
    const checkMs = Math.min(performance.now() - checking.sent, usedMs);
    checking.pending.resolve("unavailable" in answer ? answer : { ...answer, checkMs });
  }

  /**
   * The checker, started on first need; answers false when it did not get ready in time.
   */
  #start(): Promise<boolean> {
    if (this.#ready !== null) return this.#ready;
    try {
      // Two checkers that will not stop mean no other is started: its scripts are answered
      // `unavailable` until they end (ADR-0451, F1).
      assertCodeModeMayStart();
    } catch (error) {
      ignoreExpected(error, LimitExceededError);
      return Promise.resolve(false);
    }
    const worker = new Worker(this.#url, FENCED_WORKER);
    const life = newWorkerLife();
    this.#life = life;
    // The life is the checker's first message, before it loads TypeScript.
    worker.postMessage(lifeMessage(life));
    this.#worker = worker;
    this.#ready = new Promise<boolean>((resolve) => {
      this.#cancelStart = () => {
        clearTimeout(deadline);
        resolve(false);
      };
      // TypeScript loads in the worker before it says it is ready; past the deadline it is ended.
      const deadline = setTimeout(() => {
        logFailure(
          new UnexpectedError({ code: "codemode.isolate", message: "the checker did not start" }),
        );
        this.#end();
        resolve(false);
      }, CHECKER_START_MS);
      // Its first message is its ready line; every later one answers a strip.
      worker.onmessage = () => {
        clearTimeout(deadline);
        this.#cancelStart = null;
        worker.onmessage = (next: MessageEvent<unknown>) => this.#heard(next.data);
        resolve(true);
      };
      worker.onerror = (event) => {
        event.preventDefault();
        clearTimeout(deadline);
        logFailure(
          new UnexpectedError({ code: "codemode.isolate", message: "the checker stopped" }),
        );
        resolve(false);
        this.#stopped(worker);
      };
    });
    return this.#ready;
  }

  /**
   * A checker that stopped on its own: the script it held is answered `unavailable`, and the
   * scripts still waiting go to a fresh checker.
   */
  #stopped(worker: Worker): void {
    if (worker !== this.#worker) return;
    this.#end();
    const checking = this.#checking;
    this.#checking = null;
    if (checking !== null) this.#settle(checking, UNAVAILABLE);
    void this.#pump();
  }

  /**
   * Ends the worker; the next script starts another.
   */
  #end(): void {
    this.#cancelStart?.();
    this.#cancelStart = null;
    const worker = this.#worker;
    const life = this.#life;
    this.#worker = null;
    this.#life = null;
    this.#ready = null;
    if (worker === null || life === null) return;
    worker.onmessage = null;
    worker.onerror = null;
    void stopCodeModeWorker(life, () => worker.terminate());
  }

  #heard(data: unknown): void {
    const checking = this.#checking;
    if (checking === null) return;
    if (typeof data !== "string" || data.length > 2 * MAX_SCRIPT_CHARACTERS) return;
    const read = checkJson(CHECKER_ANSWER, data, "checker");
    if (!read.ok || read.value.id !== checking.pending.id) return;
    this.#checking = null;
    const { ok, code, line, message, errors, retire } = read.value;
    // A checker grown past its ceiling is ended once it has answered, and the next starts fresh.
    if (retire === true) this.#end();
    if (ok && code !== undefined) {
      this.#settle(checking, { ok: true, code });
    } else {
      const refusal = {
        ok: false,
        line: line ?? 0,
        message: message ?? "the script could not be read",
      } as const;
      this.#settle(checking, errors === undefined ? refusal : { ...refusal, errors });
    }
    void this.#pump();
  }
}
