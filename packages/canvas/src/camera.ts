/**
 * @module
 * The camera: which part of the board the screen shows. `x` and `y` are the board point at
 * the screen's top left corner and `zoom` is screen pixels per board unit, so a board point
 * `b` is drawn at `(b-x)*zoom`. Every function here is pure, so panning and zooming are
 * tested without a screen.
 */

/**
 * Where the screen looks on the board.
 */
export interface Camera {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

/**
 * A point, on the board or on the screen.
 */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * A rectangle: its top left corner, width and height.
 */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * The furthest out the camera goes: 1%, as in the reference whiteboard, so a board of 10,000 blocks
 * fits on one screen (#159).
 */
export const MIN_ZOOM = 0.01;

/**
 * The closest in the camera goes.
 */
export const MAX_ZOOM = 4;

/**
 * The camera a new board opens with.
 */
export const HOME_CAMERA: Camera = Object.freeze({ x: -80, y: -80, zoom: 1 });

/**
 * Keeps a zoom between MIN_ZOOM and MAX_ZOOM; anything that is not a finite number is 1.
 */
export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

/**
 * Whether two cameras show the same view: the same offset and the same zoom.
 */
export function sameView(one: Camera, other: Camera): boolean {
  return one.x === other.x && one.y === other.y && one.zoom === other.zoom;
}

/**
 * The board point under a screen point.
 */
export function screenToBoard(camera: Camera, screen: Point): Point {
  return { x: screen.x / camera.zoom + camera.x, y: screen.y / camera.zoom + camera.y };
}

/**
 * The screen point a board point is drawn at.
 */
export function boardToScreen(camera: Camera, board: Point): Point {
  return { x: (board.x - camera.x) * camera.zoom, y: (board.y - camera.y) * camera.zoom };
}

/**
 * Moves the camera by a distance in screen pixels, as a drag or a scroll does.
 */
export function pan(camera: Camera, deltaX: number, deltaY: number): Camera {
  return {
    x: camera.x - deltaX / camera.zoom,
    y: camera.y - deltaY / camera.zoom,
    zoom: camera.zoom,
  };
}

/**
 * Zooms by `factor` keeping the board point under `screen` where it is, as zooming at the
 * pointer does.
 */
export function zoomAt(camera: Camera, screen: Point, factor: number): Camera {
  const anchor = screenToBoard(camera, screen);
  const zoom = clampZoom(camera.zoom * (Number.isFinite(factor) && factor > 0 ? factor : 1));
  return { x: anchor.x - screen.x / zoom, y: anchor.y - screen.y / zoom, zoom };
}

/**
 * The part of the board a screen of `width` by `height` pixels shows.
 */
export function visibleRect(camera: Camera, width: number, height: number): Rect {
  return { x: camera.x, y: camera.y, w: width / camera.zoom, h: height / camera.zoom };
}

/**
 * The camera that shows every rectangle in `rects` on a screen of `width` by `height`, with a
 * margin around them, never closer than 1; the home camera when there are none.
 */
export function fitRects(
  rects: readonly Rect[],
  width: number,
  height: number,
  margin = 48,
): Camera {
  if (rects.length === 0 || width <= 0 || height <= 0) return HOME_CAMERA;
  const left = Math.min(...rects.map((rect) => rect.x));
  const top = Math.min(...rects.map((rect) => rect.y));
  const right = Math.max(...rects.map((rect) => rect.x + rect.w));
  const bottom = Math.max(...rects.map((rect) => rect.y + rect.h));
  const spanX = Math.max(1, right - left);
  const spanY = Math.max(1, bottom - top);
  const zoom = clampZoom(
    Math.min(1, (width - margin * 2) / spanX, (height - margin * 2) / spanY),
  );
  // Center the content in the screen at that zoom.
  return {
    x: left - (width / zoom - spanX) / 2,
    y: top - (height / zoom - spanY) / 2,
    zoom,
  };
}

/**
 * Whether two rectangles overlap.
 */
export function overlaps(left: Rect, right: Rect): boolean {
  return left.x <= right.x + right.w && right.x <= left.x + left.w &&
    left.y <= right.y + right.h && right.y <= left.y + left.h;
}

/**
 * Where a line from `from` towards the middle of `rect` crosses the rectangle's edge.
 */
export function edgePoint(rect: Rect, from: Point): Point {
  const center = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
  const dx = from.x - center.x;
  const dy = from.y - center.y;
  if (dx === 0 && dy === 0) return center;
  // Scale the direction until it reaches the nearer of the two edges it heads for.
  const scale = Math.min(
    dx === 0 ? Number.POSITIVE_INFINITY : rect.w / 2 / Math.abs(dx),
    dy === 0 ? Number.POSITIVE_INFINITY : rect.h / 2 / Math.abs(dy),
  );
  return { x: center.x + dx * scale, y: center.y + dy * scale };
}

/**
 * The camera at `camera`'s zoom that puts the board point `point` in the middle of a screen of
 * `viewport` (a click in the minimap, #146). A point or a screen that is not usable leaves the
 * camera as it is.
 */
export function centeredCamera(
  camera: Camera,
  viewport: { readonly width: number; readonly height: number },
  point: Point,
): Camera {
  const { width, height } = viewport;
  if (![point.x, point.y, width, height].every(Number.isFinite) || width < 0 || height < 0) {
    return camera;
  }
  const zoom = clampZoom(camera.zoom);
  return { x: point.x - width / 2 / zoom, y: point.y - height / 2 / zoom, zoom };
}

/**
 * The zoom levels Zoom in and Zoom out step through (#157), from 1% to 400%.
 */
export const ZOOM_LADDER: readonly number[] = Object.freeze([
  0.01,
  0.02,
  0.03,
  0.05,
  0.1,
  0.15,
  0.2,
  0.25,
  0.33,
  0.5,
  0.75,
  1,
  1.25,
  1.5,
  2,
  3,
  4,
]);

/**
 * How near a level counts as on it: 0.5%, so 99.7% steps in to 125%, not to 100%.
 */
export const LADDER_TOLERANCE = 0.005;

/**
 * The next level up the ladder from `zoom` (the smallest one past it) or down it (the largest
 * one short of it), or null at the end of the ladder or for a zoom that is not a positive number.
 */
export function ladderStep(zoom: number, direction: "in" | "out"): number | null {
  if (!Number.isFinite(zoom) || zoom <= 0) return null;
  if (direction === "in") {
    return ZOOM_LADDER.find((level) => level > zoom * (1 + LADDER_TOLERANCE)) ?? null;
  }
  return ZOOM_LADDER.findLast((level) => level < zoom / (1 + LADDER_TOLERANCE)) ?? null;
}
