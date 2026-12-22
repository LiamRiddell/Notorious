/**
 * @module
 * The zoom to read keeps the edited block inside the room clear of the chrome (#1577): whole and
 * centered when it fits at a readable zoom, its start inside the room when it does not, for a
 * block under the tool rail, at the board's edge, in a very small window and in a huge one, and
 * nothing at all for numbers that are not numbers.
 */
import { assert, assertEquals } from "@std/assert";
import { type Camera, MAX_ZOOM, type Rect } from "../src/camera.ts";
import { READING_ROOM_MARGIN, readingCamera } from "../src/readingCamera.ts";

/**
 * Where a board rectangle is drawn on the canvas under `camera`.
 */
function onScreen(camera: Camera, rect: Rect): Rect {
  return {
    x: (rect.x - camera.x) * camera.zoom,
    y: (rect.y - camera.y) * camera.zoom,
    w: rect.w * camera.zoom,
    h: rect.h * camera.zoom,
  };
}

/**
 * Whether `inner` lies inside `outer`, to a hundredth of a pixel.
 */
function inside(inner: Rect, outer: Rect): boolean {
  const slack = 0.01;
  return inner.x >= outer.x - slack && inner.y >= outer.y - slack &&
    inner.x + inner.w <= outer.x + outer.w + slack &&
    inner.y + inner.h <= outer.y + outer.h + slack;
}

/**
 * A window 1280 by 800 with the tool rail 64 pixels wide on its left and a panel 320 wide on
 * its right: the room between them.
 */
const ROOM: Rect = { x: 64, y: 0, w: 1280 - 64 - 320, h: 800 };

/**
 * A Mermaid diagram's editor, 480 by 320 board units.
 */
const DIAGRAM: Rect = { x: 0, y: 0, w: 480, h: 320 };

Deno.test("reading camera: a block under the rail is brought whole into the room, centered", () => {
  // Far out, with the block's left half drawn under the rail.
  const far: Camera = { x: 240, y: -100, zoom: 0.2 };
  assert(onScreen(far, DIAGRAM).x < ROOM.x, "the block starts under the rail");
  const camera = readingCamera(far, DIAGRAM, 1, 0.6, ROOM);
  assert(camera !== null);
  assertEquals(camera.zoom, 1);
  const drawn = onScreen(camera, DIAGRAM);
  assert(inside(drawn, ROOM), JSON.stringify(drawn));
  const middle = ROOM.x + ROOM.w / 2;
  assertEquals(Math.round(drawn.x + drawn.w / 2), Math.round(middle));
});

Deno.test("reading camera: a block that would not fit at the reading zoom stops at the zoom that keeps it whole", () => {
  const big: Rect = { x: 1000, y: 1000, w: 1600, h: 600 };
  const camera = readingCamera({ x: 0, y: 0, zoom: 0.1 }, big, 1, 0.5, ROOM);
  assert(camera !== null);
  const fits = (ROOM.w - READING_ROOM_MARGIN * 2) / big.w;
  assertEquals(camera.zoom, fits);
  assert(inside(onScreen(camera, big), ROOM));
});

Deno.test("reading camera: a block too big to be whole at a readable zoom keeps its start inside the room", () => {
  const huge: Rect = { x: -5000, y: 3000, w: 20_000, h: 9000 };
  const camera = readingCamera({ x: 0, y: 0, zoom: 0.02 }, huge, 1.2, 0.6, ROOM);
  assert(camera !== null);
  assertEquals(camera.zoom, 1.2, "readable comes first");
  const drawn = onScreen(camera, huge);
  assertEquals(
    Math.round(drawn.x),
    ROOM.x + READING_ROOM_MARGIN,
    "its left edge clear of the rail",
  );
  assertEquals(Math.round(drawn.y), ROOM.y + READING_ROOM_MARGIN);
});

Deno.test("reading camera: a block at the board's far edge and a block with no width are placed", () => {
  const edge: Rect = { x: 1e7, y: -1e7, w: 300, h: 200 };
  const camera = readingCamera({ x: 0, y: 0, zoom: 0.05 }, edge, 2, 0.5, ROOM);
  assert(camera !== null);
  assert(inside(onScreen(camera, edge), ROOM));
  const line: Rect = { x: 10, y: 10, w: 0, h: 120 };
  const thin = readingCamera({ x: 0, y: 0, zoom: 0.1 }, line, 2, 0.5, ROOM);
  assert(thin !== null);
  assertEquals(thin.zoom, 2);
  assert(inside(onScreen(thin, line), ROOM));
});

Deno.test("reading camera: a very small window keeps the editor's start inside what is left", () => {
  // A window 200 by 150 with the rail taking 64 of it.
  const small: Rect = { x: 64, y: 0, w: 136, h: 150 };
  const camera = readingCamera({ x: 0, y: 0, zoom: 0.1 }, DIAGRAM, 1, 0.6, small);
  assert(camera !== null);
  const drawn = onScreen(camera, DIAGRAM);
  assert(drawn.x >= small.x, "never under the rail");
  assert(drawn.y >= small.y);
  // A room too small for a margin uses all of it.
  const tiny: Rect = { x: 64, y: 0, w: 20, h: 20 };
  const fitted = readingCamera(
    { x: 0, y: 0, zoom: 0.001 },
    { x: 0, y: 0, w: 10, h: 10 },
    2,
    1,
    tiny,
  );
  assert(fitted !== null);
  assert(inside(onScreen(fitted, { x: 0, y: 0, w: 10, h: 10 }), tiny));
});

Deno.test("reading camera: hostile: numbers that are not numbers, no room or no zoom move nothing", () => {
  const camera: Camera = { x: 0, y: 0, zoom: 0.2 };
  const bad = [NaN, Infinity, -Infinity];
  for (const value of bad) {
    assertEquals(readingCamera({ ...camera, x: value }, DIAGRAM, 1, 0.5, ROOM), null);
    assertEquals(readingCamera(camera, { ...DIAGRAM, w: value }, 1, 0.5, ROOM), null);
    assertEquals(readingCamera(camera, DIAGRAM, value, 0.5, ROOM), null);
    assertEquals(readingCamera(camera, DIAGRAM, 1, value, ROOM), null);
    assertEquals(readingCamera(camera, DIAGRAM, 1, 0.5, { ...ROOM, h: value }), null);
  }
  assertEquals(readingCamera({ ...camera, zoom: 0 }, DIAGRAM, 1, 0.5, ROOM), null);
  assertEquals(readingCamera(camera, DIAGRAM, -1, 0.5, ROOM), null);
  assertEquals(readingCamera(camera, { ...DIAGRAM, h: -5 }, 1, 0.5, ROOM), null);
  assertEquals(readingCamera(camera, DIAGRAM, 1, 0.5, { ...ROOM, w: 0 }), null, "rail fills it");
  const past = readingCamera(camera, DIAGRAM, 1e9, 0.5, ROOM);
  assert(past !== null && past.zoom <= MAX_ZOOM, "never past the closest zoom");
});
