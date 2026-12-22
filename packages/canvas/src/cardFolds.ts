/**
 * @module
 * Cards that fold and unfold over `FOLD_MS` (#771, ADR-0189): when a change from the board
 * collapses or expands a card the scene shows, the card is drawn changing height from the height
 * it was drawn at to the one it lands at, easing out, as the camera's glide does. The board holds
 * the new state at once; only the drawing catches up, so a click mid-fold finds the card where the
 * board has it and an edit never waits on it.
 *
 * Only a few cards animate: a change that folds more than `MOST_FOLDING` cards jumps, every card
 * at once, so folding 10,000 cards costs no frame, and the reader's reduced-motion setting skips
 * the motion. Time is given, never read, so the scene, its tests and the story harness step it the
 * same way. The card layer plays the same motion on the page with the same length and easing.
 *
 * ```mermaid
 * flowchart LR
 *   P["patch folds or unfolds a card"] --> W{"reduced motion, off screen, or too many?"}
 *   W -->|"yes"| J["jump"]
 *   W -->|"no"| F["fold from the height drawn"]
 *   F --> S["each frame: eased height drawn"]
 *   S -->|"after FOLD_MS"| L["landed: drawn as the board has it"]
 * ```
 */
import { cubicBezier, DURATION, EASING } from "@notorious/ui/motion";
import type { Rect } from "./camera.ts";
import { collapsedHeight } from "./renderedRect.ts";

/**
 * How long a fold takes, in milliseconds: `duration-base`, the page's height animation for
 * collapsing and expanding.
 */
export const FOLD_MS: number = DURATION["duration-base"];

/**
 * `ease-out-soft`, the curve of folds.
 */
const EASE_OUT_SOFT = cubicBezier(EASING["ease-out-soft"]);

/**
 * The most cards one change folds with motion; a change that folds more jumps.
 */
export const MOST_FOLDING = 200;

/**
 * The shortest change of height that folds, in board units: less is not seen.
 */
export const FOLD_LEAST = 2;

/**
 * How far along a fold is drawn at `progress` (0 at the start, 1 at the end): easing out, fast
 * first and settling. Progress outside 0 to 1, or not a number, is held to its nearest end, so a
 * clock that steps back never draws a card taller than it started.
 */
export function foldEase(progress: number): number {
  if (Number.isNaN(progress) || progress >= 1) return 1;
  return EASE_OUT_SOFT(progress);
}

/**
 * Whether a change from height `from` to height `to` is long enough to fold: both finite and
 * positive, and at least `FOLD_LEAST` apart.
 */
export function folds(from: number, to: number): boolean {
  const usable = Number.isFinite(from) && Number.isFinite(to) && from > 0 && to > 0;
  return usable && Math.abs(to - from) >= FOLD_LEAST;
}

/**
 * One fold: from the height the card was drawn at to the height it lands at, from a moment on.
 */
interface Fold {
  readonly from: number;
  readonly to: number;
  readonly start: number;
}

/**
 * The folds under way, by block id.
 */
export class CardFolds {
  readonly #folds = new Map<string, Fold>();

  /**
   * How many cards fold now.
   */
  get size(): number {
    return this.#folds.size;
  }

  /**
   * Whether card `id` folds now.
   */
  has(id: string): boolean {
    return this.#folds.has(id);
  }

  /**
   * Starts card `id` changing from height `from` to `to` at `now`, in place of any fold it had.
   */
  start(id: string, from: number, to: number, now: number): void {
    this.#folds.set(id, { from, to, start: now });
  }

  /**
   * The height card `id` is drawn at `now`, or undefined when it does not fold.
   */
  at(id: string, now: number): number | undefined {
    const fold = this.#folds.get(id);
    return fold === undefined ? undefined : heightAt(fold, now);
  }

  /**
   * Ends card `id`'s fold, so it is drawn as the board has it; whether it folded.
   */
  drop(id: string): boolean {
    return this.#folds.delete(id);
  }

  /**
   * Ends every fold.
   */
  clear(): void {
    this.#folds.clear();
  }

  /**
   * The height every folding card is drawn at `now`, and the cards that landed by then, whose
   * folds end here.
   */
  step(now: number): { heights: Map<string, number>; landed: string[] } {
    const heights = new Map<string, number>();
    const landed: string[] = [];
    for (const [id, fold] of this.#folds) {
      if (now - fold.start >= FOLD_MS) landed.push(id);
      else heights.set(id, heightAt(fold, now));
    }
    for (const id of landed) this.#folds.delete(id);
    return { heights, landed };
  }
}

/**
 * The height `fold` is drawn at `now`.
 */
function heightAt(fold: Fold, now: number): number {
  return fold.from + (fold.to - fold.from) * foldEase((now - fold.start) / FOLD_MS);
}

/**
 * What a fold reads of a block: its place and stored size, and whether it is collapsed.
 */
export interface FoldBlock {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly collapsed: boolean;
}

/**
 * Where a fold goes: the height the card is drawn at now and the height it lands at.
 */
export interface FoldHeights {
  readonly from: number;
  readonly to: number;
}

/**
 * What decides which folds have motion: the card as drawn before the change (its height as seen
 * and whether something else already moves it), the part of the board on screen, and whether the
 * reader asks for reduced motion.
 */
export interface FoldContext {
  /**
   * The height card `id` is drawn at now, or undefined when it is not drawn.
   */
  drawnHeight(before: FoldBlock): number | undefined;
  /**
   * Whether something else already shows card `id` moving (a gesture, a glide), which a fold
   * leaves alone.
   */
  busy(id: string): boolean;
  /**
   * The part of the board on screen.
   */
  readonly view: Rect;
  readonly still: boolean;
}

/**
 * The height a card lands at: its header when collapsed, never taller than the card, and its
 * stored height when open.
 */
export function landingHeight(block: FoldBlock): number {
  return block.collapsed ? collapsedHeight(block.h) : block.h;
}

/**
 * Whether a card of `block`'s width, from `block.y` down `height`, is at least partly in `view`.
 */
function shows(block: FoldBlock, height: number, view: Rect): boolean {
  return block.x < view.x + view.w && block.x + block.w > view.x &&
    block.y < view.y + view.h && block.y + height > view.y;
}

/**
 * The cards of a change that fold with motion: those the change collapses or expands, at the same
 * width, on screen, that nothing else moves, from the height each is drawn at. None when the
 * reader asks for reduced motion or when more than `MOST_FOLDING` cards fold, so folding
 * thousands of cards costs no frame.
 */
export function foldersOf(
  blocks: readonly FoldBlock[],
  before: (id: string) => FoldBlock | undefined,
  context: FoldContext,
): Map<string, FoldHeights> {
  const folding: FoldBlock[] = [];
  for (const block of blocks) {
    const was = before(block.id);
    if (was === undefined || was.collapsed === block.collapsed || was.w !== block.w) continue;
    if (folding.push(block) > MOST_FOLDING) return new Map();
  }
  const heights = new Map<string, FoldHeights>();
  if (context.still) return heights;
  for (const block of folding) {
    const was = before(block.id);
    const from = was === undefined ? undefined : context.drawnHeight(was);
    const to = landingHeight(block);
    if (from === undefined || !folds(from, to) || context.busy(block.id)) continue;
    if (shows(block, Math.max(from, to), context.view)) heights.set(block.id, { from, to });
  }
  return heights;
}
