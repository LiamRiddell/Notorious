/**
 * Where the camera goes for a find match (findCamera.ts, #210): the match is centered in the room
 * the chrome leaves free, the zoom is kept unless the match is under 32 pixels or larger than the
 * room, and numbers that cannot be used leave the camera alone.
 */
import { assertAlmostEquals, assertEquals } from "@std/assert";
import { type Camera, clampZoom } from "@notorious/canvas";
import { cameraForMatch, FIT_PADDING, MIN_MATCH_PIXELS } from "../src/findCamera.ts";

const ROOM = { x: 0, y: 0, w: 1000, h: 800 };
const START: Camera = { x: 50, y: 60, zoom: 1 };

/**
 * Where a board point lands on screen under a camera.
 */
function onScreen(camera: Camera, x: number, y: number) {
  return { x: (x - camera.x) * camera.zoom, y: (y - camera.y) * camera.zoom };
}

Deno.test("cameraForMatch: a readable match keeps the zoom and is centered", () => {
  const camera = cameraForMatch({ x: 2000, y: 500, w: 200, h: 100 }, START, ROOM);
  assertEquals(camera.zoom, 1);
  const middle = onScreen(camera, 2100, 550);
  assertAlmostEquals(middle.x, 500);
  assertAlmostEquals(middle.y, 400);
});

Deno.test("cameraForMatch: the room need not start at the corner", () => {
  const room = { x: 300, y: 80, w: 600, h: 500 };
  const camera = cameraForMatch({ x: 0, y: 0, w: 100, h: 100 }, START, room);
  const middle = onScreen(camera, 50, 50);
  assertAlmostEquals(middle.x, 600);
  assertAlmostEquals(middle.y, 330);
});

Deno.test("cameraForMatch: a match under 32 pixels across is zoomed in on with 20% around it", () => {
  const camera = cameraForMatch({ x: 0, y: 0, w: 10, h: 10 }, START, ROOM);
  assertEquals(camera.zoom, clampZoom(800 / (10 * (1 + FIT_PADDING * 2))));
  const exactly = cameraForMatch({ x: 0, y: 0, w: MIN_MATCH_PIXELS, h: 5 }, START, ROOM);
  assertEquals(exactly.zoom, 1, "32 pixels is readable");
  const under = cameraForMatch({ x: 0, y: 0, w: MIN_MATCH_PIXELS - 1, h: 5 }, START, ROOM);
  assertEquals(under.zoom > 1, true);
});

Deno.test("cameraForMatch: a match larger than the room is fitted", () => {
  const camera = cameraForMatch({ x: 0, y: 0, w: 4000, h: 1000 }, START, ROOM);
  assertAlmostEquals(camera.zoom, 1000 / (4000 * 1.4), 1e-9);
  const middle = onScreen(camera, 2000, 500);
  assertAlmostEquals(middle.x, 500);
  assertAlmostEquals(middle.y, 400);
});

Deno.test("cameraForMatch: the zoom stays within the limits", () => {
  const tiny = cameraForMatch({ x: 0, y: 0, w: 0.0001, h: 0.0001 }, START, ROOM);
  assertEquals(tiny.zoom, clampZoom(Number.MAX_VALUE));
  const huge = cameraForMatch({ x: 0, y: 0, w: 1e9, h: 1e9 }, START, ROOM);
  assertEquals(huge.zoom, clampZoom(0));
});

Deno.test("cameraForMatch: a line with no height is read as a unit across", () => {
  const camera = cameraForMatch({ x: 100, y: 100, w: 500, h: 0 }, START, ROOM);
  assertEquals(Number.isFinite(camera.x) && Number.isFinite(camera.y), true);
  assertEquals(camera.zoom, 1);
});

Deno.test("cameraForMatch: a match or room that cannot be used leaves the camera as it is", () => {
  const bad = [NaN, Infinity, -Infinity];
  for (const number of bad) {
    assertEquals(cameraForMatch({ x: number, y: 0, w: 10, h: 10 }, START, ROOM), START);
    assertEquals(cameraForMatch({ x: 0, y: 0, w: number, h: 10 }, START, ROOM), START);
    assertEquals(
      cameraForMatch({ x: 0, y: 0, w: 10, h: 10 }, START, { ...ROOM, w: number }),
      START,
    );
  }
  assertEquals(cameraForMatch({ x: 0, y: 0, w: -1, h: 10 }, START, ROOM), START);
  assertEquals(cameraForMatch({ x: 0, y: 0, w: 10, h: 10 }, START, { ...ROOM, h: 0 }), START);
  assertEquals(cameraForMatch({ x: 0, y: 0, w: 10, h: 10 }, START, { ...ROOM, w: -5 }), START);
  const stuck = { x: 1, y: 2, zoom: 0 };
  assertEquals(cameraForMatch({ x: 0, y: 0, w: 10, h: 10 }, stuck, ROOM), stuck);
  const odd = { x: 1, y: 2, zoom: NaN };
  assertEquals(cameraForMatch({ x: 0, y: 0, w: 10, h: 10 }, odd, ROOM), odd);
});

Deno.test("cameraForMatch: negative zero and a match at the origin give finite numbers", () => {
  const camera = cameraForMatch({ x: -0, y: -0, w: 100, h: 100 }, START, ROOM);
  assertEquals([camera.x, camera.y, camera.zoom].every(Number.isFinite), true);
});
