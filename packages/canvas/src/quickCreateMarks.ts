/**
 * @module
 * The marks of quick create (design specification 4.14, #1726): the connection dots of the
 * hovered or selected block, `connection-dot-size` circles in the selection blue with a 1 pixel
 * card edge; the dot under the pointer grown towards `connection-dot-hover-size` holding a plus
 * in `selection-foreground`; and the ghost of the block a press would add, its box filled
 * `selection-fill` and edged at `opacity-dimmed`, with a dashed line in the connector color,
 * fading in. A mind map's node shows plus circles in their place (#1902): grown dots in the card's
 * color with a `border` edge and a `muted-foreground` plus. Every size is on screen, the same at
 * every zoom.
 */
import type { Camera, Rect } from "./camera.ts";
import type { IconContext } from "./iconPicture.ts";
import { paintOverlayGlyph } from "./overlayGlyphs.ts";

/**
 * The part of a 2D context the marks draw with.
 */
interface MarkDrawing {
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arc(x: number, y: number, radius: number, start: number, end: number): void;
  fill(): void;
  stroke(): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  strokeRect(x: number, y: number, w: number, h: number): void;
  setLineDash(segments: number[]): void;
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  globalAlpha: number;
}

/**
 * A point on the board.
 */
interface BoardPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * The dot under the pointer and how far it has grown, 0 to 1.
 */
export interface GrownDot extends BoardPoint {
  readonly growth: number;
}

/**
 * The colors and sizes the dots are drawn with, as CSS colors and screen pixels.
 */
export interface DotLook {
  readonly fill: string;
  readonly edge: string;
  readonly ink: string;
  readonly size: number;
  readonly hoverSize: number;
}

/**
 * The part of a 2D context the marks draw with: its own drawing calls and the icon painter's.
 */
export type MarkCanvas = MarkDrawing & IconContext;

/**
 * The plus's glyph size in the grown dot, in pixels: `icon-xs`, 14 of the dot's 20. The plus is
 * the icon set's `plus`, painted from the table at its one weight (ADR-0473).
 */
const PLUS_GLYPH = 14;

/**
 * Where a board point is drawn on screen.
 */
function onScreen(point: BoardPoint, camera: Camera): BoardPoint {
  return { x: (point.x - camera.x) * camera.zoom, y: (point.y - camera.y) * camera.zoom };
}

/**
 * The dots, filled in one path and edged once, then the grown dot over them with its plus.
 */
export function drawDots(
  context: MarkCanvas,
  dots: readonly BoardPoint[],
  grown: GrownDot | null,
  camera: Camera,
  look: DotLook,
): void {
  if (dots.length === 0 && grown === null) return;
  const radius = Math.max(0.5, look.size / 2);
  context.beginPath();
  for (const dot of dots) {
    if (grown !== null && dot.x === grown.x && dot.y === grown.y) continue;
    const at = onScreen(dot, camera);
    if (!Number.isFinite(at.x) || !Number.isFinite(at.y)) continue;
    context.moveTo(at.x + radius, at.y);
    context.arc(at.x, at.y, radius, 0, Math.PI * 2);
  }
  context.fillStyle = look.fill;
  context.fill();
  context.lineWidth = 1;
  context.strokeStyle = look.edge;
  context.stroke();
  if (grown !== null) drawGrown(context, grown, camera, look);
}

/**
 * The dot under the pointer, its size eased between the two tokens, with a plus once grown.
 */
function drawGrown(
  context: MarkCanvas,
  grown: GrownDot,
  camera: Camera,
  look: DotLook,
): void {
  const at = onScreen(grown, camera);
  if (!Number.isFinite(at.x) || !Number.isFinite(at.y)) return;
  const growth = Number.isFinite(grown.growth) ? Math.min(1, Math.max(0, grown.growth)) : 0;
  const size = look.size + (look.hoverSize - look.size) * growth;
  context.beginPath();
  context.arc(at.x, at.y, size / 2, 0, Math.PI * 2);
  context.fillStyle = look.fill;
  context.fill();
  context.lineWidth = 1;
  context.strokeStyle = look.edge;
  context.stroke();
  // The plus shows once the dot is large enough to hold it: from half its growth.
  if (growth < 0.5) return;
  paintOverlayGlyph(context, "plus", { x: at.x, y: at.y, size: PLUS_GLYPH, color: look.ink });
}

/**
 * A mind map node's plus circles (#1902): each a disc of `look.hoverSize` in `look.fill` edged in
 * `look.edge`, holding a plus in `look.ink`, the same on screen at every zoom.
 */
export function drawPlusCircles(
  context: MarkCanvas,
  pluses: readonly BoardPoint[],
  camera: Camera,
  look: DotLook,
): void {
  for (const plus of pluses) drawGrown(context, { ...plus, growth: 1 }, camera, look);
}

/**
 * The ghost's colors: its fill, its edge and its line, as CSS colors.
 */
export interface GhostLook {
  readonly fill: string;
  readonly edge: string;
  readonly line: string;
}

/**
 * A quick create's preview (#79): the copy's box, `rect` on screen, and the dashed line to it,
 * at `alpha` while it fades in.
 */
export function drawGhostMark(
  context: MarkCanvas,
  rect: Rect,
  line: readonly [BoardPoint, BoardPoint] | null,
  alpha: number,
  look: GhostLook,
): void {
  context.globalAlpha = Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 1;
  context.lineWidth = 1.5;
  context.fillStyle = look.fill;
  context.strokeStyle = look.edge;
  context.fillRect(rect.x, rect.y, rect.w, rect.h);
  context.strokeRect(rect.x, rect.y, rect.w, rect.h);
  if (line !== null) {
    context.strokeStyle = look.line;
    context.setLineDash([4, 4]);
    context.beginPath();
    context.moveTo(line[0].x, line[0].y);
    context.lineTo(line[1].x, line[1].y);
    context.stroke();
    context.setLineDash([]);
  }
  context.globalAlpha = 1;
}
