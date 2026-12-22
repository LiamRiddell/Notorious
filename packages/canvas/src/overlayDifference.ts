/**
 * @module
 * What a Code Mode preview would do to the board (#3560, child of #3426), drawn on the overlay: an
 * outline round each block it would add, change or remove. The three kinds differ by line as well
 * as by color, so the difference never rests on color alone: an added block has a solid line and a
 * plus, a changed one a dashed line and a dot, a removed one a dotted line and a minus. Lines and
 * marks hold their size on screen at every zoom, and the colors are the kit's `success`, `warning`
 * and `danger` tokens, read for the theme.
 */
import type { Camera, Rect } from "./camera.ts";
import type { OverlayTokens } from "./sceneTheme.ts";

/**
 * The boxes of a preview's difference, each kind apart, in board units.
 */
export interface DifferencePlan {
  readonly added: readonly Rect[];
  readonly changed: readonly Rect[];
  readonly removed: readonly Rect[];
}

/**
 * The part of an overlay frame that carries a preview's difference; none when absent.
 */
export interface DifferenceFrame {
  readonly difference?: DifferencePlan;
}

/**
 * The parts of a 2D context the outlines use.
 */
export type DifferenceContext = Pick<
  CanvasRenderingContext2D,
  | "save"
  | "restore"
  | "beginPath"
  | "moveTo"
  | "lineTo"
  | "arc"
  | "fill"
  | "fillRect"
  | "stroke"
  | "strokeRect"
  | "setLineDash"
  | "lineWidth"
  | "lineCap"
  | "strokeStyle"
  | "fillStyle"
>;

/**
 * How a kind is drawn: its color, its line's dash in screen pixels, and its mark.
 */
interface KindLook {
  readonly color: string;
  readonly fill: string;
  readonly dash: readonly number[];
  readonly mark: "plus" | "dot" | "minus";
}

/**
 * The line's width and the tint's opacity, and the mark's size and the smallest box that carries
 * one, all in screen pixels.
 */
const LOOK = Object.freeze({ width: 2, tint: 0.1, mark: 7, smallest: 24 });

/**
 * Whether a plan holds a box of any kind.
 */
export function differenceIsEmpty(plan: DifferencePlan | undefined): boolean {
  return plan === undefined ||
    plan.added.length + plan.changed.length + plan.removed.length === 0;
}

/**
 * The looks of the three kinds from the overlay's tokens, `css` writing a color as CSS.
 */
function looksOf(
  marks: Pick<OverlayTokens, "success" | "warning" | "danger">,
  css: (color: number, alpha?: number) => string,
): readonly [KindLook, KindLook, KindLook] {
  const look = (color: number, dash: readonly number[], mark: KindLook["mark"]): KindLook => ({
    color: css(color),
    fill: css(color, LOOK.tint),
    dash,
    mark,
  });
  return [
    look(marks.success, [], "plus"),
    look(marks.warning, [6, 4], "dot"),
    look(marks.danger, [2, 4], "minus"),
  ];
}

/**
 * The mark in a box's top start corner, `LOOK.mark` pixels across, in the kind's color.
 */
function drawMark(context: DifferenceContext, rect: Rect, look: KindLook): void {
  const half = LOOK.mark / 2;
  const x = rect.x + LOOK.smallest / 2, y = rect.y + LOOK.smallest / 2;
  context.setLineDash([]);
  context.beginPath();
  if (look.mark === "dot") {
    context.arc(x, y, half - 1, 0, Math.PI * 2);
    context.fillStyle = look.color;
    context.fill();
    return;
  }
  context.moveTo(x - half, y);
  context.lineTo(x + half, y);
  if (look.mark === "plus") {
    context.moveTo(x, y - half);
    context.lineTo(x, y + half);
  }
  context.stroke();
}

/**
 * Whether a screen box is drawn: finite and not empty.
 */
function drawable(rect: Rect): boolean {
  return Number.isFinite(rect.x + rect.y + rect.w + rect.h) && rect.w > 0 && rect.h > 0;
}

/**
 * Draws one kind: a tint, a line and, on a box big enough, the kind's mark.
 */
function drawKind(
  context: DifferenceContext,
  boxes: readonly Rect[],
  camera: Camera,
  look: KindLook,
): void {
  context.strokeStyle = look.color;
  context.fillStyle = look.fill;
  for (const box of boxes) {
    const rect = {
      x: (box.x - camera.x) * camera.zoom,
      y: (box.y - camera.y) * camera.zoom,
      w: box.w * camera.zoom,
      h: box.h * camera.zoom,
    };
    if (!drawable(rect)) continue;
    context.setLineDash(look.dash);
    context.fillRect(rect.x, rect.y, rect.w, rect.h);
    context.strokeRect(rect.x, rect.y, rect.w, rect.h);
    if (rect.w >= LOOK.smallest && rect.h >= LOOK.smallest) {
      drawMark(context, rect, look);
      context.fillStyle = look.fill;
    }
  }
}

/**
 * Draws the frame's preview difference: removed blocks first, then changed, then added, so an
 * added block's solid line is never hidden. Nothing for a frame with none.
 */
export function drawDifference(
  context: DifferenceContext,
  plan: DifferencePlan | undefined,
  camera: Camera,
  marks: Pick<OverlayTokens, "success" | "warning" | "danger">,
  css: (color: number, alpha?: number) => string,
): void {
  if (plan === undefined || differenceIsEmpty(plan)) return;
  const [added, changed, removed] = looksOf(marks, css);
  context.save();
  context.lineWidth = LOOK.width;
  context.lineCap = "round";
  drawKind(context, plan.removed, camera, removed);
  drawKind(context, plan.changed, camera, changed);
  drawKind(context, plan.added, camera, added);
  context.restore();
}
