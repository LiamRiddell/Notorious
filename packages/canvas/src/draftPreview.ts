/**
 * @module
 * The live preview of a block drawn with its add tool (rule P2 of the interaction model,
 * ADR-0417): from the first move past the drag threshold, the real block of the tool's kind, in
 * the style the tool adds it with, is painted at the dragged size at `DRAFT_ALPHA` over the
 * board, so a person sees the shape, sticky, frame or note they are about to make. The overlay
 * paints it with the same painter as Copy as image (`paintBlock`); the size readout names its
 * width and height beside the pointer. The release adds exactly that box; Escape adds nothing.
 *
 * ```mermaid
 * flowchart LR
 *   DRAG["Add tool drag: the box drawn"] --> BLOCK["draftBlock: the kind at the box, its tool's style"]
 *   BLOCK --> PAINT["overlay: paintBlock at DRAFT_ALPHA"]
 *   DRAG --> SIZE["size readout: W x H"]
 * ```
 */
import { type BlockStyle, NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "./blockSprite/spriteTypes.ts";
import type { Rect } from "./camera.ts";
import type { SceneTheme } from "./sceneTheme.ts";
import { paintBlock } from "./selectionImage.ts";

/**
 * How opaque the preview is: plainly the block, and plainly not yet on the board.
 */
export const DRAFT_ALPHA = 0.5;

/**
 * The id of the block a preview paints, which no block on a board has: ids are ULIDs.
 */
export const DRAFT_ID = "draft";

/**
 * What paints a preview's block into a context, its top left corner at the origin, in board units.
 */
export type DraftPaint = (context: CanvasRenderingContext2D) => void;

/**
 * The parts of a 2D context `drawDraft` uses.
 */
export type DraftContext = Pick<
  CanvasRenderingContext2D,
  | "save"
  | "restore"
  | "translate"
  | "scale"
  | "fillRect"
  | "strokeRect"
  | "setLineDash"
  | "globalAlpha"
  | "fillStyle"
  | "strokeStyle"
  | "lineWidth"
>;

/**
 * The block a preview paints: an empty block of `kind` at `rect` in `style`, or null for a box
 * that is not finite and above zero on both sides.
 */
export function draftBlock(
  kind: string,
  rect: Rect,
  style: BlockStyle | null | undefined,
): SceneBlock | null {
  const sides = [rect.x, rect.y, rect.w, rect.h];
  if (!sides.every(Number.isFinite) || !(rect.w > 0 && rect.h > 0)) return null;
  return {
    id: DRAFT_ID,
    kind,
    x: rect.x,
    y: rect.y,
    w: rect.w,
    h: rect.h,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: style ?? NO_STYLE,
  };
}

/**
 * What paints the preview into the overlay's context, its top left corner at the origin in
 * board units, or null when there is nothing to preview: no kind, or no finite box.
 */
export function draftPainter<K extends string>(
  kind: K | undefined,
  rect: Rect | null | undefined,
  events: { drawnStyle?(kind: K): BlockStyle | null },
  theme: SceneTheme,
): DraftPaint | null {
  if (kind === undefined || rect === null || rect === undefined) return null;
  const block = draftBlock(kind, rect, events.drawnStyle?.(kind));
  if (block === null) return null;
  return (context) => paintBlock(context, { ...block, x: 0, y: 0 }, theme);
}

/**
 * How the overlay draws the box an add tool is drawing: the real block through `paint`, or with
 * none a dashed `line` over a see-through `fill` when there is one.
 */
export interface DraftLook<C extends DraftContext = CanvasRenderingContext2D> {
  readonly paint: ((context: C) => void) | null;
  readonly fill: string | null;
  readonly line: string;
}

/**
 * Draws the box an add tool is drawing at `rect` on screen: its block scaled to the board's
 * `zoom` at DRAFT_ALPHA, or a 1 pixel dashed outline, 4 on and 4 off, over its fill.
 */
export function drawDraft<C extends DraftContext>(
  context: C,
  rect: Rect,
  zoom: number,
  look: DraftLook<C>,
): void {
  if (look.paint !== null && zoom > 0 && Number.isFinite(zoom)) {
    context.save();
    context.globalAlpha = DRAFT_ALPHA;
    context.translate(rect.x, rect.y);
    context.scale(zoom, zoom);
    look.paint(context);
    context.restore();
    return;
  }
  if (look.fill !== null) {
    context.fillStyle = look.fill;
    context.fillRect(rect.x, rect.y, rect.w, rect.h);
  }
  context.setLineDash([4, 4]);
  context.lineWidth = 1;
  context.strokeStyle = look.line;
  context.strokeRect(rect.x, rect.y, rect.w, rect.h);
  context.setLineDash([]);
}
