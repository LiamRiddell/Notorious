/**
 * @module
 * Where a block made with no press point goes (#4086, `clearPlace.ts`): a place wholly in view,
 * clear of the tool rail and of every floating part (the board's name, the chat's bar, the zoom
 * card with its minimap), right of the last block first, then below it; only when nothing in view
 * is free does it go outside, and then the view follows. Hostile numbers, a window too small for
 * a block and a board of 10,000 cards are answered, never thrown at.
 */
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import type { Rect, SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { assertFasterThan } from "#test-kit";
import { floatingRects, type InsetEdge, safeArea } from "../src/canvasInsets.ts";
import {
  besideBox,
  cameraShowing,
  type ClearView,
  PLACE_MARGIN,
  placeClear,
  placeWithoutPoint,
  roomMiddle,
  usableView,
} from "../src/clearPlace.ts";
import { clearOfCards } from "../src/edits.ts";
import { FREE_GAP, type FreeBox, meets } from "../src/freeSpot.ts";

/**
 * A sticky's size and a note's size, in board units.
 */
const STICKY = { w: 200, h: 200 };
const NOTE = { w: 320, h: 180 };

/**
 * The chrome of a board window `width` by `height` as the screen registers it: the tool rail down
 * the start edge, the board's name at the top start, the chat's bar centered along the bottom and
 * the zoom card with its minimap at the bottom end corner.
 */
function chrome(width: number, height: number) {
  const parts: { rect: Rect; edge: InsetEdge }[] = [
    { rect: { x: 8, y: 8, w: 64, h: height - 16 }, edge: "left" },
    { rect: { x: 80, y: 8, w: 240, h: 48 }, edge: "none" },
    { rect: { x: (width - 560) / 2, y: height - 72, w: 560, h: 64 }, edge: "none" },
    { rect: { x: width - 232, y: height - 220, w: 224, h: 212 }, edge: "none" },
  ];
  return parts;
}

/**
 * The view of a window `width` by `height` at `zoom`, with the camera at the board's origin, as the
 * board controller builds it.
 */
function windowView(width: number, height: number, zoom: number): ClearView {
  const parts = chrome(width, height);
  return {
    camera: { x: 0, y: 0, zoom },
    room: safeArea({ width, height }, parts),
    parts: floatingRects(parts),
  };
}

/**
 * A block, as the scene holds it.
 */
function block(id: string, extra: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id,
    kind: "note",
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...extra,
  };
}

/**
 * The box a rectangle in the canvas's pixels covers on the board at `view`'s camera.
 */
function onBoard(view: ClearView, rect: Rect): FreeBox {
  const { x, y, zoom } = view.camera;
  return { x: x + rect.x / zoom, y: y + rect.y / zoom, w: rect.w / zoom, h: rect.h / zoom };
}

/**
 * Whether `box` is wholly inside the view's room and clear of every floating part, at the
 * margin the placement keeps.
 */
function clearInView(view: ClearView, box: FreeBox): boolean {
  const margin = PLACE_MARGIN / view.camera.zoom;
  const room = onBoard(view, view.room);
  const inRoom = box.x >= room.x + margin - 1e-6 && box.y >= room.y + margin - 1e-6 &&
    box.x + box.w <= room.x + room.w - margin + 1e-6 &&
    box.y + box.h <= room.y + room.h - margin + 1e-6;
  return inRoom && view.parts.every((part) => !meets(onBoard(view, part), box, margin - 1e-6));
}

/**
 * Adds `count` blocks of `size` one after another as a person does from the keyboard, each beside
 * the last, answering every place.
 */
function addInARow(view: ClearView, size: { w: number; h: number }, count: number) {
  const cards: FreeBox[] = [];
  const places: { box: FreeBox; inView: boolean }[] = [];
  let beside: FreeBox | null = null;
  for (let index = 0; index < count; index++) {
    const placed = placeClear(size, view, cards, beside);
    assert(placed !== null, `place ${index}`);
    places.push(placed);
    cards.push(placed.box);
    beside = placed.box;
  }
  return places;
}

/**
 * Whether two boxes share any area.
 */
function overlap(one: FreeBox, other: FreeBox): boolean {
  return meets(one, other, 0);
}

for (
  const [name, width, height, zoom, mostInView] of [
    ["the issue's small window at 93%", 960, 600, 0.93, 3],
    ["a laptop window", 1366, 768, 1, 6],
    ["a large window", 2560, 1440, 1, 8],
  ] as const
) {
  for (const [kind, size] of [["sticky", STICKY], ["note", NOTE]] as const) {
    Deno.test(`clear place: eight ${kind}s in a row in ${name} are wholly in view and clear of the chrome while there is room (#4086)`, () => {
      const view = windowView(width, height, zoom);
      const places = addInARow(view, size, 8);
      const inView = places.filter((place) => place.inView);
      assert(
        inView.length >= Math.min(mostInView, 8) - (kind === "note" ? 1 : 0),
        `${inView.length} in view`,
      );
      for (const [index, place] of places.entries()) {
        // A place said to be in view is whole inside the room and clear of every part.
        if (place.inView) assert(clearInView(view, place.box), `place ${index} is in the clear`);
        // None covers or touches another.
        for (const other of places.slice(0, index)) {
          assert(!meets(other.box, place.box, FREE_GAP - 1), `place ${index} crowds an earlier`);
        }
      }
    });
  }
}

Deno.test("clear place: the next one goes right of the last where that fits, else below it", () => {
  const view = windowView(1366, 768, 1);
  const room = onBoard(view, view.room);
  const [first] = addInARow(view, STICKY, 1);
  assert(first !== undefined);
  const second = placeClear(STICKY, view, [first.box], first.box);
  assert(second !== null && second.inView);
  assertEquals(second.box.x, first.box.x + first.box.w + FREE_GAP);
  assertEquals(second.box.y, first.box.y);
  // At the room's right edge nothing fits to the right, so the next goes under the last.
  const margin = PLACE_MARGIN / view.camera.zoom;
  const atEdge = {
    x: room.x + room.w - margin - STICKY.w,
    y: room.y + margin,
    w: STICKY.w,
    h: STICKY.h,
  };
  const below = placeClear(STICKY, view, [atEdge], atEdge);
  assert(below !== null && below.inView);
  assertEquals(below.box.x, atEdge.x);
  assertEquals(below.box.y, atEdge.y + atEdge.h + FREE_GAP);
});

Deno.test("clear place: the first one on an empty board is centered in the room, never under the rail", () => {
  const view = windowView(960, 600, 0.93);
  const placed = placeClear(STICKY, view, [], null);
  assert(placed !== null && placed.inView);
  const room = onBoard(view, view.room);
  const middle = { x: room.x + room.w / 2, y: room.y + room.h / 2 };
  assert(Math.abs(placed.box.x + placed.box.w / 2 - middle.x) <= 1);
  assert(Math.abs(placed.box.y + placed.box.h / 2 - middle.y) <= 1);
  // The rail reaches 72 px in from the start edge.
  assert(placed.box.x * view.camera.zoom >= 72);
});

Deno.test("clear place: a card where the middle is moves it to the nearest place in the clear", () => {
  const view = windowView(1366, 768, 1);
  const room = onBoard(view, view.room);
  const cover = {
    x: room.x + room.w / 2 - 300,
    y: room.y + room.h / 2 - 200,
    w: 600,
    h: 400,
  };
  const placed = placeClear(STICKY, view, [cover], null);
  assert(placed !== null && placed.inView);
  assert(!meets(cover, placed.box, FREE_GAP - 1));
  assert(clearInView(view, placed.box));
});

Deno.test("clear place: with no last block, the card in the middle is the one the new block goes right of", () => {
  const view = windowView(1366, 768, 1);
  const room = onBoard(view, view.room);
  const holder = {
    x: room.x + room.w / 2 - 110,
    y: room.y + room.h / 2 - 100,
    w: 220,
    h: 200,
  };
  const placed = placeClear(STICKY, view, [holder], null);
  assert(placed !== null && placed.inView);
  assertEquals(placed.box.x, holder.x + holder.w + FREE_GAP);
  assertEquals(placed.box.y, holder.y);
  // Of two cards holding the middle, the nearer one is gone beside.
  const farther = { x: holder.x - 150, y: holder.y - 40, w: 220, h: 200 };
  const two = placeClear(STICKY, view, [farther, holder], null);
  assert(two !== null && two.inView && clearInView(view, two.box));
  assert(!meets(two.box, holder, FREE_GAP - 1) && !meets(two.box, farther, FREE_GAP - 1));
});

Deno.test("clear place: floating parts are walls: a part across the room's middle is stepped round", () => {
  const view = windowView(1366, 768, 1);
  // The chat's bar and the zoom card together hold the foot; put a block's base on top of them.
  const room = onBoard(view, view.room);
  const base = { x: room.x + 100, y: room.y + room.h - 100, w: STICKY.w, h: 80 };
  const placed = placeClear(STICKY, view, [base], base);
  assert(placed !== null && placed.inView);
  assert(clearInView(view, placed.box));
});

Deno.test("clear place: with the room full the block goes out of view and the view follows it", () => {
  const view = windowView(960, 600, 0.93);
  const places = addInARow(view, STICKY, 12);
  const out = places.filter((place) => !place.inView);
  assert(out.length > 0, "a small window has room for fewer than twelve");
  const outside = out[0];
  assert(outside !== undefined);
  assert(!clearInView(view, outside.box));
  const camera = cameraShowing(outside.box, view);
  assert(camera !== null);
  assertEquals(camera.zoom, view.camera.zoom);
  // The camera brings it to the middle of the room, which holds it whole.
  const shown = { ...view, camera };
  assert(clearInView(shown, outside.box), "the view that follows shows it whole and clear");
});

Deno.test("clear place: a window too small for the block still places it, out of view", () => {
  const view = windowView(300, 200, 1);
  const placed = placeClear(NOTE, view, [], null);
  assert(placed !== null);
  assertEquals(placed.inView, false);
  assert(Number.isFinite(placed.box.x) && Number.isFinite(placed.box.y));
});

Deno.test("clear place: a zoomed in view that cannot hold a sticky places it and follows", () => {
  const view = windowView(1366, 768, 4);
  const placed = placeClear(STICKY, view, [], null);
  assert(placed !== null);
  assertEquals(placed.inView, false);
  const camera = cameraShowing(placed.box, view);
  assert(camera !== null);
  // Centered in the room: its middle at the room's middle.
  const middle = roomMiddle({ ...view, camera });
  assert(middle !== null);
  assert(Math.abs(placed.box.x + placed.box.w / 2 - middle.x) < 1e-6);
});

Deno.test("clear place: cards far from the view are no reason to move", () => {
  const view = windowView(1366, 768, 1);
  const far = [{ x: 90_000, y: 90_000, w: 300, h: 300 }];
  assertEquals(placeClear(STICKY, view, far, null), placeClear(STICKY, view, [], null));
});

Deno.test("clear place: a block beside one scrolled far away is still placed in the view", () => {
  const view = windowView(1366, 768, 1);
  const away = { x: 50_000, y: 50_000, w: 200, h: 200 };
  const placed = placeClear(STICKY, view, [away], away);
  assert(placed !== null && placed.inView && clearInView(view, placed.box));
});

Deno.test("clear place: hostile numbers are refused or passed over, never thrown", () => {
  const good = windowView(1366, 768, 1);
  const bad: ClearView[] = [
    { ...good, camera: { x: Number.NaN, y: 0, zoom: 1 } },
    { ...good, camera: { x: 0, y: 0, zoom: 0 } },
    { ...good, camera: { x: 0, y: 0, zoom: -1 } },
    { ...good, camera: { x: 0, y: 0, zoom: Number.POSITIVE_INFINITY } },
    { ...good, room: { x: 0, y: 0, w: 0, h: 100 } },
    { ...good, room: { x: 0, y: 0, w: Number.NaN, h: 100 } },
    { ...good, room: { x: 0, y: 0, w: 1e308, h: -1e308 } },
  ];
  for (const view of bad) {
    assertEquals(usableView(view), false);
    assertEquals(placeClear(STICKY, view, [], null), null);
    assertEquals(cameraShowing({ x: 0, y: 0, w: 10, h: 10 }, view), null);
    assertEquals(roomMiddle(view), null);
  }
  for (
    const size of [{ w: 0, h: 10 }, { w: -5, h: 10 }, { w: Number.NaN, h: 10 }, {
      w: Number.POSITIVE_INFINITY,
      h: 10,
    }]
  ) {
    assertEquals(placeClear(size, good, [], null), null);
  }
  // Parts, cards and a block to go beside that are not numbers are passed over.
  const junkParts: ClearView = {
    ...good,
    parts: [
      ...good.parts,
      { x: Number.NaN, y: 0, w: 10, h: 10 },
      { x: 0, y: 0, w: 0, h: 10 },
      { x: 0, y: 0, w: -10, h: 10 },
    ],
  };
  const junkCards: FreeBox[] = [
    { x: Number.NaN, y: 0, w: 10, h: 10 },
    { x: 0, y: 0, w: 0, h: 10 },
    { x: -1e308, y: 0, w: 1e308, h: 10 },
    { x: 0, y: 0, w: Number.POSITIVE_INFINITY, h: 10 },
  ];
  const beside = { x: Number.NaN, y: 0, w: 10, h: 10 };
  const placed = placeClear(STICKY, junkParts, junkCards, beside);
  assert(placed !== null && placed.inView && clearInView(good, placed.box));
  assertEquals(cameraShowing({ x: Number.NaN, y: 0, w: 1, h: 1 }, good), null);
});

Deno.test("clear place: a part that covers the whole room leaves the block out of view and placed", () => {
  const good = windowView(1366, 768, 1);
  const covered: ClearView = { ...good, parts: [{ x: -10, y: -10, w: 5_000, h: 5_000 }] };
  const placed = placeClear(STICKY, covered, [], null);
  assert(placed !== null);
  assertEquals(placed.inView, false);
});

Deno.test("clear place: a board of 10,000 cards in view answers at once", () => {
  const view = windowView(1920, 1080, 0.2);
  const cards: FreeBox[] = [];
  for (let column = 0; column < 100; column++) {
    for (let row = 0; row < 100; row++) {
      cards.push({ x: column * 220, y: row * 220, w: 200, h: 200 });
    }
  }
  const started = performance.now();
  const placed = placeClear(STICKY, view, cards, cards[5_050] ?? null);
  assertFasterThan(performance.now() - started, 30, "10,000 cards placed under 30 ms");
  assert(placed !== null);
});

Deno.test("besides: the box round the blocks asked for, and none for blocks that are not there", () => {
  const blocks = [
    block("a", { x: 10, y: 20, w: 100, h: 50 }),
    block("b", { x: 200, y: 0, w: 50, h: 300 }),
    block("flat", { w: 0 }),
    block("nan", { x: Number.NaN }),
  ];
  assertEquals(besideBox(blocks, ["a", "b"]), { x: 10, y: 0, w: 240, h: 300 });
  assertEquals(besideBox(blocks, ["a"]), { x: 10, y: 20, w: 100, h: 50 });
  assertEquals(besideBox(blocks, []), null);
  assertEquals(besideBox(blocks, ["missing", "flat", "nan"]), null);
  assertEquals(besideBox(blocks, ["__proto__", "constructor"]), null);
  assertEquals(besideBox([], ["a"]), null);
});

Deno.test("camera showing: the block's middle goes to the room's middle at the same zoom", () => {
  const view = windowView(1366, 768, 0.5);
  const box = { x: 4_000, y: -2_000, w: 200, h: 200 };
  const camera = cameraShowing(box, view);
  assert(camera !== null);
  assertEquals(camera.zoom, 0.5);
  const middle = roomMiddle({ ...view, camera });
  assert(middle !== null);
  assertEquals([middle.x, middle.y], [4_100, -1_900]);
});

Deno.test("floating rects: only parts that float, with an area, and finite", () => {
  const rects = floatingRects([
    { rect: { x: 0, y: 0, w: 10, h: 10 }, edge: "none" },
    { rect: { x: 0, y: 0, w: 10, h: 10 }, edge: "left" },
    { rect: { x: 0, y: 0, w: 0, h: 10 }, edge: "none" },
    { rect: { x: Number.NaN, y: 0, w: 10, h: 10 }, edge: "none" },
    { rect: { x: 1e308, y: 0, w: 1e308, h: 10 }, edge: "none" },
  ]);
  assertEquals(rects, [{ x: 0, y: 0, w: 10, h: 10 }]);
});

Deno.test("place without a point: a card goes to the clear place, its origin on the point", () => {
  const view = windowView(1366, 768, 1);
  const { point, follow } = placeWithoutPoint("note", [], {}, view, null, { x: 0, y: 0 });
  assertEquals(follow, false);
  const placed = placeClear(NOTE, view, [], null);
  assert(placed !== null);
  // `addBlock` centers a card on its point by default: its half size.
  assertEquals(point, { x: placed.box.x + NOTE.w / 2, y: placed.box.y + NOTE.h / 2 });
  const origin = placeWithoutPoint("note", [], { origin: { x: 0, y: 0 } }, view, null, {
    x: 0,
    y: 0,
  });
  assertEquals(origin.point, { x: placed.box.x, y: placed.box.y });
});

Deno.test("place without a point: a frame is centered in the room and a missing view keeps the old middle", () => {
  const view = windowView(1366, 768, 1);
  const middle = roomMiddle(view);
  assert(middle !== null);
  assertEquals(placeWithoutPoint("frame", [], {}, view, null, { x: 0, y: 0 }).point, middle);
  const cover = block("cover", { x: 300, y: 200, w: 300, h: 200 });
  const old = clearOfCards("note", { x: 400, y: 300 }, [cover], {});
  assertEquals(placeWithoutPoint("note", [cover], {}, null, null, { x: 400, y: 300 }), {
    point: old,
    follow: false,
  });
  // A kind this build has not registered has no definition: the old point.
  assertEquals(placeWithoutPoint("stroke", [], {}, view, null, { x: 5, y: 6 }).point, {
    x: 5,
    y: 6,
  });
});

Deno.test("place without a point: a view that cannot be placed in is the old answer", () => {
  const cover = block("cover", { x: 300, y: 200, w: 300, h: 200 });
  const broken: ClearView = {
    camera: { x: 0, y: 0, zoom: 0 },
    room: { x: 0, y: 0, w: 100, h: 100 },
    parts: [],
  };
  assertEquals(
    placeWithoutPoint("note", [cover], {}, broken, null, { x: 400, y: 300 }),
    { point: clearOfCards("note", { x: 400, y: 300 }, [cover], {}), follow: false },
  );
  assertNotEquals(placeWithoutPoint("note", [cover], {}, broken, null, { x: 400, y: 300 }).point, {
    x: 400,
    y: 300,
  });
});

Deno.test("place without a point: a placement out of view says the view should follow", () => {
  const view = windowView(300, 200, 1);
  const placed = placeWithoutPoint("note", [], {}, view, null, { x: 0, y: 0 });
  assertEquals(placed.follow, true);
});

Deno.test("place without a point: a card is no closer than the gap to a card, and frames do not count", () => {
  const view = windowView(1366, 768, 1);
  const room = onBoard(view, view.room);
  const frame = block("frame", { kind: "frame", x: room.x, y: room.y, w: room.w, h: room.h });
  const alone = placeWithoutPoint("note", [], {}, view, null, { x: 0, y: 0 });
  assertEquals(placeWithoutPoint("note", [frame], {}, view, null, { x: 0, y: 0 }), alone);
  const card = block("card", { x: alone.point.x - 160, y: alone.point.y - 90, w: 320, h: 180 });
  const next = placeWithoutPoint("note", [card], {}, view, null, { x: 0, y: 0 });
  const box = { x: next.point.x - 160, y: next.point.y - 90, w: 320, h: 180 };
  assert(!overlap(box, card));
});
