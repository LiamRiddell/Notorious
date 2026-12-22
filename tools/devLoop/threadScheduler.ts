/**
 * @module
 * Runs the dev loop's threads side by side, up to a cap, and queues the rest (ADR-0640). The runs of
 * one thread go one after the other, in the order they were asked, whatever the cap; runs of
 * different threads overlap, and a run that would be the cap plus one waits for a slot, in the
 * order it was asked. Nothing here knows what a run does: it only decides when a run may start and
 * lets the loop say that one is waiting.
 *
 * ```mermaid
 * flowchart LR
 *   Ask[submit thread, run] --> Same{Thread already running?}
 *   Same -->|yes| Behind[Behind that thread's runs]
 *   Same -->|no| Slot{A slot free?}
 *   Slot -->|yes| Go[Run now]
 *   Slot -->|no| Wait[Queue, in order, and say so]
 *   Go -->|ends| Next[Next waiting run takes the slot]
 * ```
 */
import { loggedFallback } from "@notorious/validation/errorReports";

/**
 * How many threads run at once unless the owner says otherwise.
 */
export const DEFAULT_THREAD_CAP = 3;

/**
 * The most threads the owner may allow at once.
 */
export const MAX_THREAD_CAP = 8;

/**
 * The cap a setting names: a whole number from 1 to 8, else the default. Anything else (text, zero,
 * a fraction, a negative, a huge number) is the default, never an error and never unlimited.
 */
export function threadCap(setting: string | undefined): number {
  if (setting === undefined || !/^[0-9]{1,3}$/.test(setting.trim())) return DEFAULT_THREAD_CAP;
  const number = Number(setting.trim());
  return number >= 1 && number <= MAX_THREAD_CAP ? number : DEFAULT_THREAD_CAP;
}

/**
 * A run waiting for its turn.
 */
interface Waiting {
  readonly thread: string;
  readonly start: () => void;
}

/**
 * What the scheduler tells the loop.
 */
export interface SchedulerOptions {
  readonly cap: number;
  /**
   * Called when a run has to wait for a slot, with how many runs are ahead of it.
   */
  readonly onQueued?: ((thread: string, ahead: number) => void) | undefined;
}

/**
 * The scheduler of the loop's thread runs.
 */
export class ThreadScheduler {
  readonly #cap: number;
  readonly #onQueued: ((thread: string, ahead: number) => void) | undefined;
  readonly #running = new Set<string>();
  readonly #tails = new Map<string, Promise<void>>();
  readonly #waiting: Waiting[] = [];
  #pending = 0;
  #idle: Array<() => void> = [];

  constructor(options: SchedulerOptions) {
    this.#cap = Math.max(1, Math.floor(options.cap));
    this.#onQueued = options.onQueued;
  }

  /**
   * How many threads are running now.
   */
  get running(): number {
    return this.#running.size;
  }

  /**
   * How many runs are waiting for a slot.
   */
  get queued(): number {
    return this.#waiting.length;
  }

  /**
   * True while `thread` has a run going.
   */
  isRunning(thread: string): boolean {
    return this.#running.has(thread);
  }

  /**
   * Asks for `run` to be run for `thread`. Answers when it has run. A run that throws is logged and
   * never stops the others.
   */
  submit(thread: string, run: () => Promise<void>): Promise<void> {
    this.#pending++;
    const behind = this.#tails.get(thread) ?? Promise.resolve();
    const mine = behind.then(() => this.#whenSlot(thread)).then(async () => {
      try {
        await run();
      } catch (error) {
        loggedFallback(error, undefined, "process");
      } finally {
        this.#release(thread);
      }
    });
    this.#tails.set(thread, mine);
    return mine;
  }

  /**
   * Resolves when no run is going or waiting.
   */
  idle(): Promise<void> {
    if (this.#pending === 0) return Promise.resolve();
    return new Promise((done) => this.#idle.push(done));
  }

  #whenSlot(thread: string): Promise<void> {
    if (this.#running.size < this.#cap) {
      this.#running.add(thread);
      return Promise.resolve();
    }
    return new Promise((start) => {
      this.#waiting.push({
        thread,
        start: () => {
          this.#running.add(thread);
          start();
        },
      });
      this.#onQueued?.(thread, this.#waiting.length - 1);
    });
  }

  #release(thread: string): void {
    this.#running.delete(thread);
    this.#pending--;
    // The slot goes to the run that has waited longest.
    const next = this.#waiting.shift();
    next?.start();
    if (this.#pending === 0) {
      for (const done of this.#idle.splice(0)) done();
    }
  }
}
