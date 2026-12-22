/**
 * @module
 * The pure parts of presenting frames as slides (#235, ADR-0258): which frames are slides, the
 * camera that fits one to the screen and the hole it leaves in the cover, where the slide
 * counter and the progress bar stand, what a key does while presenting and what a click does. Nothing here reads
 * the board or the screen, so every case is proven without either.
 *
 * ```mermaid
 * flowchart LR
 *   ROWS["Frames panel rows, in the stored order"] --> SLIDES["slideIds: skips hidden and empty frames"]
 *   SLIDES --> CAMERA["slideCamera: the frame fills the screen"]
 *   CAMERA --> HOLE["hole: the only part of the board drawn"]
 *   KEY["a key press"] --> PRESENTKEY["presentKey: next, previous, first, last, leave or nothing"]
 * ```
 */
import {
  type Camera,
  clampZoom,
  type FrameRow,
  type KeyPress,
  type Rect,
} from "@notorious/app/plugin";

/**
 * The room left round a slide on the screen, in pixels.
 */
export const SLIDE_MARGIN = 24;

/**
 * The slide on screen now, as the board store keeps it for the presentation layer.
 */
export interface PresentView {
  /**
   * The frame shown.
   */
  readonly frame: string;
  /**
   * Its place among the slides, counting from 0.
   */
  readonly index: number;
  /**
   * How many slides there are.
   */
  readonly total: number;
  /**
   * The frame on the screen, in pixels: the only part of the board the cover leaves clear.
   */
  readonly hole: Rect;
  /**
   * The frame's name, for the slide counter's label.
   */
  readonly title: string;
}

/**
 * The frames that are slides, in the Frames panel's order: every listed frame except one that
 * hides its content (ADR-0090) and one with no size to show. `rect` answers a frame's rectangle,
 * or undefined for a frame the scene does not hold.
 */
export function slideIds(
  rows: readonly FrameRow[],
  rect: (id: string) => Rect | undefined,
): string[] {
  const slides: string[] = [];
  for (const row of rows) {
    if (row.hidden) continue;
    const frame = rect(row.id);
    if (frame === undefined || !(frame.w > 0) || !(frame.h > 0)) continue;
    if (!Number.isFinite(frame.x) || !Number.isFinite(frame.y)) continue;
    slides.push(row.id);
  }
  return slides;
}

/**
 * The camera that fits `frame` in a screen of `width` by `height` pixels with SLIDE_MARGIN round
 * it, and the frame's rectangle on that screen. The zoom stays between the board's limits, so a
 * frame too small to fill the screen is shown as large as the board zooms, in the middle; and the
 * hole is clipped to the screen.
 */
export function slideCamera(
  frame: Rect,
  screenWidth: number,
  screenHeight: number,
): { readonly camera: Camera; readonly hole: Rect } {
  // A screen with no size, or one that is no number, is an empty screen.
  const width = Number.isFinite(screenWidth) && screenWidth > 0 ? screenWidth : 0;
  const height = Number.isFinite(screenHeight) && screenHeight > 0 ? screenHeight : 0;
  const room = (side: number) => Math.max(1, side - SLIDE_MARGIN * 2);
  const zoom = clampZoom(Math.min(room(width) / frame.w, room(height) / frame.h));
  const camera = {
    x: frame.x - (width / zoom - frame.w) / 2,
    y: frame.y - (height / zoom - frame.h) / 2,
    zoom,
  };
  const left = Math.max(0, (frame.x - camera.x) * zoom);
  const top = Math.max(0, (frame.y - camera.y) * zoom);
  const right = Math.min(width, (frame.x + frame.w - camera.x) * zoom);
  const bottom = Math.min(height, (frame.y + frame.h - camera.y) * zoom);
  return {
    camera,
    hole: { x: left, y: top, w: Math.max(0, right - left), h: Math.max(0, bottom - top) },
  };
}

/**
 * Where the presentation stands once the board's frames have changed under it: the slide to
 * show, or null when no slide is left. A slide still there keeps its frame whatever its new
 * place; one removed by someone else is replaced by the slide that now stands at its place, or
 * the last slide when it was the last.
 */
export function settleSlide(
  slides: readonly string[],
  frame: string,
  index: number,
): { readonly frame: string; readonly index: number } | null {
  if (slides.length === 0) return null;
  const at = slides.indexOf(frame);
  if (at >= 0) return { frame, index: at };
  const clamped = Math.min(Math.max(0, Math.trunc(index) || 0), slides.length - 1);
  return { frame: slides[clamped] ?? slides[0] ?? frame, index: clamped };
}

/**
 * The slide `step` places from `index`, held at the first and the last slide.
 */
export function steppedSlide(index: number, step: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(total - 1, Math.max(0, index + step));
}

/**
 * How far along the presentation is, from 0 on the first slide to 1 on the last; a single slide
 * is all of it.
 */
export function progressOf(index: number, total: number): number {
  if (total <= 1) return 1;
  return Math.min(1, Math.max(0, index / (total - 1)));
}

/**
 * What a click on the presentation does: follows the link of the block under it (#1253), or steps
 * to the next slide.
 */
export type PresentClick =
  | { readonly kind: "follow"; readonly block: string }
  | { readonly kind: "next" };

/**
 * What a click at `point` (in the layer's pixels) does while presenting. A block that links
 * somewhere under it, inside the slide's hole, is followed; a click on the cover, on a block with
 * no link or at a point that is no point steps on, as it always did. `linkedAt` answers the linked
 * block drawn at a point of the board.
 */
export function presentClickOf(
  point: { readonly x: number; readonly y: number },
  hole: Rect,
  linkedAt: (point: { readonly x: number; readonly y: number }) => string | undefined,
): PresentClick {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return { kind: "next" };
  const inside = point.x >= hole.x && point.x <= hole.x + hole.w && point.y >= hole.y &&
    point.y <= hole.y + hole.h;
  const block = inside ? linkedAt(point) : undefined;
  return block === undefined ? { kind: "next" } : { kind: "follow", block };
}

/**
 * What a key does while presenting.
 */
export type PresentKeyAction = "next" | "previous" | "first" | "last" | "leave" | "nothing";

/**
 * The keys that step on, back, to the ends and out. Every other key is swallowed, so none picks
 * a tool or starts an edit; a chord with Ctrl, Cmd or Alt is left alone, for the window's own.
 */
const PRESENT_KEYS: Readonly<Record<string, PresentKeyAction>> = Object.freeze({
  ArrowRight: "next",
  ArrowDown: "next",
  PageDown: "next",
  " ": "next",
  Enter: "next",
  ArrowLeft: "previous",
  ArrowUp: "previous",
  PageUp: "previous",
  Backspace: "previous",
  Home: "first",
  End: "last",
  Escape: "leave",
});

/**
 * What a key press does while presenting: a step, a jump to an end, leaving, or nothing, in
 * which case the key is still kept from the board. Shift and Space steps back, as in slide
 * shows. Null for a chord the window keeps for itself.
 */
export function presentKey(press: KeyPress): PresentKeyAction | null {
  if (press.ctrlKey || press.metaKey || press.altKey) return null;
  if (press.key === " " && press.shiftKey) return "previous";
  if (!Object.hasOwn(PRESENT_KEYS, press.key)) return "nothing";
  return PRESENT_KEYS[press.key] ?? "nothing";
}
