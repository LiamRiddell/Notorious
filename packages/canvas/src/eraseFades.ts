/**
 * @module
 * The drawings under the eraser fade to `opacity-dimmed` and back (#1827, design specification
 * 4.23.17): a drawing the eraser marks fades from whole to the dim over `duration-fast` on
 * `ease-standard`, and one it stops marking, because the eraser left it or was let go, fades
 * back, instead of jumping. Under reduced motion both are at once. Time is given, never read, so
 * the scene's frame loop, its tests and the story harness step it alike, and a step reuses its
 * list, so a frame of fading drawings allocates nothing but the numbers each one draws.
 *
 * ```mermaid
 * flowchart LR
 *   MARK["eraser marks or unmarks drawings"] --> FADE["each changed drawing fades from where it is"]
 *   FADE --> STEP["each frame: eased opacity"]
 *   STEP -->|"after duration-fast"| SETTLED["dim while marked, whole when not"]
 * ```
 */
import type { Ease } from "./canvasMotion.ts";

/**
 * The motion a fade runs on: its length in milliseconds (0 when motion is reduced) and its curve.
 */
export interface FadeMotion {
  readonly fastMs: number;
  readonly standard: Ease;
}

/**
 * One drawing's fade: the share of the dim it started at and the share it goes to (1 is dimmed,
 * 0 is whole), and when it began.
 */
interface Fade {
  readonly from: number;
  readonly to: number;
  readonly start: number;
}

/**
 * The most drawings one swipe fades; past it the rest change at once, so a swipe over thousands of
 * strokes never costs a frame.
 */
export const MOST_FADING = 200;

/**
 * The share of its fade a drawing is at `elapsedMs` in, eased, from `from` to `to`.
 */
function shareAt(fade: Fade, now: number, motion: FadeMotion): number {
  const elapsed = now - fade.start;
  // A fade of no length, a clock that is no number or one past the end is at its end; a clock that
  // stepped back is at its start.
  if (!Number.isFinite(elapsed) || !(motion.fastMs > 0) || elapsed >= motion.fastMs) return fade.to;
  if (elapsed <= 0) return fade.from;
  const eased = motion.standard(elapsed / motion.fastMs);
  return fade.from + (fade.to - fade.from) * (Number.isFinite(eased) ? eased : 1);
}

/**
 * The drawings the eraser has marked, and the fades of those it just marked or unmarked.
 */
export class EraseFades {
  readonly #marked = new Set<string>();
  readonly #fades = new Map<string, Fade>();
  readonly #settled: string[] = [];
  readonly #touched: string[] = [];

  /**
   * How many drawings are fading now.
   */
  get size(): number {
    return this.#fades.size;
  }

  /**
   * Whether the eraser has marked drawing `id`, or it is still fading back from it.
   */
  has(id: string): boolean {
    return this.#marked.has(id) || this.#fades.has(id);
  }

  /**
   * The drawings the eraser marks now are `ids` (none, with null): each newly marked one starts
   * fading to the dim and each one no longer marked starts fading back, from the share it is at.
   * A swipe past `MOST_FADING` changes the rest at once.
   */
  mark(ids: Iterable<string> | null, now: number, motion: FadeMotion): void {
    const next = new Set(ids ?? []);
    let fading = 0;
    for (const id of [...this.#marked]) {
      if (next.has(id)) continue;
      this.#begin(id, 0, now, motion, fading++);
      this.#marked.delete(id);
    }
    for (const id of next) {
      if (this.#marked.has(id)) continue;
      this.#begin(id, 1, now, motion, fading++);
      this.#marked.add(id);
    }
  }

  /**
   * Starts drawing `id` fading to `to` from where it is now.
   */
  #begin(id: string, to: number, now: number, motion: FadeMotion, count: number): void {
    const from = this.#share(id, now, motion);
    if (count >= MOST_FADING || !(motion.fastMs > 0) || !Number.isFinite(now)) {
      this.#fades.delete(id);
      return;
    }
    this.#fades.set(id, { from, to, start: now });
  }

  /**
   * How dimmed drawing `id` is drawn at `now`, 0 whole and 1 at the dim.
   */
  #share(id: string, now: number, motion: FadeMotion): number {
    const fade = this.#fades.get(id);
    if (fade !== undefined) return shareAt(fade, now, motion);
    return this.#marked.has(id) ? 1 : 0;
  }

  /**
   * The opacity of drawing `id` at `now`: whole when the eraser has not marked it, `dim` when it
   * has, and between them while it fades. Not a number for `dim` reads as whole.
   */
  alphaOf(id: string, found: boolean, now: number, dim: number, motion: FadeMotion): number {
    const target = Number.isFinite(dim) ? dim : 1;
    const erased = this.has(id) ? 1 - (1 - target) * this.#share(id, now, motion) : 1;
    // A block the find bar dims is at most as bright as the dim.
    return found ? Math.min(erased, target) : erased;
  }

  /**
   * Moves the fades to `now` and answers the drawings to draw again: those still fading and those
   * that settled, which end here. The list is reused by the next step, so a caller reads it at once.
   */
  step(now: number, motion: FadeMotion, touch: (id: string) => void): void {
    this.#touched.length = 0;
    this.#settled.length = 0;
    for (const [id, fade] of this.#fades) {
      this.#touched.push(id);
      if (!(now - fade.start < motion.fastMs) || !(motion.fastMs > 0)) this.#settled.push(id);
    }
    for (const id of this.#touched) touch(id);
    for (const id of this.#settled) this.#fades.delete(id);
  }
}

/**
 * Whether the find bar has matches and this block is not one of them (#210), or a tag highlight is
 * on and this block carries none of its tags (#987): the block is drawn dim.
 */
export function dimmedByFind(
  highlighted: ReadonlySet<string> | null,
  found: { readonly ids: ReadonlySet<string> } | null,
  id: string,
): boolean {
  if (highlighted !== null && !highlighted.has(id)) return true;
  return found !== null && !found.ids.has(id);
}
