/**
 * Watching which comment messages the vault's other devices do not hold yet (#943, ADR-0229).
 *
 * A vault carries a board's changes one way, from the device that wrote them to a folder the
 * others read, so a message can sit on this device for a while before another has it. The core
 * answers which messages no other device is known to hold (`board.sync`); this asks it when a
 * board opens and after a comment changes, and asks again every few seconds while any message
 * is still waiting, so the label clears soon after the other device has read it.
 */
import { delay } from "@notorious/common";
import { FormatError, ignoreExpected } from "@notorious/validation/errors";
import { BridgeError } from "@notorious/app/plugin";

/**
 * What `board.sync` answers.
 */
export interface SyncAnswer {
  /**
   * How many other devices have said what they have read.
   */
  readonly others: number;
  /**
   * The messages, as `thread/message`, none of those devices holds yet.
   */
  readonly unsynced: readonly string[];
}

/**
 * How long a check waits after a comment changed, so a burst of edits asks once.
 */
export const CHECK_SETTLE_MS = 1_500;

/**
 * How long between checks while any message is still waiting.
 */
export const RECHECK_MS = 20_000;

/**
 * The most messages the label ever names, matching the core's answer.
 */
export const MAX_WATCHED = 10_000;

/**
 * Asks the core which comment messages are not yet on another device, and tells the comments.
 */
export class UnsyncedWatch {
  readonly #ask: () => Promise<SyncAnswer>;
  readonly #tell: (unsynced: ReadonlySet<string>) => void;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #closed = false;
  #asking = false;
  #current: ReadonlySet<string> = new Set();

  readonly #settleMs: number;
  readonly #recheckMs: number;

  constructor(
    ask: () => Promise<SyncAnswer>,
    tell: (unsynced: ReadonlySet<string>) => void,
    timing: { readonly settleMs: number; readonly recheckMs: number } = {
      settleMs: CHECK_SETTLE_MS,
      recheckMs: RECHECK_MS,
    },
  ) {
    this.#ask = ask;
    this.#tell = tell;
    this.#settleMs = timing.settleMs;
    this.#recheckMs = timing.recheckMs;
  }

  /**
   * Asks soon: after the settle time, once for any number of calls.
   */
  check(): void {
    if (this.#closed || this.#timer !== null) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      void this.#run();
    }, this.#settleMs);
  }

  /**
   * Resolves once no check is waiting or running: for tests.
   */
  async idle(): Promise<void> {
    while (this.#timer !== null || this.#asking) {
      await delay(1);
    }
  }

  /**
   * Stops asking; an answer still on its way is dropped.
   */
  close(): void {
    this.#closed = true;
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
  }

  async #run(): Promise<void> {
    if (this.#closed || this.#asking) return;
    this.#asking = true;
    let next: ReadonlySet<string> = new Set();
    try {
      const answer = await this.#ask();
      // A device with no other to compare with has nothing to wait for.
      if (answer.others > 0) next = new Set(answer.unsynced.slice(0, MAX_WATCHED));
    } catch (error) {
      // A core that cannot answer leaves the label as it was; the next check tries again.
      ignoreExpected(error, BridgeError, FormatError);
      next = this.#current;
    } finally {
      this.#asking = false;
    }
    if (this.#closed) return;
    if (!sameSet(next, this.#current)) {
      this.#current = next;
      this.#tell(next);
    }
    if (next.size > 0) this.#again();
  }

  #again(): void {
    if (this.#closed || this.#timer !== null) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      void this.#run();
    }, this.#recheckMs);
  }
}

/**
 * Whether two sets hold the same members.
 */
export function sameSet(first: ReadonlySet<string>, second: ReadonlySet<string>): boolean {
  if (first.size !== second.size) return false;
  for (const member of first) if (!second.has(member)) return false;
  return true;
}
