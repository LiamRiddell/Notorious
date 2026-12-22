/**
 * @module
 * The room the toast stack stands in (design specification 4.10.1: bottom center of the board,
 * `chrome-inset` above the board's bottom edge). The stack is fixed to the window, so by itself it
 * centers on the window and rests on the window's foot, which put a toast over the docked chat
 * column, off the middle of the board it belongs to, and on the board card's own bottom edge. While
 * a board publishes its frame (screenFrame.ts) the stack takes the canvas's own sides and foot as
 * three properties on its element, `--toast-room-left`, `--toast-room-right` and
 * `--toast-room-floor`, which `TOAST_AND_BANNER_CSS` reads; with no frame (Home, Settings, a window
 * with no layer drawn) none is set and the stack keeps the whole window. A part that floats in the
 * lower half of the canvas (the zoom card and the minimap) is an obstacle: the toast keeps
 * `chrome-gap` clear of it by standing off center, as far as it needs and no further, so on a
 * board narrowed by a docked column a toast never covers the zoom controls.
 *
 * ```mermaid
 * flowchart LR
 *   FRAME["The board's frame: the canvas's rectangle"] --> ROOM["toastRoom: left, right, floor"]
 *   WINDOW["The window's size"] --> ROOM
 *   ROOM --> STACK["Properties on the stack's element"]
 *   STACK --> CSS["Stack: left, right and bottom"]
 * ```
 */
import type { Rect } from "@notorious/canvas";
import { SIZE, SPACING } from "@notorious/ui";
import { usableRect } from "./canvasInsets.ts";
import { useScreenFrameStore } from "./screenFrame.ts";

/**
 * How far the stack stands in from the window's left and right edges and up from its foot, in
 * pixels, to stand over the canvas.
 */
export interface ToastRoom {
  readonly left: number;
  readonly right: number;
  readonly floor: number;
}

/**
 * The span the toast may stand in, from `low` to `high`, after the obstacles on each side of the
 * canvas's middle `middle` are kept `gap` clear of; the canvas's own sides when the obstacles leave
 * no room.
 */
function freeSpan(
  canvas: Rect,
  middle: number,
  obstacles: readonly Rect[],
  gap: number,
): { readonly low: number; readonly high: number } {
  let low = canvas.x;
  let high = canvas.x + canvas.w;
  for (const obstacle of obstacles) {
    if (!usableRect(obstacle)) continue;
    if (obstacle.x + obstacle.w / 2 >= middle) high = Math.min(high, obstacle.x - gap);
    else low = Math.max(low, obstacle.x + obstacle.w + gap);
  }
  return high > low ? { low, high } : { low: canvas.x, high: canvas.x + canvas.w };
}

/**
 * The room over `canvas` in a window `width` by `height`, or null for no canvas, a window or canvas
 * that is not a size, or a canvas that does not lie in the window (a measure taken mid layout), so
 * the stack falls back to the whole window rather than a room it cannot trust. The toast, `toastWidth`
 * wide, is centered on the canvas; `obstacles` (rectangles in the window's pixels) are kept `gap`
 * clear of by moving it toward the middle of what is left, and a canvas too narrow for it holds it
 * at its middle.
 */
export function toastRoom(
  canvas: Rect | null,
  width: number,
  height: number,
  obstacles: readonly Rect[] = [],
  toastWidth: number = SIZE["toast-width"],
  gap: number = SPACING["chrome-gap"],
): ToastRoom | null {
  if (canvas === null) return null;
  const numbers = [canvas.x, canvas.y, canvas.w, canvas.h, width, height];
  if (!numbers.every(Number.isFinite) || canvas.w <= 0 || canvas.h <= 0) return null;
  if (width <= 0 || height <= 0) return null;
  const middle = canvas.x + canvas.w / 2;
  const { low, high } = freeSpan(canvas, middle, obstacles, gap);
  const reach = toastWidth / 2;
  // Centered on the canvas when that clears everything, else as near it as the free span allows;
  // a span narrower than the toast holds it at the span's own middle.
  const center = high - low < toastWidth
    ? (low + high) / 2
    : Math.min(Math.max(middle, low + reach), high - reach);
  const half = Math.min(center - low, high - center);
  const room = {
    left: Math.round(center - half),
    right: Math.round(width - center - half),
    floor: Math.round(height - canvas.y - canvas.h),
  };
  return room.left < 0 || room.right < 0 || room.floor < 0 ? null : room;
}

/**
 * The properties `room` is written as, or all three removed for none.
 */
export const ROOM_PROPERTIES: readonly (readonly [string, keyof ToastRoom])[] = Object.freeze([
  ["--toast-room-left", "left"],
  ["--toast-room-right", "right"],
  ["--toast-room-floor", "floor"],
]);

/**
 * Writes `room` on `stack`, or takes it off.
 */
export function applyToastRoom(stack: HTMLElement, room: ToastRoom | null): void {
  for (const [property, side] of ROOM_PROPERTIES) {
    if (room === null) stack.style.removeProperty(property);
    else stack.style.setProperty(property, `${room[side]}px`);
  }
}

/**
 * The parts that float in the lower half of the canvas, in the window's pixels: what a toast keeps
 * clear of.
 */
export function floatingObstacles(
  canvas: Rect,
  parts: readonly { readonly rect: Rect; readonly edge: string }[],
): Rect[] {
  return parts.filter((part) => part.edge === "none" && usableRect(part.rect)).filter((part) =>
    part.rect.y + part.rect.h / 2 > canvas.h / 2
  ).map((part) => ({
    x: part.rect.x + canvas.x,
    y: part.rect.y + canvas.y,
    w: part.rect.w,
    h: part.rect.h,
  }));
}

/**
 * Keeps `stack` over the published canvas as the frame, its parts and the window change, until the
 * returned function stops it. Off the page it does nothing.
 */
export function watchToastRoom(stack: HTMLElement): () => void {
  if (typeof globalThis.addEventListener !== "function") return () => {};
  let release = () => {};
  const measure = () => {
    const frame = useScreenFrameStore.getState().frame;
    const canvas = frame?.canvas ?? null;
    const parts = canvas === null || frame === null
      ? []
      : floatingObstacles(canvas, frame.insets.list());
    applyToastRoom(stack, toastRoom(canvas, globalThis.innerWidth, globalThis.innerHeight, parts));
  };
  // A part moving or arriving changes the obstacles, so the frame's registry is heard as well.
  const follow = () => {
    release();
    release = useScreenFrameStore.getState().frame?.insets.subscribe(measure) ?? (() => {});
    measure();
  };
  const unsubscribe = useScreenFrameStore.subscribe(follow);
  globalThis.addEventListener("resize", measure);
  follow();
  return () => {
    release();
    unsubscribe();
    globalThis.removeEventListener("resize", measure);
  };
}
