/**
 * @module
 * Fairness between keys (ADR-0413 decision 18, security review H4). The app holds MAX_RUNS
 * scripts at once; one key holds at most MAX_RUNS_PER_KEY of them, running or waiting, and spends
 * at most KEY_CPU_MS of script and check time in any KEY_CPU_WINDOW_MS. A run that finds every
 * slot taken waits up to SLOT_WAIT_MS, and a slot that frees goes to the waiting key that holds
 * the fewest, so a key that holds slots waits behind the others. Past its share or its CPU a key
 * is refused with how long to wait.
 */

/**
 * How many runs one app holds at once, across every session and gateway.
 */
export const MAX_RUNS = 4;

/**
 * How many runs one key holds at once, running and waiting together.
 */
export const MAX_RUNS_PER_KEY = 2;

/**
 * How much script and check time one key may spend in a window, in milliseconds.
 */
export const KEY_CPU_MS = 10_000;

/**
 * The window a key's time is counted over.
 */
export const KEY_CPU_WINDOW_MS = 60_000;

/**
 * How long a run waits for a slot before it is refused as busy.
 */
export const SLOT_WAIT_MS = 5_000;

/**
 * How long a run refused as busy is told to wait.
 */
export const BUSY_RETRY_MS = 1_000;

/**
 * A slot: a run holds it and gives it back with the time it spent.
 */
export interface Slot {
  release(spentMs: number): void;
}

/**
 * A run let in, or refused with its code, its words and how long to wait.
 */
export type SlotAnswer =
  | { readonly ok: true; readonly slot: Slot }
  | {
    readonly ok: false;
    readonly code: "codemode.busy" | "codemode.rate-limited" | "codemode.canceled";
    readonly message: string;
    readonly retryAfterMs: number;
  };

/**
 * How the slots are made; each default is the constant of the same name.
 */
export interface SlotOptions {
  readonly maxRuns?: number;
  readonly perKey?: number;
  readonly cpuMs?: number;
  readonly windowMs?: number;
  readonly waitMs?: number;
  /**
   * The clock, `performance.now` unless given.
   */
  readonly now?: () => number;
}

/**
 * A run waiting for a slot.
 */
interface Waiting {
  readonly key: string;
  readonly grant: (answer: SlotAnswer) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

/**
 * The app's run slots.
 */
export class RunSlots {
  readonly #maxRuns: number;
  readonly #perKey: number;
  readonly #cpuMs: number;
  readonly #windowMs: number;
  readonly #waitMs: number;
  readonly #now: () => number;
  #active = 0;
  /**
   * Each key's runs, running and waiting.
   */
  readonly #held = new Map<string, number>();
  /**
   * Each key's spending in the window, oldest first.
   */
  readonly #spent = new Map<string, { at: number; ms: number }[]>();
  readonly #waiting: Waiting[] = [];

  /**
   * Slots with the given limits.
   */
  constructor(options: SlotOptions = {}) {
    this.#maxRuns = options.maxRuns ?? MAX_RUNS;
    this.#perKey = options.perKey ?? MAX_RUNS_PER_KEY;
    this.#cpuMs = options.cpuMs ?? KEY_CPU_MS;
    this.#windowMs = options.windowMs ?? KEY_CPU_WINDOW_MS;
    this.#waitMs = options.waitMs ?? SLOT_WAIT_MS;
    this.#now = options.now ?? (() => performance.now());
  }

  /**
   * How many runs hold a slot.
   */
  get active(): number {
    return this.#active;
  }

  /**
   * A slot for one of `key`'s runs, at once, after a wait, or a refusal. A run whose `signal`
   * aborts before it has a slot leaves the queue at once and is refused `codemode.canceled`, so
   * a canceled run holds no place and is charged nothing.
   */
  acquire(key: string, signal?: AbortSignal): Promise<SlotAnswer> {
    if (signal?.aborted === true) return Promise.resolve(this.#canceled());
    // A key past its time is refused first, with the wait until it is under it again.
    const spentWait = this.#cpuWait(key);
    if (spentWait > 0) {
      return Promise.resolve({
        ok: false,
        code: "codemode.rate-limited",
        message: `this key's scripts used their ${this.#cpuMs} ms of time for the last ` +
          `${this.#windowMs / 1_000} s; wait and run it again`,
        retryAfterMs: Math.ceil(spentWait),
      });
    }
    // Then one past its share; its hold counts from here, running or waiting.
    const held = this.#held.get(key) ?? 0;
    if (held >= this.#perKey) {
      return Promise.resolve(this.#busy(`${held} scripts of this key are running already`));
    }
    this.#held.set(key, held + 1);
    if (this.#active < this.#maxRuns && this.#waiting.length === 0) {
      return Promise.resolve(this.#grant(key));
    }
    // Every slot taken, or others waiting first: it waits, refused busy past the wait.
    return new Promise<SlotAnswer>((grant) => {
      // Leaves the queue and answers `answer`, unless a slot was handed over first.
      const leave = (answer: SlotAnswer) => {
        const at = this.#waiting.findIndex((waiting) => waiting.timer === timer);
        if (at < 0) return;
        this.#waiting.splice(at, 1);
        clearTimeout(timer);
        this.#drop(key);
        grant(answer);
      };
      const timer = setTimeout(
        () => leave(this.#busy(`${this.#maxRuns} scripts are running already`)),
        this.#waitMs,
      );
      signal?.addEventListener("abort", () => leave(this.#canceled()), { once: true });
      this.#waiting.push({ key, grant, timer });
    });
  }

  /**
   * Refuses every waiting run: the app is closing.
   */
  close(): void {
    for (const waiting of this.#waiting.splice(0)) {
      clearTimeout(waiting.timer);
      this.#drop(waiting.key);
      waiting.grant(this.#busy("the app is closing"));
    }
  }

  #canceled(): SlotAnswer {
    return {
      ok: false,
      code: "codemode.canceled",
      message: "the run was stopped",
      retryAfterMs: 0,
    };
  }

  #busy(message: string): SlotAnswer {
    return {
      ok: false,
      code: "codemode.busy",
      message: `${message}; wait and run it again`,
      retryAfterMs: BUSY_RETRY_MS,
    };
  }

  /**
   * A slot taken now for `key`, whose hold is already counted.
   */
  #grant(key: string): SlotAnswer {
    this.#active += 1;
    let released = false;
    const release = (spentMs: number) => {
      if (released) return;
      released = true;
      this.#active -= 1;
      this.#drop(key);
      this.#charge(key, spentMs);
      this.#next();
    };
    return { ok: true, slot: { release } };
  }

  /**
   * Hands a freed slot to the waiting key that holds the fewest runs, the earliest among equals.
   */
  #next(): void {
    while (this.#active < this.#maxRuns && this.#waiting.length > 0) {
      let best = 0;
      for (let index = 1; index < this.#waiting.length; index += 1) {
        const candidate = this.#waiting[index];
        const chosen = this.#waiting[best];
        if (candidate === undefined || chosen === undefined) continue;
        if (this.#running(candidate.key) < this.#running(chosen.key)) best = index;
      }
      const [waiting] = this.#waiting.splice(best, 1);
      if (waiting === undefined) return;
      clearTimeout(waiting.timer);
      waiting.grant(this.#grant(waiting.key));
    }
  }

  /**
   * How many of `key`'s runs hold a slot now: its holds less those still waiting.
   */
  #running(key: string): number {
    const waiting = this.#waiting.filter((entry) => entry.key === key).length;
    return (this.#held.get(key) ?? 0) - waiting;
  }

  #drop(key: string): void {
    const held = (this.#held.get(key) ?? 0) - 1;
    if (held > 0) this.#held.set(key, held);
    else this.#held.delete(key);
  }

  #charge(key: string, spentMs: number): void {
    if (!(spentMs > 0)) return;
    const spent = this.#spent.get(key) ?? [];
    spent.push({ at: this.#now(), ms: Math.min(spentMs, this.#windowMs) });
    this.#spent.set(key, spent);
  }

  /**
   * How long `key` must wait before it is under its time again, 0 when it is under it now.
   */
  #cpuWait(key: string): number {
    const spent = this.#spent.get(key);
    if (spent === undefined) return 0;
    const now = this.#now();
    while (spent.length > 0 && (spent[0]?.at ?? now) <= now - this.#windowMs) spent.shift();
    if (spent.length === 0) {
      this.#spent.delete(key);
      return 0;
    }
    let total = spent.reduce((sum, entry) => sum + entry.ms, 0);
    if (total < this.#cpuMs) return 0;
    // The wait is until enough of the oldest spending leaves the window.
    for (const entry of spent) {
      total -= entry.ms;
      if (total < this.#cpuMs) return entry.at + this.#windowMs - now;
    }
    return this.#windowMs;
  }
}
