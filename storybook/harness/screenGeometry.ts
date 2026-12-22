/**
 * @module
 * Where things are on the canvas, for play functions that must point at them: the middle of a
 * block on screen, and a point on the empty board. Pure, so the arithmetic is tested without a
 * screen; the harness feeds it the scene's camera and the heights the cards were drawn at.
 */
import {
  boardToScreen,
  type Camera,
  clampZoom,
  type Grip,
  gripScale,
  type Point,
  type Rect,
} from "@notorious/canvas";

/**
 * How far from any block a point must be to count as empty board, in screen pixels: the
 * selection outline, a resize corner and a frame's name band all reach past a block's edge.
 */
export const EMPTY_MARGIN = 32;

/**
 * A block's rectangle with the band its kind's grip adds around it (a frame's name band above
 * it), where the scene takes a press as a press on the block, so a point in it is never empty
 * board. A grip in screen pixels is as wide in board units as it is at `zoom`, and a block too
 * narrow on screen for its grip, or with none, keeps its rectangle.
 */
export function gripRect(rect: Rect, grip: Grip | null, zoom: number): Rect {
  if (grip === null) return rect;
  const scale = gripScale(grip, zoom);
  if (
    scale === 0 || !Number.isFinite(scale) ||
    !(rect.w * zoom >= grip.minimumWidth)
  ) return rect;
  return {
    x: rect.x - grip.left * scale,
    y: rect.y - grip.above * scale,
    w: rect.w + (grip.left + grip.right) * scale,
    h: rect.h + (grip.above + grip.below) * scale,
  };
}

/**
 * The spacing of the points tried when looking for empty board, in screen pixels.
 */
const SEARCH_STEP = 16;

/**
 * The largest screen side searched, in pixels, so a hostile size cannot make the search run
 * for ever.
 */
export const MAX_SCREEN_SIDE = 16_384;

/**
 * Whether a camera can turn board points into screen points.
 */
function usableCamera(camera: Camera): boolean {
  return Number.isFinite(camera.x) && Number.isFinite(camera.y) &&
    Number.isFinite(camera.zoom) &&
    camera.zoom > 0;
}

/**
 * The screen point at the middle of a rectangle on the board, or undefined when the camera or
 * the rectangle cannot be placed.
 */
export function screenCenter(camera: Camera, rect: Rect): Point | undefined {
  if (!usableCamera(camera)) return undefined;
  const center = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
  const screen = boardToScreen(camera, center);
  return Number.isFinite(screen.x) && Number.isFinite(screen.y) ? screen : undefined;
}

/**
 * A rectangle on the board as it covers the screen, grown by `margin` screen pixels.
 */
function screenRect(camera: Camera, rect: Rect, margin: number): Rect {
  const corner = boardToScreen(camera, rect);
  return {
    x: corner.x - margin,
    y: corner.y - margin,
    w: rect.w * camera.zoom + margin * 2,
    h: rect.h * camera.zoom + margin * 2,
  };
}

/**
 * A point on a screen of `width` by `height` pixels that no rectangle covers, keeping
 * EMPTY_MARGIN from each, searched row by row from the top left; undefined when the board
 * leaves no such point or the sizes cannot be searched.
 */
export function emptyScreenPoint(
  camera: Camera,
  rects: readonly Rect[],
  width: number,
  height: number,
): Point | undefined {
  if (!usableCamera(camera) || !(width > 0) || !(height > 0)) return undefined;
  if (!Number.isFinite(width) || !Number.isFinite(height)) return undefined;
  const right = Math.min(width, MAX_SCREEN_SIDE) - EMPTY_MARGIN;
  const bottom = Math.min(height, MAX_SCREEN_SIDE) - EMPTY_MARGIN;
  // Only the rectangles that reach the screen can cover a point on it.
  const covers = rects.map((rect) => screenRect(camera, rect, EMPTY_MARGIN))
    .filter((cover) =>
      cover.x <= right && cover.x + cover.w >= 0 && cover.y <= bottom &&
      cover.y + cover.h >= 0
    );
  // The search stays inside the screen's own margin, so the point is never on its edge.
  for (let y = EMPTY_MARGIN; y <= bottom; y += SEARCH_STEP) {
    for (let x = EMPTY_MARGIN; x <= right; x += SEARCH_STEP) {
      const inside = covers.some((cover) =>
        x >= cover.x && x <= cover.x + cover.w && y >= cover.y &&
        y <= cover.y + cover.h
      );
      if (!inside) return { x, y };
    }
  }
  return undefined;
}

/**
 * What a block added at a point needs around it (#1114).
 */
export interface RoomRequest {
  /**
   * The size of the room the new block may take, centered on the point, in screen pixels.
   */
  readonly room: { readonly w: number; readonly h: number };
  /**
   * Rectangles on the screen the room must keep clear of (the tool rail, the minimap), in screen
   * pixels from the canvas's top left corner.
   */
  readonly blocked: readonly Rect[];
}

/**
 * The most blocks on screen a search for room looks at; a board with more is too crowded for room
 * to be found by trying points, and the search ends at once.
 */
export const MAX_ROOM_COVERS = 400;

/**
 * The largest screen side searched for room, in pixels: more than any screen, and few enough
 * points to try and sort quickly.
 */
export const MAX_ROOM_SIDE = 4_096;

/**
 * Whether two rectangles share any area.
 */
function overlaps(first: Rect, second: Rect): boolean {
  return first.x < second.x + second.w && second.x < first.x + first.w &&
    first.y < second.y + second.h && second.y < first.y + first.h;
}

/**
 * A point on a screen of `width` by `height` pixels with room for a block around it: the room
 * `request` asks for, centered on the point, lies inside the screen (EMPTY_MARGIN from its edges),
 * clear of every block (EMPTY_MARGIN from each) and of every blocked rectangle. The point nearest
 * the middle of the screen is taken, so a block added there is seen whole and clear of the rail.
 * Undefined when the sizes cannot be searched, a rectangle cannot be placed, the room does not fit
 * the screen, no point has room, or more than MAX_ROOM_COVERS blocks are on screen.
 */
export function roomyScreenPoint(
  camera: Camera,
  rects: readonly Rect[],
  width: number,
  height: number,
  request: RoomRequest,
): Point | undefined {
  if (!usableCamera(camera) || !Number.isFinite(width) || !Number.isFinite(height)) {
    return undefined;
  }
  const { w: roomW, h: roomH } = request.room;
  if (!(width > 0) || !(height > 0) || !(roomW > 0) || !(roomH > 0)) return undefined;
  if (!Number.isFinite(roomW) || !Number.isFinite(roomH)) return undefined;
  const right = Math.min(width, MAX_ROOM_SIDE) - EMPTY_MARGIN;
  const bottom = Math.min(height, MAX_ROOM_SIDE) - EMPTY_MARGIN;
  if (roomW > right - EMPTY_MARGIN || roomH > bottom - EMPTY_MARGIN) return undefined;
  // Only the rectangles that reach the screen can take room from it.
  const screen = { x: 0, y: 0, w: right + EMPTY_MARGIN, h: bottom + EMPTY_MARGIN };
  const covers = rects.map((rect) => screenRect(camera, rect, EMPTY_MARGIN))
    .filter((cover) => overlaps(cover, screen));
  if (covers.length > MAX_ROOM_COVERS) return undefined;
  const taken = [...covers, ...request.blocked.filter((blocked) => overlaps(blocked, screen))];
  // Candidates are tried from the middle of the screen outward.
  const middle = { x: width / 2, y: height / 2 };
  const candidates: Point[] = [];
  for (let y = EMPTY_MARGIN + roomH / 2; y <= bottom - roomH / 2; y += SEARCH_STEP) {
    for (let x = EMPTY_MARGIN + roomW / 2; x <= right - roomW / 2; x += SEARCH_STEP) {
      candidates.push({ x, y });
    }
  }
  const away = (point: Point) => (point.x - middle.x) ** 2 + (point.y - middle.y) ** 2;
  candidates.sort((near, far) => away(near) - away(far));
  return candidates.find((point) => {
    const room = { x: point.x - roomW / 2, y: point.y - roomH / 2, w: roomW, h: roomH };
    return !taken.some((cover) => overlaps(cover, room));
  });
}

/**
 * The camera that shows the middle of the rectangles at `zoom` (kept within the camera's
 * limits) on a screen of the given size, or undefined when there is no zoom asked for or no
 * rectangle to show, so the caller fits the board instead. Rectangles that are not finite are
 * left out, and so is a camera that would not be finite.
 */
export function cameraOnMiddle(
  rects: readonly Rect[],
  zoom: number,
  screen: { readonly width: number; readonly height: number },
): Camera | undefined {
  if (!Number.isFinite(zoom) || zoom <= 0) return undefined;
  let left = Number.POSITIVE_INFINITY, top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY, bottom = Number.NEGATIVE_INFINITY;
  for (const rect of rects) {
    if (
      ![rect.x, rect.y, rect.w, rect.h].every((value) => Number.isFinite(value))
    ) continue;
    left = Math.min(left, rect.x);
    top = Math.min(top, rect.y);
    right = Math.max(right, rect.x + rect.w);
    bottom = Math.max(bottom, rect.y + rect.h);
  }
  if (!Number.isFinite(left)) return undefined;
  const kept = clampZoom(zoom);
  const width = Number.isFinite(screen.width) && screen.width > 0 ? screen.width : 0;
  const height = Number.isFinite(screen.height) && screen.height > 0 ? screen.height : 0;
  // Halves are added rather than the sum halved, so rectangles near the largest number do not
  // overflow to Infinity; a camera that still is not finite is refused.
  const x = left / 2 + right / 2 - width / kept / 2;
  const y = top / 2 + bottom / 2 - height / kept / 2;
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y, zoom: kept } : undefined;
}

/**
 * A rectangle on the board as it is on the screen, or undefined when the camera or the
 * rectangle cannot be placed.
 */
export function rectOnScreen(camera: Camera, rect: Rect): Rect | undefined {
  if (!usableCamera(camera)) return undefined;
  const corner = boardToScreen(camera, rect);
  const placed = {
    x: corner.x,
    y: corner.y,
    w: rect.w * camera.zoom,
    h: rect.h * camera.zoom,
  };
  return [placed.x, placed.y, placed.w, placed.h].every(Number.isFinite) ? placed : undefined;
}
