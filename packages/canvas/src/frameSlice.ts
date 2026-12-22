/**
 * @module
 * The time a frame spends changing how blocks are drawn (#1104, ADR-0296). A zoom across a level
 * of detail threshold changes every block on screen, and each change costs very differently: a
 * shape's far tile is nothing, a 400 line note's text is a millisecond. A count of changes a frame
 * (400 forms, 24 texts) therefore spent anywhere from nothing to far over a frame. The scene takes
 * a slice of milliseconds instead: it makes changes until the slice is spent, leaves the rest
 * owed for the next frames (`#dirty`, `#textOwed`) and never leaves a block in the wrong form.
 *
 * Some work costs most when the frame is drawn, not when it is asked for (a new sprite's first
 * render builds its geometry), so such work is charged its known cost up front (`charge`).
 *
 * ```mermaid
 * flowchart LR
 *   BEGIN["begin(): a slice of milliseconds"] --> WORK["A block changes form"]
 *   WORK --> ASK{"expired()?"}
 *   ASK -->|"no"| WORK
 *   ASK -->|"yes"| OWED["The rest stay owed to later frames"]
 *   WORK -->|"charge(ms)"| ASK
 * ```
 */

/**
 * Reads the time in milliseconds.
 */
export type Clock = () => number;

/**
 * How many questions pass between two readings of the clock, so asking about each of 10,000 blocks
 * does not read it 10,000 times. A charge makes the next question read it.
 */
export const CLOCK_EVERY = 8;

/**
 * What a Pixi Text adds to the frame that draws it, in milliseconds: its first render rasterizes
 * the line and uploads it as a texture (#3572: a zoom to about 35 percent on the sticky board
 * builds up to 96 and held one frame for 125 ms). Charged to the slice when the line is built, since
 * the clock cannot see the cost until the frame is drawn.
 */
export const LINE_TEXT_MS = 0.3;

/**
 * A slice of time that work is taken from.
 */
export class FrameSlice {
  readonly #now: Clock;
  readonly #ms: number;
  #end = Number.POSITIVE_INFINITY;
  #read = 0;
  #asked = 0;

  /**
   * A slice of `ms` milliseconds (none for a length that is no number above zero: it is spent as
   * soon as it begins), read from `now`.
   */
  constructor(ms: number, now: Clock = () => performance.now()) {
    this.#ms = Number.isFinite(ms) && ms > 0 ? ms : 0;
    this.#now = now;
  }

  /**
   * Starts the slice now.
   */
  begin(): void {
    this.#read = this.#now();
    this.#end = this.#read + this.#ms;
    this.#asked = 0;
  }

  /**
   * Takes `ms` off the slice for work whose cost comes later. A cost that is no number above zero
   * takes nothing.
   */
  charge(ms: number): void {
    if (!Number.isFinite(ms) || ms <= 0) return;
    this.#end -= ms;
    // The next question reads the clock.
    this.#asked = CLOCK_EVERY - 1;
  }

  /**
   * Takes `LINE_TEXT_MS` off the slice for each of `count` Pixi Text objects just built, whose
   * first render rasterizes and uploads each line (#3572), and answers `count`.
   */
  chargeTexts(count: number): number {
    this.charge(count * LINE_TEXT_MS);
    return count;
  }

  /**
   * Whether the slice is spent. A slice that was never begun is not.
   */
  expired(): boolean {
    this.#asked++;
    if (this.#asked >= CLOCK_EVERY) {
      this.#asked = 0;
      this.#read = this.#now();
    }
    return this.#read >= this.#end;
  }

  /**
   * Whether the slice is spent, reading the clock now: for work that takes a millisecond each, where
   * eight unchecked would overrun the slice.
   */
  spent(): boolean {
    this.#read = this.#now();
    this.#asked = 0;
    return this.#read >= this.#end;
  }
}
