/**
 * @module
 * Regions the overlay outlines (#1724): the blocks a dragged connector crosses (#519), the group
 * the selection has entered (#189) and the loop a lasso draws (#169), each in the colors the
 * overlay hands in from its tokens, and the ring the keyboard puts on an agent's name chip (#1914).
 */
import type { Camera, Rect } from "./camera.ts";
import type { HaloPlan } from "./haloHighlight.ts";

/**
 * A region's fill and line, as CSS colors.
 */
export interface RegionColors {
  readonly fill: string;
  readonly line: string;
}

/**
 * The blocks a connector being dragged crosses: a tint and a 2 pixel outline, as the frame a
 * card will join is drawn, so the two read as the same kind of target.
 */
export function drawCrossed(
  context: CanvasRenderingContext2D,
  crossed: readonly Rect[] | undefined,
  screen: (rect: Rect) => Rect,
  colors: RegionColors,
): void {
  if (crossed === undefined || crossed.length === 0) return;
  context.fillStyle = colors.fill;
  context.lineWidth = 2;
  context.strokeStyle = colors.line;
  for (const box of crossed) {
    const rect = screen(box);
    context.fillRect(rect.x, rect.y, rect.w, rect.h);
    context.strokeRect(rect.x, rect.y, rect.w, rect.h);
  }
}

/**
 * The chat's highlight (agent chat 5.27): a ring `width` screen pixels wide just outside each box
 * of the plan, in `color` faded by the plan's alpha, so it holds its size at every zoom. One box
 * is drawn when the plan is the outline of many blocks. Nothing for a plan that has faded.
 */
export function drawHalo(
  context: CanvasRenderingContext2D,
  plan: HaloPlan | undefined,
  screen: (rect: Rect) => Rect,
  look: { readonly color: string; readonly line: string; readonly width: number },
): void {
  if (plan === undefined || plan.rects.length === 0) return;
  const alpha = Number.isFinite(plan.alpha) ? Math.min(1, Math.max(0, plan.alpha)) : 0;
  if (alpha === 0) return;
  const out = look.width / 2;
  context.save();
  context.globalAlpha = alpha;
  context.lineWidth = look.width;
  context.strokeStyle = look.color;
  for (const box of plan.rects) {
    const rect = screen(box);
    context.strokeRect(rect.x - out, rect.y - out, rect.w + look.width, rect.h + look.width);
  }
  // The soft ring alone is below 3:1 against the board (WCAG 1.4.11): a 1 pixel edge line in the
  // agent's own color, faded the same, carries the highlight.
  context.lineWidth = 1;
  context.strokeStyle = look.line;
  // On whole pixels, so the line is one crisp pixel at full strength and not two at half.
  for (const box of plan.rects) {
    const rect = screen(box);
    const left = Math.round(rect.x);
    const top = Math.round(rect.y);
    const right = Math.round(rect.x + rect.w);
    const bottom = Math.round(rect.y + rect.h);
    context.strokeRect(left - 0.5, top - 0.5, right - left + 1, bottom - top + 1);
  }
  context.restore();
}

/**
 * The group the selection has entered: a 1 pixel dashed line on its edge, 4 pixels on and 4
 * off, as the precise marquee is drawn; nothing when none is entered.
 */
export function drawEntered(
  context: CanvasRenderingContext2D,
  entered: Rect | null,
  screen: (rect: Rect) => Rect,
  line: string,
): void {
  if (entered === null) return;
  const rect = screen(entered);
  context.setLineDash([4, 4]);
  context.lineWidth = 1;
  context.strokeStyle = line;
  context.strokeRect(rect.x, rect.y, rect.w, rect.h);
  context.setLineDash([]);
}

/**
 * The loop a lasso is drawing: closed back to its first point, filled with the marquee's tint
 * and stroked 1 pixel dashed, 4 pixels on and 4 off; nothing for fewer than two points.
 */
export function drawLasso(
  context: CanvasRenderingContext2D,
  points: readonly { readonly x: number; readonly y: number }[],
  camera: Camera,
  colors: RegionColors,
): void {
  if (points.length < 2) return;
  context.beginPath();
  for (const point of points) {
    context.lineTo((point.x - camera.x) * camera.zoom, (point.y - camera.y) * camera.zoom);
  }
  context.closePath();
  context.fillStyle = colors.fill;
  context.fill("evenodd");
  context.setLineDash([4, 4]);
  context.lineWidth = 1;
  context.strokeStyle = colors.line;
  context.stroke();
  context.setLineDash([]);
}

/**
 * The part of an overlay frame that carries the keyboard's ring.
 */
export interface ChipFocusFrame {
  /**
   * The name chip the keyboard is on (#1914), in screen pixels, ringed; none when absent.
   */
  readonly chipFocus?: Rect | null;
}

/**
 * How far the keyboard's ring stands outside a name chip, and its width, in screen pixels.
 */
const CHIP_FOCUS = Object.freeze({ gap: 3, width: 2 });

/**
 * The keyboard's ring round the name chip `chip` (#1914): a `halo` line under a line in the `ring`
 * color, both following the chip's fully rounded ends. Nothing is drawn for no chip or one that is
 * not on screen as numbers.
 */
export function drawChipFocus(
  context: CanvasRenderingContext2D,
  chip: Rect | null | undefined,
  halo: string,
  ring: string,
): void {
  if (!chip || !Number.isFinite(chip.x + chip.y + chip.w + chip.h)) return;
  const out = CHIP_FOCUS.gap + CHIP_FOCUS.width / 2;
  const h = chip.h + out * 2;
  context.beginPath();
  context.roundRect(chip.x - out, chip.y - out, chip.w + out * 2, h, h / 2);
  context.lineWidth = CHIP_FOCUS.width + 2;
  context.strokeStyle = halo;
  context.stroke();
  context.lineWidth = CHIP_FOCUS.width;
  context.strokeStyle = ring;
  context.stroke();
}
