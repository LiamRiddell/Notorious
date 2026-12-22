/**
 * @module
 * The rule that bounds Code Mode's child processes (ADR-0490, in the manner of ADR-0451): how
 * many may be alive at once, and how often a child may fail before no more are started for a
 * while. A key's own limits stay where they were (`runSlots.ts`: runs at once, CPU time a minute);
 * this is the app's, so no agent and no run can make the core start processes without bound.
 *
 * - Alive: at most `maxChildren` processes, the ready spares and the children running scripts
 *   together. A run that needs one while all are alive waits up to `waitMs` for a child to free,
 *   and is then refused `codemode.busy` with how long to wait.
 * - Failures: a child that exits, crashes, runs out of memory, sends what it may not, is ended as
 *   wedged or fails to start is a failure. One a script caused counts against the key that ran it:
 *   `maxFailures` of them within `windowMs` pause that key for `pauseMs`, and its runs in that time
 *   are refused `codemode.paused`, so no key can pause another (security review J1). One no key
 *   caused (a program that will not start, an idle child that died) counts against the app, and
 *   the same number pause the starting of children for everyone. A child the loader ended itself
 *   (a wall time, a cancel, the app closing) is not a failure.
 * - Children a key holds: at most one fewer than the children alive, so one key can never hold
 *   them all (J2); a run waits for its own key's child as it waits for any (`KeyChildren`).
 */
import { LimitExceededError } from "@notorious/validation/errors";

/**
 * How many child processes Code Mode keeps alive at once unless told otherwise.
 */
export const MAX_CHILDREN = 2;

/**
 * How long a run waits for a child to free before it is refused as busy.
 */
export const CHILD_WAIT_MS = 5_000;

/**
 * How many failures within the window pause the starting of children.
 */
export const MAX_FAILURES = 5;

/**
 * The window failures are counted in.
 */
export const FAILURE_WINDOW_MS = 60_000;

/**
 * How long the starting of children stays paused after too many failures.
 */
export const PAUSE_MS = 30_000;

/**
 * What a supervisor is held to; each field is the constant above unless given.
 */
export interface SupervisorOptions {
  readonly maxChildren?: number;
  readonly waitMs?: number;
  readonly maxFailures?: number;
  readonly windowMs?: number;
  readonly pauseMs?: number;
  /**
   * Told once each time a pause begins: for the app, or for one key.
   */
  readonly onPause?: (scope: "app" | "key") => void;
  /**
   * The clock, in milliseconds; `performance.now` unless a test gives its own.
   */
  readonly now?: () => number;
}

/**
 * Counts a loader's child processes and their failures.
 */
export class ChildSupervisor {
  readonly #maxChildren: number;
  readonly #maxFailures: number;
  readonly #windowMs: number;
  readonly #pauseMs: number;
  readonly #now: () => number;
  readonly waitMs: number;
  readonly #failures: number[] = [];
  readonly #keyFailures = new Map<string, number[]>();
  readonly #keyPausedUntil = new Map<string, number>();
  readonly #onPause: (scope: "app" | "key") => void;
  #alive = 0;
  #pausedUntil = 0;

  /**
   * A supervisor with the given limits.
   */
  constructor(options: SupervisorOptions = {}) {
    this.#maxChildren = Math.max(1, Math.floor(options.maxChildren ?? MAX_CHILDREN));
    this.waitMs = Math.max(0, options.waitMs ?? CHILD_WAIT_MS);
    this.#maxFailures = Math.max(1, Math.floor(options.maxFailures ?? MAX_FAILURES));
    this.#windowMs = options.windowMs ?? FAILURE_WINDOW_MS;
    this.#pauseMs = options.pauseMs ?? PAUSE_MS;
    this.#now = options.now ?? (() => performance.now());
    this.#onPause = options.onPause ?? (() => {});
  }

  /**
   * How many children are alive now, starting ones included.
   */
  get alive(): number {
    return this.#alive;
  }

  /**
   * How many children may be alive at once.
   */
  get maxChildren(): number {
    return this.#maxChildren;
  }

  /**
   * Whether another child may be started now: room for it, and not paused.
   */
  get mayStart(): boolean {
    return this.#alive < this.#maxChildren && this.pausedForMs === 0;
  }

  /**
   * How long the starting of children stays paused, in milliseconds; 0 when it is not.
   */
  get pausedForMs(): number {
    return Math.max(0, Math.ceil(this.#pausedUntil - this.#now()));
  }

  /**
   * How long `key` is paused for its own failures, in milliseconds; 0 when it is not.
   */
  keyPausedForMs(key: string): number {
    return Math.max(0, Math.ceil((this.#keyPausedUntil.get(key) ?? 0) - this.#now()));
  }

  /**
   * Throws a LimitExceededError (`codemode.paused`) while the starting of children is paused for
   * everyone, or for `key` when one is given.
   */
  assertNotPaused(key?: string): void {
    const paused = Math.max(this.pausedForMs, key === undefined ? 0 : this.keyPausedForMs(key));
    if (paused > 0) {
      throw new LimitExceededError({
        code: "codemode.paused",
        message: "Code Mode starts no more child processes for a while after repeated failures",
        context: { retryAfterMs: paused, failures: this.#failures.length },
      });
    }
  }

  /**
   * Counts a child about to start. The caller has checked `mayStart`.
   */
  reserve(): void {
    this.#alive += 1;
  }

  /**
   * Counts a child that has ended, however it ended.
   */
  free(): void {
    this.#alive = Math.max(0, this.#alive - 1);
  }

  /**
   * Counts a failure: a child that ended on its own or would not start. Too many in the window
   * pause the starting of children, for `key` when the failure was one that key's script caused,
   * and for everyone otherwise.
   */
  failed(key?: string): void {
    const now = this.#now();
    const failures = key === undefined ? this.#failures : this.#keyFailuresOf(key);
    failures.push(now);
    while (failures.length > 0 && now - (failures[0] ?? now) > this.#windowMs) failures.shift();
    if (failures.length < this.#maxFailures) return;
    failures.length = 0;
    if (key === undefined) this.#pausedUntil = now + this.#pauseMs;
    else this.#keyPausedUntil.set(key, now + this.#pauseMs);
    this.#onPause(key === undefined ? "app" : "key");
  }

  /**
   * The failures of one key; a key that failed long ago is forgotten, so the map stays as small
   * as the keys that are failing now.
   */
  #keyFailuresOf(key: string): number[] {
    const known = this.#keyFailures.get(key);
    if (known !== undefined) return known;
    const now = this.#now();
    for (const [name, times] of this.#keyFailures) {
      const last = times.at(-1) ?? 0;
      if (now - last > this.#windowMs && this.keyPausedForMs(name) === 0) {
        this.#keyFailures.delete(name);
        this.#keyPausedUntil.delete(name);
      }
    }
    const made: number[] = [];
    this.#keyFailures.set(key, made);
    return made;
  }
}

/**
 * The refusal of a run that waited for a child past the limit.
 */
export function busyError(waitMs: number): LimitExceededError {
  return new LimitExceededError({
    code: "codemode.busy",
    message: "every Code Mode child process is running a script",
    context: { waitedMs: waitMs, retryAfterMs: Math.max(1_000, waitMs) },
  });
}

/**
 * How many children each key holds, and the wait of a run whose key holds its share (J2): one
 * fewer than the children alive, never fewer than one, so a key that wedges its children cannot
 * hold every child. A run waits for its own key's child up to `waitMs` and is then refused busy.
 */
export class KeyChildren {
  readonly #max: number;
  readonly #waitMs: number;
  readonly #held = new Map<string, number>();
  readonly #waiting = new Map<string, Waiting[]>();

  /**
   * A gate letting a key hold `max` children, waiting `waitMs` for one.
   */
  constructor(max: number, waitMs: number) {
    this.#max = Math.max(1, Math.floor(max));
    this.#waitMs = Math.max(0, waitMs);
  }

  /**
   * How many children `key` holds now.
   */
  holds(key: string): number {
    return this.#held.get(key) ?? 0;
  }

  /**
   * Takes one of the key's children, waiting if it holds its share. Throws a LimitExceededError
   * (`codemode.busy`) when none frees in time.
   */
  acquire(key: string): Promise<void> {
    if (this.holds(key) < this.#max) {
      this.#held.set(key, this.holds(key) + 1);
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        const queue = this.#waiting.get(key) ?? [];
        const at = queue.findIndex((each) => each.timer === timer);
        if (at >= 0) queue.splice(at, 1);
        if (queue.length === 0) this.#waiting.delete(key);
        reject(busyError(this.#waitMs));
      }, this.#waitMs);
      const grant = () => {
        clearTimeout(timer);
        resolve();
      };
      this.#waiting.set(key, [...this.#waiting.get(key) ?? [], { grant, timer }]);
    });
  }

  /**
   * Gives one child of the key back, and hands it to the key's next waiting run.
   */
  release(key: string): void {
    const queue = this.#waiting.get(key);
    const next = queue?.shift();
    if (queue?.length === 0) this.#waiting.delete(key);
    if (next !== undefined) return next.grant();
    const left = this.holds(key) - 1;
    if (left <= 0) this.#held.delete(key);
    else this.#held.set(key, left);
  }
}

/**
 * A run waiting for its key's child.
 */
interface Waiting {
  readonly grant: () => void;
  readonly timer: ReturnType<typeof setTimeout>;
}
