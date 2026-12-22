/**
 * @module
 * Blocks that enter (rule P4 of ADR-0417, design specification §4.23.17): a block new to the
 * board fades in and scales up from `ENTER_FROM` over `duration-base` on `ease-out-strong`, so it
 * arrives as one object rather than popping in. With reduced motion it only fades, over
 * `duration-fast`. The board holds the block at once; only the drawing catches up, so a click
 * mid-enter finds the block where the board has it.
 *
 * A change that brings more than `MOST_ENTERING` blocks (a paste of a thousand, a board opening)
 * enters none, so an enter never costs a frame at 10,000 blocks. Time is given, never read, so
 * the scene, its tests and the story harness step it alike, and a step reuses its two lists, so a
 * frame of entering blocks allocates nothing but the numbers each block draws.
 *
 * ```mermaid
 * flowchart LR
 *   P["patch brings a new block"] --> W{"more than MOST_ENTERING, or none?"}
 *   W -->|"yes"| N["drawn whole at once"]
 *   W -->|"no"| E["fade and scale from 0.96"]
 *   E --> F["each frame: eased alpha and scale"]
 *   F -->|"after duration-base"| L["landed: drawn whole"]
 * ```
 */
import type { Ease } from "./canvasMotion.ts";

/**
 * The scale a block enters from, as a share of its size.
 */
export const ENTER_FROM = 0.96;

/**
 * The most blocks one change makes enter; a change that brings more draws them whole.
 */
export const MOST_ENTERING = 200;

/**
 * How an enter runs: its length in milliseconds (`duration-base`, or `duration-fast` when motion
 * is reduced), its curve (`ease-out-strong`) and whether motion is reduced, which fades only.
 */
export interface EnterMotion {
  readonly enterMs: number;
  readonly outStrong: Ease;
  readonly reduced: boolean;
}

/**
 * How an entering block is drawn now: how opaque, and how large as a share of its size.
 */
export interface EnterLook {
  readonly alpha: number;
  readonly scale: number;
  /**
   * Whether the block is leaving the board (a removed block fading out, #3031): the card is
   * hidden from assistive technology while it goes, as the screen reader mirror already is.
   */
  readonly leaving?: true;
}

/**
 * The enters under way, by block id.
 */
export class BlockEnters {
  readonly #starts = new Map<string, number>();
  readonly #entering: string[] = [];
  readonly #landed: string[] = [];

  /**
   * How many blocks enter now.
   */
  get size(): number {
    return this.#starts.size;
  }

  /**
   * Whether block `id` enters.
   */
  has(id: string): boolean {
    return this.#starts.has(id);
  }

  /**
   * Starts block `id` entering at `now`. Refused when the time is not a number, or when
   * `MOST_ENTERING` blocks already enter.
   */
  start(id: string, now: number): boolean {
    if (!Number.isFinite(now)) return false;
    if (!this.#starts.has(id) && this.#starts.size >= MOST_ENTERING) return false;
    this.#starts.set(id, now);
    return true;
  }

  /**
   * Starts every block of `ids` entering at `now`, unless there are none or more than
   * `MOST_ENTERING` (a paste or a board opening), which are all drawn whole.
   */
  arrive(ids: readonly string[], now: number): void {
    if (ids.length === 0 || ids.length > MOST_ENTERING) return;
    for (const id of ids) this.start(id, now);
  }

  /**
   * Ends block `id`'s enter, so it is drawn whole; whether it entered.
   */
  drop(id: string): boolean {
    return this.#starts.delete(id);
  }

  /**
   * Ends every enter.
   */
  clear(): void {
    this.#starts.clear();
  }

  /**
   * How block `id` is drawn at `now`, or undefined when it does not enter or has landed. A clock
   * that steps back draws the start, and one that is not a number draws it whole.
   */
  lookOf(id: string, now: number, motion: EnterMotion): EnterLook | undefined {
    const start = this.#starts.get(id);
    if (start === undefined) return undefined;
    return enterLook(now - start, motion);
  }

  /**
   * Moves the enters to `now`: the ids still entering, and those that landed, which end here. The
   * two lists are reused by the next step, so a caller reads them at once.
   */
  step(
    now: number,
    motion: EnterMotion,
  ): { entering: readonly string[]; landed: readonly string[] } {
    this.#entering.length = 0;
    this.#landed.length = 0;
    for (const [id, start] of this.#starts) {
      if (enterLook(now - start, motion) === undefined) this.#landed.push(id);
      else this.#entering.push(id);
    }
    for (const id of this.#landed) this.#starts.delete(id);
    return { entering: this.#entering, landed: this.#landed };
  }
}

/**
 * How a block is drawn `elapsedMs` into its enter: undefined once it is whole. The alpha follows
 * the curve; the scale goes from `ENTER_FROM` to 1 with it, and stays 1 when motion is reduced.
 */
export function enterLook(elapsedMs: number, motion: EnterMotion): EnterLook | undefined {
  if (Number.isNaN(elapsedMs) || !(motion.enterMs > 0) || elapsedMs >= motion.enterMs) {
    return undefined;
  }
  const eased = motion.outStrong(Math.max(0, elapsedMs) / motion.enterMs);
  const scale = motion.reduced ? 1 : ENTER_FROM + (1 - ENTER_FROM) * eased;
  return { alpha: eased, scale };
}
