/**
 * @module
 * The height animation of a card the page draws, as it collapses or expands (#771, ADR-0189): the
 * card's element changes from the height it had to the height it lands at over `FOLD_MS`, easing
 * out, with the rest of the card cut off by the element's edge, so a body slides away under its
 * header rather than vanishing. The scene plays the same motion on the GPU for cards the page
 * does not draw, with the same length and easing.
 *
 * It costs nothing at rest: no timer, no listener and no frame is asked for until a card folds.
 * Only a few cards animate in a frame (`MOST_FOLDED_PER_FRAME`), so collapsing a screenful of
 * cards, or ten thousand, changes them at once instead of laying out hundreds of cards a frame.
 * The reader's reduced-motion setting skips the motion.
 *
 * ```mermaid
 * flowchart LR
 *   FLIP["A card's collapsed changes"] --> ASK{"Reduced motion, a small change, or the frame's share used?"}
 *   ASK -->|"yes"| SNAP["Snap"]
 *   ASK -->|"no"| PLAY["element.animate: height from, to"]
 *   PLAY -->|"after FOLD_MS"| LAND["Natural height again"]
 * ```
 */
import { FOLD_MS, folds } from "@notorious/canvas";
import { EASING, motionPolicy } from "@notorious/ui/motion";

/**
 * The most cards that start a fold in one frame; the rest of a bigger change snap.
 */
export const MOST_FOLDED_PER_FRAME = 24;

/**
 * The easing of a fold: `ease-out-soft`, the same curve the scene's `foldEase` draws.
 */
export const FOLD_EASING: string = EASING["ease-out-soft"];

/**
 * Whether the reader asks for less motion.
 */
export function prefersReducedMotion(): boolean {
  return motionPolicy.reduced();
}

/**
 * The keyframes of a fold from height `from` to height `to`, in pixels, the card's overflow cut
 * at its edge throughout.
 */
export function foldKeyframes(from: number, to: number): Keyframe[] {
  return [
    { height: `${from}px`, overflow: "hidden" },
    { height: `${to}px`, overflow: "hidden" },
  ];
}

/**
 * What a fold needs of an element: the Web Animations API, which an old webview may not have.
 */
export interface FoldElement {
  readonly animate?: (keyframes: Keyframe[], options: KeyframeAnimationOptions) => FoldPlayer;
}

/**
 * What a fold keeps of the animation it started.
 */
export interface FoldPlayer {
  cancel(): void;
}

/**
 * How many cards may start a fold in the frame now: a count that starts again each frame, asked
 * for only when a card folds.
 */
export class FoldBudget {
  readonly #limit: number;
  readonly #later: (task: () => void) => void;
  #taken = 0;

  /**
   * A budget of `limit` folds a frame, starting again when `later` runs the task it is given
   * (the next animation frame on a page).
   */
  constructor(limit = MOST_FOLDED_PER_FRAME, later: (task: () => void) => void = nextFrame) {
    this.#limit = limit;
    this.#later = later;
  }

  /**
   * Takes one fold from the frame's share; false when the share is used.
   */
  take(): boolean {
    if (this.#taken >= this.#limit) return false;
    if (this.#taken === 0) this.#later(() => void (this.#taken = 0));
    this.#taken++;
    return true;
  }
}

/**
 * Runs `task` on the next animation frame, or soon where the page has none.
 */
function nextFrame(task: () => void): void {
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(task);
  else setTimeout(task, 16);
}

/**
 * The folds of the page's cards share one budget.
 */
export const PAGE_FOLDS = new FoldBudget();

/**
 * Plays a fold of `element` from height `from` to `to` unless the reader asks for reduced motion,
 * the change is too small to see, a height is not usable, or the frame's share of folds is used.
 * Answers the animation, or null when the card snaps.
 */
export function playFold(
  element: FoldElement,
  from: number,
  to: number,
  options: { readonly still: boolean; readonly budget: FoldBudget } = {
    still: prefersReducedMotion(),
    budget: PAGE_FOLDS,
  },
): FoldPlayer | null {
  const animate = element.animate;
  if (options.still || typeof animate !== "function" || !folds(from, to)) return null;
  if (!options.budget.take()) return null;
  return animate.call(element, foldKeyframes(from, to), {
    duration: FOLD_MS,
    easing: FOLD_EASING,
  });
}
