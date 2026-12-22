/**
 * @module
 * The cross fade of a shape's outline (#1895, shape.md §11): when a shape changes outline (Change
 * shape, the toolbar's type menu, an agent's `board.shape.switch`, an undo), its card keeps the old
 * outline drawn over the new one for one `duration-swap`, the old fading out as the new fades in,
 * both on `ease-standard` (the kit's `outline.exit` and `outline.enter`). Under reduced motion the
 * new outline is drawn at once and nothing fades. Only the outline changing fades: a new fill, a
 * resize or a move draws at once, as before. The card is where a person reads a shape (from 35%,
 * ADR-0159); the scene's drawing below that swaps at once (finding filed on the board).
 *
 * ```mermaid
 * flowchart LR
 *   CHANGE["The card's block changes"] --> SAME{"its outline changed?"}
 *   SAME -->|"no"| DRAW["Draw it at once"]
 *   SAME -->|"yes"| REDUCED{"reduced motion?"}
 *   REDUCED -->|"yes"| DRAW
 *   REDUCED -->|"no"| FADE["Keep the old outline over the new; outline.exit and outline.enter"]
 *   FADE --> GONE["The old outline goes when its fade ends"]
 * ```
 */
import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { animateSurface, type MotionPolicy, motionPolicy } from "@notorious/ui/motion";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { shapeTypeOf } from "./shapeDefinition.ts";

/**
 * Whether a card whose block was `before` and is now `after` cross fades its outline: only when it
 * had a block and its outline is another, and never under reduced motion.
 */
export function outlineCrossFades(
  before: Pick<SceneBlock, "style"> | undefined,
  after: Pick<SceneBlock, "style">,
  reduced: boolean,
): boolean {
  if (before === undefined || reduced) return false;
  return shapeTypeOf(before) !== shapeTypeOf(after);
}

/**
 * The two outlines of a cross fade: the one entering, which is the card's own, and the one leaving.
 */
export interface OutlineSurfaces {
  readonly entering: RefObject<SVGSVGElement | null>;
  readonly leaving: RefObject<SVGSVGElement | null>;
}

/**
 * The block whose outline is leaving while `block`'s cross fades in, or null when none is: set
 * when the outline changes (before the change is painted, so the old outline never blinks out),
 * and cleared when the old one's fade ends or a later change replaces it.
 */
export function useLeavingOutline(
  block: SceneBlock,
  surfaces: OutlineSurfaces,
  policy: MotionPolicy = motionPolicy,
): SceneBlock | null {
  const shape = shapeTypeOf(block);
  const shown = useRef<SceneBlock | undefined>(undefined);
  const [leaving, setLeaving] = useState<SceneBlock | null>(null);
  useLayoutEffect(() => {
    const before = shown.current;
    if (outlineCrossFades(before, block, policy.reduced())) setLeaving(before ?? null);
    // Only the outline changing starts a fade; the block read is the one drawn then.
  }, [shape]);
  // The block drawn last, read when the outline next changes.
  useLayoutEffect(() => {
    shown.current = block;
  });
  useLayoutEffect(() => runCrossFade(leaving, surfaces, () => setLeaving(null)), [leaving]);
  return leaving;
}

/**
 * Runs the cross fade on the two outlines once the old one is drawn, and calls `done` when the
 * old one's fade ends; answers what stops it, so a card that goes mid fade calls nothing.
 */
function runCrossFade(
  leaving: SceneBlock | null,
  surfaces: OutlineSurfaces,
  done: () => void,
): () => void {
  const entering = surfaces.entering.current;
  const old = surfaces.leaving.current;
  if (leaving === null || entering === null || old === null) return () => undefined;
  let live = true;
  void animateSurface(entering, "outline.enter");
  animateSurface(old, "outline.exit").then(() => {
    if (live) done();
    // The motion's own interruption is its answer; anything else goes to the page's watchdog.
  }, (error: unknown) => reportError(error));
  return () => {
    live = false;
  };
}
