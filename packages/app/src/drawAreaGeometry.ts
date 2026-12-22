/**
 * @module
 * The geometry of Draw an area (#1735, design specification 4.20.2): the rectangle a person drags
 * on the dimmed board, moves, resizes by a handle or by the keyboard, and the places of its
 * handles, its size pill and its island on the screen. Every area is in board units and is settled
 * before it is kept: finite, with each side from 1 to a million units, the same limits the export
 * command's schema holds (`validArea`), so a drag from right to left, a zero size, a number that is
 * not finite or a drag past a million units gives a sane rectangle or none, never a crash. Pure:
 * the overlay applies what these return.
 */
import {
  boardToScreen,
  type Camera,
  cursorFor,
  DRAG_THRESHOLD,
  type Handle,
  handleAt,
  type Point,
  type Rect,
  resizeRect,
  screenToBoard,
} from "@notorious/canvas";
import { clamp } from "@notorious/common";
import { SIZE } from "@notorious/ui";
import type { AreaRect } from "./exportOptions.ts";

/**
 * The shortest side an area may have, in board units.
 */
export const AREA_MIN_SIDE = 1;

/**
 * The longest side an area may have, in board units: the limit of the export command's schema.
 */
export const AREA_MAX_SIDE = 1_000_000;

/**
 * How far from the origin an area's corner may be, in board units: the command schema's range.
 */
export const AREA_MAX_COORDINATE = 1_000_000_000;

/**
 * How far an arrow moves the area, or Shift and an arrow resize it, in board units: one dot of the
 * canvas grid (`dot-gap`).
 */
export const AREA_STEP: number = SIZE["dot-gap"];

/**
 * The size of the area a key makes when none is drawn yet, in dots across and down.
 */
export const DEFAULT_AREA_DOTS = Object.freeze({ across: 16, down: 10 });

/**
 * What a press on the area grips: one of its eight handles, or its inside to move it.
 */
export type AreaGrip = Handle | "move";

/**
 * What an arrow key asks of the area: along `x` and `y` (each -1, 0 or 1), resizing it rather than
 * moving it when `resize` is set.
 */
export interface AreaNudge {
  readonly x: -1 | 0 | 1;
  readonly y: -1 | 0 | 1;
  readonly resize: boolean;
}

/**
 * The arrow keys, each as the direction it asks for.
 */
const ARROWS: Readonly<Record<string, { readonly x: -1 | 0 | 1; readonly y: -1 | 0 | 1 }>> = Object
  .freeze({
    ArrowLeft: { x: -1, y: 0 },
    ArrowRight: { x: 1, y: 0 },
    ArrowUp: { x: 0, y: -1 },
    ArrowDown: { x: 0, y: 1 },
  });

/**
 * Whether every number given is finite.
 */
function allFinite(...numbers: readonly number[]): boolean {
  return numbers.every((each) => typeof each === "number" && Number.isFinite(each));
}

/**
 * The area as the export may take it: a negative side turned round (a drag from right to left),
 * every number rounded to a whole board unit so what is drawn is exactly what is exported, each
 * side held from 1 to a million units and the corner within a billion, or null when a number is
 * not finite.
 */
export function settleArea(area: AreaRect): AreaRect | null {
  if (typeof area !== "object" || area === null) return null;
  if (!allFinite(area.x, area.y, area.w, area.h)) return null;
  const across = clamp(Math.round(Math.abs(area.w)), AREA_MIN_SIDE, AREA_MAX_SIDE);
  const down = clamp(Math.round(Math.abs(area.h)), AREA_MIN_SIDE, AREA_MAX_SIDE);
  const left = area.w < 0 ? area.x + area.w : area.x;
  const top = area.h < 0 ? area.y + area.h : area.y;
  return {
    x: clamp(Math.round(left), -AREA_MAX_COORDINATE, AREA_MAX_COORDINATE),
    y: clamp(Math.round(top), -AREA_MAX_COORDINATE, AREA_MAX_COORDINATE),
    w: across,
    h: down,
  };
}

/**
 * The area a drag from `from` to `to` draws, in either direction: the corner pressed stays, the
 * other follows the pointer, and a side past a million units stops there. Null when a point is not
 * finite or the drag has no width or no height yet, since that is no area.
 */
export function areaFromCorners(from: Point, to: Point): AreaRect | null {
  if (!allFinite(from?.x, from?.y, to?.x, to?.y)) return null;
  const across = Math.min(Math.abs(to.x - from.x), AREA_MAX_SIDE);
  const down = Math.min(Math.abs(to.y - from.y), AREA_MAX_SIDE);
  if (!(across > 0) || !(down > 0)) return null;
  return settleArea({
    x: to.x < from.x ? from.x - across : from.x,
    y: to.y < from.y ? from.y - down : from.y,
    w: across,
    h: down,
  });
}

/**
 * Keeps a resized rectangle within the longest side without moving the edge opposite the handle:
 * a west or north handle holds the east or south edge of `start` where it was.
 */
function holdFarEdges(result: Rect, start: Rect, grip: Handle): Rect {
  const across = Math.min(result.w, AREA_MAX_SIDE);
  const down = Math.min(result.h, AREA_MAX_SIDE);
  return {
    x: grip.includes("w") ? start.x + start.w - across : result.x,
    y: grip.includes("n") ? start.y + start.h - down : result.y,
    w: across,
    h: down,
  };
}

/**
 * The area after a drag of `grip` by `travel` board units from where the press began: its inside
 * moves it, a handle moves its edges and the opposite ones stay, down to the shortest side. A
 * travel that is not finite counts as none, and an area that cannot be settled is `start`.
 */
export function dragGrip(start: AreaRect, grip: AreaGrip, travel: Point): AreaRect {
  const dx = allFinite(travel?.x) ? travel.x : 0;
  const dy = allFinite(travel?.y) ? travel.y : 0;
  if (grip === "move") return settleArea({ ...start, x: start.x + dx, y: start.y + dy }) ?? start;
  const resized = resizeRect(start, grip, dx, dy, {
    keepRatio: false,
    fromCenter: false,
    minWidth: AREA_MIN_SIDE,
    minHeight: AREA_MIN_SIDE,
  });
  return settleArea(holdFarEdges(resized, start, grip)) ?? start;
}

/**
 * What a key asks of the area, or null for any key that is not an arrow, and for an arrow with Ctrl,
 * Alt or the Windows key held, which belong to the board. Shift and an arrow resize the area.
 */
export function nudgeOfKey(
  key: string,
  modifiers: {
    readonly ctrlKey: boolean;
    readonly metaKey: boolean;
    readonly shiftKey: boolean;
    readonly altKey: boolean;
  },
): AreaNudge | null {
  if (!Object.hasOwn(ARROWS, key)) return null;
  if (modifiers.ctrlKey || modifiers.metaKey || modifiers.altKey) return null;
  const direction = ARROWS[key];
  return direction === undefined ? null : { ...direction, resize: modifiers.shiftKey };
}

/**
 * The area after an arrow: moved one dot, or with `resize` its right and bottom sides moved one dot
 * (Right and Down grow it, Left and Up bring it in, the left and top staying put).
 */
export function nudgeArea(area: AreaRect, nudge: AreaNudge): AreaRect {
  const travel = { x: nudge.x * AREA_STEP, y: nudge.y * AREA_STEP };
  return dragGrip(area, nudge.resize ? "se" : "move", travel);
}

/**
 * The area a key makes when none is drawn yet: `DEFAULT_AREA_DOTS` dots, centered on the middle of
 * the view and on the grid. Null when the camera or the view cannot be measured.
 */
export function defaultArea(
  view: { readonly w: number; readonly h: number },
  camera: Camera,
): AreaRect | null {
  if (!allFinite(view?.w, view?.h, camera?.x, camera?.y, camera?.zoom)) return null;
  if (!(camera.zoom > 0) || !(view.w > 0) || !(view.h > 0)) return null;
  const middle = screenToBoard(camera, { x: view.w / 2, y: view.h / 2 });
  const across = DEFAULT_AREA_DOTS.across * AREA_STEP;
  const down = DEFAULT_AREA_DOTS.down * AREA_STEP;
  return settleArea({
    x: Math.round((middle.x - across / 2) / AREA_STEP) * AREA_STEP,
    y: Math.round((middle.y - down / 2) / AREA_STEP) * AREA_STEP,
    w: across,
    h: down,
  });
}

/**
 * The area as it lies on screen now, in pixels, or null when it or the camera is not finite.
 */
export function areaOnScreen(camera: Camera, area: AreaRect): Rect | null {
  if (!allFinite(area?.x, area?.y, area?.w, area?.h, camera?.x, camera?.y, camera?.zoom)) {
    return null;
  }
  if (!(camera.zoom > 0)) return null;
  const corner = boardToScreen(camera, { x: area.x, y: area.y });
  const shown = { x: corner.x, y: corner.y, w: area.w * camera.zoom, h: area.h * camera.zoom };
  return allFinite(shown.x, shown.y, shown.w, shown.h) ? shown : null;
}

/**
 * The board point under a point on the screen, or null when either is not finite.
 */
export function pointOnBoard(camera: Camera, point: Point): Point | null {
  if (!allFinite(point?.x, point?.y, camera?.x, camera?.y, camera?.zoom) || !(camera.zoom > 0)) {
    return null;
  }
  return screenToBoard(camera, point);
}

/**
 * What a press at `point` grips on the area as it lies on screen: a handle within the hit target
 * of the handles the area's size shows (`hit-target-min`, design specification 4.13), else its
 * inside to move it, else nothing, which starts a new area.
 */
export function gripAt(onScreen: Rect, point: Point): AreaGrip | null {
  if (!allFinite(onScreen?.x, onScreen?.y, onScreen?.w, onScreen?.h, point?.x, point?.y)) {
    return null;
  }
  const handle = handleAt(onScreen, point, 1, { reach: SIZE["hit-target-min"] / 2 });
  if (handle !== undefined) return handle;
  const inside = point.x >= onScreen.x && point.x <= onScreen.x + onScreen.w &&
    point.y >= onScreen.y && point.y <= onScreen.y + onScreen.h;
  return inside ? "move" : null;
}

/**
 * The cursor over a grip: the handle's resize arrow, the move cross inside, the crosshair of
 * drawing a new area anywhere else.
 */
export function cursorOfGrip(grip: AreaGrip | null): string {
  if (grip === null) return "crosshair";
  return grip === "move" ? "move" : cursorFor(grip);
}

/**
 * Where a box `height` tall sits under an area on a view `viewHeight` tall: `gap` under the area's
 * bottom edge, else above its top edge when there is no room under it, else at the view's bottom
 * edge, so the pill and the island are never off the screen. Returns the box's top.
 */
export function placeBelow(
  area: Rect,
  viewHeight: number,
  height: number,
  gap: number,
): number {
  if (!allFinite(area?.y, area?.h, viewHeight, height, gap)) return 0;
  const under = area.y + area.h + gap;
  if (under + height <= viewHeight) return under;
  const over = area.y - gap - height;
  if (over >= 0) return over;
  return Math.max(0, viewHeight - height - gap);
}

/**
 * Where a box's anchor stays on the view: `value` held from 0 to `extent`, 0 when it is not finite.
 */
export function anchorWithin(value: number, extent: number): number {
  if (!allFinite(value, extent)) return 0;
  return clamp(value, 0, Math.max(0, extent));
}

/**
 * A press under way on the dimmed board: what it grips (`"new"` for a press outside the area, which
 * draws another), where it began on the screen and on the board, and the area then.
 */
export interface AreaDrag {
  readonly grip: AreaGrip | "new";
  readonly from: Point;
  readonly startBoard: Point;
  readonly start: AreaRect | null;
}

/**
 * What a press at `point` (in pixels from the overlay's corner) begins: a drag of a handle, of the
 * inside, or of a new area. Null when the point or the camera cannot be measured.
 */
export function startDrag(point: Point, area: AreaRect | null, camera: Camera): AreaDrag | null {
  const startBoard = pointOnBoard(camera, point);
  if (startBoard === null) return null;
  const onScreen = area === null ? null : areaOnScreen(camera, area);
  const grip = onScreen === null ? null : gripAt(onScreen, point);
  return { grip: grip ?? "new", from: point, startBoard, start: area };
}

/**
 * The area a drag has made with the pointer at `point`: the new area from the corner pressed (none
 * until the pointer has traveled `DRAG_THRESHOLD` pixels, so a click draws nothing), or the grip's
 * area moved or resized by the travel. Null when there is no area yet or a number is not finite.
 */
export function areaOfDrag(drag: AreaDrag, point: Point, camera: Camera): AreaRect | null {
  const board = pointOnBoard(camera, point);
  if (board === null) return null;
  if (drag.grip === "new") {
    const traveled = Math.hypot(point.x - drag.from.x, point.y - drag.from.y);
    return traveled < DRAG_THRESHOLD ? null : areaFromCorners(drag.startBoard, board);
  }
  if (drag.start === null) return null;
  return dragGrip(drag.start, drag.grip, {
    x: board.x - drag.startBoard.x,
    y: board.y - drag.startBoard.y,
  });
}

/**
 * The area after an arrow key: the area moved or resized, or, with none drawn yet, the default area
 * in the middle of the view, so the keyboard can draw one. Null when none can be made.
 */
export function areaAfterNudge(
  area: AreaRect | null,
  nudge: AreaNudge,
  view: { readonly w: number; readonly h: number },
  camera: Camera,
): AreaRect | null {
  return area === null ? defaultArea(view, camera) : nudgeArea(area, nudge);
}
