/**
 * @module
 * Equal gaps on the overlay (#986, #1818): each gap a one pixel line in the guide color with a
 * tick at either end, and its size in board units in `text-mono-small` on a `radius-sm` pill in
 * the card's color, so it reads over any block, as the reference whiteboard marks equal spacing.
 * Kept apart from
 * `overlay.ts`, which re-exports it.
 */
import type { Camera, Rect } from "./camera.ts";
import { cssColor } from "./overlay/overlayShapes.ts";
import { type OverlayStyle } from "./overlay/overlayTypes.ts";
import { toScreen } from "./overlay/sceneOverlay.ts";
import type { SizeGuide } from "./sizeGuides.ts";
import type { SpacingGap, SpacingGuide } from "./spacingGuides.ts";

/**
 * How long the ticks at each end of a measured gap are, how far its size sits off the line, and
 * its pill's padding, height and corner (`radius-sm`), in screen pixels (#1818).
 */
const SPACING_MARK = Object.freeze({ tick: 6, label: 12, padding: 4, height: 16, radius: 6 });

/**
 * How far a same-size line sits outside its block's edge, in screen pixels (#1818).
 */
const SIZE_MARK_OFFSET = 8;

/**
 * Equal gaps (#986): each gap a one-pixel line in the guide color with a tick at either end and
 * its size in board units beside it, as the reference whiteboard marks equal spacing. Reusable by
 * any gesture that hands it gaps in board units. `sizes` are the same-size marks of a resize
 * (#1818): the resized block's width or height and every block that shares it, each measured by a
 * line outside the block's edge; the size itself is the resize readout's.
 */
export function drawSpacing(
  context: CanvasRenderingContext2D,
  guides: readonly SpacingGuide[],
  style: OverlayStyle,
  camera: Camera,
  sizes: readonly SizeGuide[] = [],
): void {
  if (guides.length === 0 && sizes.length === 0) return;
  const color = cssColor(style.guide);
  const paint = { line: color, pill: cssColor(style.card ?? style.lockFill) };
  context.lineWidth = 1;
  // The size in `text-mono-small`, 12 px at 500, on a card colored pill.
  context.font = `500 12px ${style.mono ?? style.font}`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  const place = toScreen(camera);
  for (const guide of guides) {
    const words = `${Math.round(guide.gap)}`;
    for (const gap of guide.gaps) drawGap(context, guide.axis, gap, place, { words, ...paint });
  }
  for (const guide of sizes) drawSizeGuide(context, guide, { place, zoom: camera.zoom, paint });
  context.textAlign = "left";
}

/**
 * One size guide: each of its blocks measured along the guide's axis by a line just outside the
 * block, with a tick at either end and no number, which the resize readout already shows.
 */
function drawSizeGuide(
  context: CanvasRenderingContext2D,
  guide: SizeGuide,
  look: {
    readonly place: (rect: Rect) => Rect;
    readonly zoom: number;
    readonly paint: { readonly line: string; readonly pill: string };
  },
): void {
  const off = SIZE_MARK_OFFSET / (look.zoom > 0 ? look.zoom : 1);
  for (const box of guide.boxes) {
    if (![box.x, box.y, box.w, box.h, guide.size].every(Number.isFinite)) continue;
    const gap = guide.axis === "x"
      ? { from: box.x, to: box.x + box.w, at: box.y + box.h + off }
      : { from: box.y, to: box.y + box.h, at: box.x + box.w + off };
    drawGap(context, guide.axis, gap, look.place, { words: "", ...look.paint });
  }
}

/**
 * One measured gap: its line, a tick at either end, and its size centered beside the line.
 */
function drawGap(
  context: CanvasRenderingContext2D,
  axis: "x" | "y",
  gap: SpacingGap,
  place: (rect: Rect) => Rect,
  paint: { readonly words: string; readonly line: string; readonly pill: string },
): void {
  const { tick, label } = SPACING_MARK;
  context.strokeStyle = paint.line;
  const box = axis === "x"
    ? place({ x: gap.from, y: gap.at, w: gap.to - gap.from, h: 0 })
    : place({ x: gap.at, y: gap.from, w: 0, h: gap.to - gap.from });
  // The board-to-screen step already sits the line on a half pixel, so it draws crisp.
  const across = axis === "x" ? box.y : box.x;
  const from = axis === "x" ? box.x : box.y;
  const to = from + (axis === "x" ? box.w : box.h);
  context.beginPath();
  for (const [start, end] of [[from, to], [from, from], [to, to]] as const) {
    const half = start === end ? tick / 2 : 0;
    if (axis === "x") {
      context.moveTo(start, across - half);
      context.lineTo(end, across + half);
    } else {
      context.moveTo(across - half, start);
      context.lineTo(across + half, end);
    }
  }
  context.stroke();
  if (paint.words === "") return;
  const middle = (from + to) / 2;
  const at = axis === "x"
    ? { x: middle, y: across - label }
    : { x: across + label + wordsWidth(context, paint.words) / 2, y: middle };
  drawGapLabel(context, at, paint);
}

/**
 * How wide `words` are in the context's font, 0 when the context cannot say.
 */
function wordsWidth(context: CanvasRenderingContext2D, words: string): number {
  const width = context.measureText(words).width;
  return Number.isFinite(width) ? Math.max(0, width) : 0;
}

/**
 * A gap's size centered on `at`: a `radius-sm` pill in the card's color, the size on it in the
 * guide's color, so it reads over any block it lies on.
 */
function drawGapLabel(
  context: CanvasRenderingContext2D,
  at: { readonly x: number; readonly y: number },
  paint: { readonly words: string; readonly line: string; readonly pill: string },
): void {
  const { padding, height, radius } = SPACING_MARK;
  const width = Math.ceil(wordsWidth(context, paint.words)) + padding * 2;
  if (!Number.isFinite(at.x) || !Number.isFinite(at.y)) return;
  context.fillStyle = paint.pill;
  context.beginPath();
  context.roundRect(
    Math.round(at.x - width / 2),
    Math.round(at.y - height / 2),
    width,
    height,
    radius,
  );
  context.fill();
  context.fillStyle = paint.line;
  context.fillText(paint.words, at.x, at.y);
}
