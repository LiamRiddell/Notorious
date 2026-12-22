/**
 * @module
 * Paper picked up and put down (#1820, sticky.md section 11): while a sticky is dragged it rises
 * toward the person's hand, drawn a little larger (`scale-pickup`) with a deeper shadow
 * (`shadow-sticky-raised`) over `duration-fast` on `ease-out-strong`, and when it is let go it
 * settles back over `duration-base` on `ease-out-soft`. The share of the rise a block is at, from 0
 * resting to 1 held, is worked out here from the time the scene gives it, never read, so the frame
 * loop, its tests and the story harness step it alike, and a step reuses its list, so a frame of
 * rising blocks allocates nothing but the numbers each one draws. Interrupting is safe: a block
 * picked up again while it settles rises from where it is.
 *
 * ```mermaid
 * flowchart LR
 *   DRAG["a drag holds blocks"] --> HOLD["hold: each new one rises, each let go settles"]
 *   HOLD --> STEP["each frame: eased share"]
 *   STEP -->|"scale and shadow drawn"| BLOCK["the block's sprite"]
 *   STEP -->|"after the duration"| REST["held at 1, or back at rest"]
 * ```
 */
import type { Ease } from "./canvasMotion.ts";

/**
 * The motion a pick up runs on: how long it takes to rise and to settle, in milliseconds (0 when
 * motion is reduced, so the shadow changes at once), their curves, and whether motion is reduced,
 * under which the block keeps its size and only its shadow changes.
 */
export interface PickUpMotion {
  readonly reduced: boolean;
  readonly riseMs: number;
  readonly settleMs: number;
  readonly rise: Ease;
  readonly settle: Ease;
}

/**
 * One block's rise or settle: the share it started at and the share it goes to, and when it began.
 */
interface Fade {
  readonly from: number;
  readonly to: number;
  readonly start: number;
  readonly rising: boolean;
}

/**
 * The most blocks one drag lifts; past it the rest change at once, so a drag of thousands of blocks
 * never costs a frame.
 */
export const MOST_RISING = 200;

/**
 * The share of its rise a fade is at `now`, eased, from `from` to `to`.
 */
function shareAt(fade: Fade, now: number, motion: PickUpMotion): number {
  const length = fade.rising ? motion.riseMs : motion.settleMs;
  const elapsed = now - fade.start;
  // A fade of no length, a clock that is no number or one past the end is at its end; a clock that
  // stepped back is at its start.
  if (!Number.isFinite(elapsed) || !(length > 0) || elapsed >= length) return fade.to;
  if (elapsed <= 0) return fade.from;
  const eased = (fade.rising ? motion.rise : motion.settle)(elapsed / length);
  return fade.from + (fade.to - fade.from) * (Number.isFinite(eased) ? eased : 1);
}

/**
 * The scale a block at `share` of its rise is drawn at, `lifted` being the scale at the top
 * (`scale-pickup`): 1 under reduced motion, whatever the share, and 1 for a scale that is no
 * number or below 1.
 */
export function pickUpScale(share: number, lifted: number, reduced: boolean): number {
  if (reduced || !Number.isFinite(share) || !Number.isFinite(lifted) || lifted <= 1) return 1;
  return 1 + (lifted - 1) * Math.min(1, Math.max(0, share));
}

/**
 * The blocks being held, and the rises and settles of those just picked up or put down.
 */
export class PickUps {
  readonly #held = new Set<string>();
  readonly #fades = new Map<string, Fade>();
  readonly #settled: string[] = [];
  readonly #touched: string[] = [];
  /**
   * The blocks that changed at once, with no fade, to be drawn again by the next step: a block that
   * is put down with motion reduced has no fade left to touch it, and would stay as it was drawn.
   */
  readonly #instant = new Set<string>();

  /**
   * How many blocks are rising or settling now.
   */
  get size(): number {
    return this.#fades.size;
  }

  /**
   * Whether block `id` is held or still settling.
   */
  has(id: string): boolean {
    return this.#held.has(id) || this.#fades.has(id);
  }

  /**
   * The blocks held now are `ids` (none, with null): each newly held one starts rising and each one
   * no longer held starts settling, from the share it is at. A drag past `MOST_RISING` changes the
   * rest at once.
   */
  hold(ids: Iterable<string> | null, now: number, motion: PickUpMotion): void {
    const next = new Set(ids ?? []);
    let moving = 0;
    for (const id of [...this.#held]) {
      if (next.has(id)) continue;
      this.#begin(id, false, now, motion, moving++);
      this.#held.delete(id);
    }
    for (const id of next) {
      if (this.#held.has(id)) continue;
      this.#begin(id, true, now, motion, moving++);
      this.#held.add(id);
    }
  }

  /**
   * Starts block `id` rising or settling from where it is now.
   */
  #begin(id: string, rising: boolean, now: number, motion: PickUpMotion, count: number): void {
    const from = this.shareOf(id, now, motion);
    const length = rising ? motion.riseMs : motion.settleMs;
    if (count >= MOST_RISING || !(length > 0) || !Number.isFinite(now)) {
      this.#fades.delete(id);
      this.#instant.add(id);
      return;
    }
    this.#fades.set(id, { from, to: rising ? 1 : 0, start: now, rising });
  }

  /**
   * How far block `id` has risen at `now`, 0 resting and 1 held.
   */
  shareOf(id: string, now: number, motion: PickUpMotion): number {
    const fade = this.#fades.get(id);
    if (fade !== undefined) return shareAt(fade, now, motion);
    return this.#held.has(id) ? 1 : 0;
  }

  /**
   * Moves the fades to `now` and hands each block to draw again to `touch`: those still moving and
   * those that settled, which end here. The lists are reused by the next step.
   */
  step(now: number, motion: PickUpMotion, touch: (id: string) => void): void {
    this.#touched.length = 0;
    this.#settled.length = 0;
    for (const [id, fade] of this.#fades) {
      this.#touched.push(id);
      const length = fade.rising ? motion.riseMs : motion.settleMs;
      if (!(now - fade.start < length) || !(length > 0)) this.#settled.push(id);
    }
    for (const id of this.#settled) this.#fades.delete(id);
    for (const id of this.#touched) touch(id);
    for (const id of this.#instant) touch(id);
    this.#instant.clear();
  }

  /**
   * Forgets every block, at once, as a board that is closed does.
   */
  clear(): void {
    this.#held.clear();
    this.#fades.clear();
    this.#instant.clear();
  }
}
