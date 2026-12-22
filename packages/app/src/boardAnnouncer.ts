/**
 * @module
 * Says what happens on the board through one polite live region (#229), at most once every
 * ANNOUNCE_GAP: what is said within the gap waits and goes out together at its end, the latest
 * of each kind only, so a run of selections reads as the last one. The zoom is said once it has
 * stayed the same for the gap. Refusals and messages are not said here: the board's toasts are
 * live regions of their own.
 *
 * ```mermaid
 * flowchart LR
 *   SAY["say(kind, words)"] --> WAIT{"Said within the gap?"}
 *   WAIT -->|"no"| OUT["Live region"]
 *   WAIT -->|"yes"| PENDING["Latest of each kind"]
 *   PENDING -->|"gap ends"| OUT
 * ```
 */

/**
 * The least time between two things said, in milliseconds.
 */
export const ANNOUNCE_GAP = 500;

/**
 * What a thing said is about: a later one of the same kind in the gap replaces it.
 */
export type AnnounceKind =
  | "selection"
  | "change"
  | "zoom"
  | "count"
  | "work"
  | "people"
  | "plugin"
  | "region";

/**
 * The clock and timer an announcer uses, a fake one in tests.
 */
export interface AnnounceClock {
  now(): number;
  later(run: () => void, delay: number): () => void;
}

/**
 * The page's clock.
 */
export const PAGE_CLOCK: AnnounceClock = {
  now: () => performance.now(),
  later: (run, delay) => {
    const timer = setTimeout(run, delay);
    return () => clearTimeout(timer);
  },
};

/**
 * Paces what the board says into `emit` (the live region's text).
 */
export class Announcer {
  readonly #emit: (text: string) => void;
  readonly #clock: AnnounceClock;
  #last = Number.NEGATIVE_INFINITY;
  #pending = new Map<AnnounceKind, string>();
  #cancel: (() => void) | null = null;
  #zoom: (() => void) | null = null;
  #settling = new Map<AnnounceKind, () => void>();

  constructor(emit: (text: string) => void, clock: AnnounceClock = PAGE_CLOCK) {
    this.#emit = emit;
    this.#clock = clock;
  }

  /**
   * Says `words` now, or at the end of the gap with what else was said in it.
   */
  say(kind: AnnounceKind, words: string | null): void {
    if (words === null || words === "") return;
    this.#pending.delete(kind);
    this.#pending.set(kind, words);
    const wait = this.#last + ANNOUNCE_GAP - this.#clock.now();
    if (wait <= 0 && this.#cancel === null) {
      this.#flush();
      return;
    }
    this.#cancel ??= this.#clock.later(() => {
      this.#cancel = null;
      this.#flush();
    }, Math.max(wait, 0));
  }

  /**
   * Says the zoom once it has stayed the same for the gap.
   */
  zoomed(words: string | null): void {
    this.#zoom?.();
    this.#zoom = words === null ? null : this.#clock.later(() => {
      this.#zoom = null;
      this.say("zoom", words);
    }, ANNOUNCE_GAP);
  }

  /**
   * Says a counted value once it has stayed the same for the gap (ANNOUNCE_GAP): a count that
   * changes with every keystroke is said once, when the typing stops, never for each key. A later
   * value of the same kind within the gap replaces the one waiting; null or empty words cancel it.
   */
  settled(kind: AnnounceKind, words: string | null): void {
    this.#settling.get(kind)?.();
    this.#settling.delete(kind);
    if (words === null || words === "") return;
    this.#settling.set(
      kind,
      this.#clock.later(() => {
        this.#settling.delete(kind);
        this.say(kind, words);
      }, ANNOUNCE_GAP),
    );
  }

  /**
   * Stops every timer; nothing more is said.
   */
  stop(): void {
    this.#cancel?.();
    this.#zoom?.();
    for (const cancel of this.#settling.values()) cancel();
    this.#settling.clear();
    this.#cancel = null;
    this.#zoom = null;
    this.#pending.clear();
  }

  #flush(): void {
    if (this.#pending.size === 0) return;
    const text = [...this.#pending.values()].join(". ");
    this.#pending.clear();
    this.#last = this.#clock.now();
    this.#emit(text);
  }
}
