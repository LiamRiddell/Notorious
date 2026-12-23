/**
 * The rooms a fit frames content in (#3978, `fitRooms` and `roomsClearOfFloating` in
 * canvasInsets.ts): the canvas less the parts along its edges, stepped round every floating part
 * (the zoom card with its minimap, the board's name, the banners) in each way that leaves room, so
 * the last blocks of a fit are never under a floating control and the scene can keep the room that
 * shows them largest. A hidden minimap gives its space back; hostile rectangles change nothing; a
 * window too small to step round a part leaves the part alone.
 */
import { assert, assertEquals } from "@std/assert";
import type { Rect } from "@notorious/canvas";
import {
  type CanvasInset,
  CanvasInsets,
  fitRoom,
  fitRooms,
  LEAST_FIT_ROOM,
  roomClearOfFloating,
  roomsClearOfFloating,
} from "../src/canvasInsets.ts";

const WINDOW = { width: 1280, height: 820 };

/**
 * The chrome of a 1280 by 820 window as the report measured it: the tool rail at the start, the
 * board's name at the top start, the zoom card with its minimap at the bottom end.
 */
const RAIL: CanvasInset = { rect: { x: 8, y: 120, w: 56, h: 520 }, edge: "left" };
const NAME: CanvasInset = { rect: { x: 72, y: 12, w: 300, h: 40 }, edge: "none" };
const MINIMAP_AND_ZOOM: CanvasInset = { rect: { x: 1026, y: 578, w: 238, h: 230 }, edge: "none" };
const ZOOM_ONLY: CanvasInset = { rect: { x: 1026, y: 758, w: 238, h: 50 }, edge: "none" };

/**
 * A scene that is only its canvas, as `fitRoom` reads it.
 */
function sceneOf(): { viewport: typeof WINDOW; readable(): void } {
  return { viewport: WINDOW, readable: () => {} };
}

/**
 * The insets of a board with `parts` registered.
 */
function insetsOf(...parts: readonly CanvasInset[]): CanvasInsets {
  const insets = new CanvasInsets();
  parts.forEach((part, index) => insets.register(`part-${index}`, part));
  return insets;
}

/**
 * Whether two rectangles share any area.
 */
function meets(one: Rect, other: Rect): boolean {
  return one.x < other.x + other.w && other.x < one.x + one.w && one.y < other.y + other.h &&
    other.y < one.y + one.h;
}

Deno.test("fit rooms: no part of the chrome is inside any room, and the best is most of the canvas (#3978)", () => {
  const rooms = fitRooms(sceneOf(), insetsOf(RAIL, NAME, MINIMAP_AND_ZOOM));
  assert(rooms.length >= 2, "the card can be cleared by height or by width");
  for (const room of rooms) {
    for (const part of [RAIL, NAME, MINIMAP_AND_ZOOM]) {
      assert(!meets(room, part.rect), `${JSON.stringify(room)} meets ${JSON.stringify(part)}`);
    }
  }
  const [best] = rooms;
  assert(best !== undefined && best.w * best.h > 0.6 * WINDOW.width * WINDOW.height);
  // One keeps the full width above the card, one the full height beside it.
  assert(rooms.some((room) => room.w === 1216 && room.y >= NAME.rect.y + NAME.rect.h));
  assert(rooms.some((room) => room.h >= WINDOW.height - NAME.rect.y - NAME.rect.h));
});

Deno.test("fit room: with the minimap hidden the fit uses the space it gave back (#3978)", () => {
  const [withMap] = fitRooms(sceneOf(), insetsOf(RAIL, NAME, MINIMAP_AND_ZOOM));
  const without = fitRooms(sceneOf(), insetsOf(RAIL, NAME, ZOOM_ONLY));
  assert(withMap !== undefined && without[0] !== undefined);
  assert(without[0].w * without[0].h > withMap.w * withMap.h);
  for (const room of without) assert(!meets(room, ZOOM_ONLY.rect));
});

Deno.test("fit room: a part that is not there changes nothing", () => {
  assertEquals(fitRoom(sceneOf(), insetsOf()), { x: 0, y: 0, w: 1280, h: 820 });
  assertEquals(fitRoom(sceneOf(), insetsOf(RAIL)), { x: 64, y: 0, w: 1216, h: 820 });
  assertEquals(fitRooms(sceneOf(), insetsOf()), [{ x: 0, y: 0, w: 1280, h: 820 }]);
  assertEquals(fitRooms(sceneOf(), insetsOf(RAIL)), [{ x: 64, y: 0, w: 1216, h: 820 }]);
});

Deno.test("fit room: a floating part keeps the side with the most room, each part in turn", () => {
  const room = { x: 0, y: 0, w: 1000, h: 800 };
  // Wide and short at the foot: the room is the canvas above it.
  const foot: CanvasInset = { rect: { x: 100, y: 700, w: 800, h: 100 }, edge: "none" };
  assertEquals(roomClearOfFloating(room, [foot]), { x: 0, y: 0, w: 1000, h: 700 });
  // Both ways round it are offered, the larger first: above the foot, or beside it (100 across).
  assertEquals(roomsClearOfFloating(room, [foot]), [{ x: 0, y: 0, w: 1000, h: 700 }]);
  // A card at the top start corner: the room starts under it.
  const corner: CanvasInset = { rect: { x: 0, y: 0, w: 200, h: 60 }, edge: "none" };
  assertEquals(roomClearOfFloating(room, [corner]), { x: 0, y: 60, w: 1000, h: 740 });
  // A part along an edge is the safe area's business, not this one's.
  const rail: CanvasInset = { rect: { x: 0, y: 0, w: 60, h: 800 }, edge: "left" };
  assertEquals(roomClearOfFloating(room, [rail]), room);
});

Deno.test("fit room: a part outside the room, empty or not finite is passed over", () => {
  const room = { x: 0, y: 0, w: 1000, h: 800 };
  const outside: CanvasInset = { rect: { x: 2000, y: 2000, w: 100, h: 100 }, edge: "none" };
  const empty: CanvasInset = { rect: { x: 10, y: 10, w: 0, h: 0 }, edge: "none" };
  const broken: CanvasInset = { rect: { x: Number.NaN, y: 0, w: 100, h: 100 }, edge: "none" };
  const infinite: CanvasInset = { rect: { x: 0, y: 0, w: Infinity, h: 100 }, edge: "none" };
  const negative: CanvasInset = { rect: { x: 0, y: 0, w: -50, h: 100 }, edge: "none" };
  assertEquals(roomClearOfFloating(room, [outside, empty, broken, infinite, negative]), room);
  assertEquals(roomsClearOfFloating(room, [outside, empty, broken, infinite, negative]), [room]);
});

Deno.test("fit room: a part that would leave too little room is left alone, never an empty room", () => {
  const room = { x: 0, y: 0, w: 300, h: 300 };
  const cover: CanvasInset = { rect: { x: 0, y: 0, w: 300, h: 300 }, edge: "none" };
  assertEquals(roomClearOfFloating(room, [cover]), room);
  // Either side would leave under LEAST_FIT_ROOM across: the part stays over what it covers.
  const slab: CanvasInset = { rect: { x: 100, y: 0, w: LEAST_FIT_ROOM, h: 300 }, edge: "none" };
  assertEquals(roomClearOfFloating(room, [slab]), room);
});

Deno.test("fit room: several parts are each stepped round, however they are listed", () => {
  const parts = [NAME, MINIMAP_AND_ZOOM];
  const room = { x: 64, y: 0, w: 1216, h: 820 };
  const forward = roomsClearOfFloating(room, parts);
  assertEquals(forward, roomsClearOfFloating(room, [...parts].reverse()));
  for (const each of forward) for (const part of parts) assert(!meets(each, part.rect));
  // No room lies inside another, and the rooms come largest first.
  for (const [index, each] of forward.entries()) {
    const next = forward[index + 1];
    if (next !== undefined) assert(each.w * each.h >= next.w * next.h);
  }
});
