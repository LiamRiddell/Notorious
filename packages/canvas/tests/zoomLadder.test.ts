/**
 * @module
 * The zoom ladder (#157): Zoom in and Zoom out step through 1, 2, 3, 5, 10, 15, 20, 25, 33, 50,
 * 75, 100, 125, 150, 200, 300 and 400 percent with a 0.5% tolerance, stop at the ends, and the
 * eased step keeps the board point under its anchor still on every frame; quick presses each land
 * exactly one step further.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import {
  boardToScreen,
  ladderStep,
  MAX_ZOOM,
  MIN_ZOOM,
  screenToBoard,
  ZOOM_LADDER,
} from "../src/camera.ts";
import {
  isZoomMotionSettled,
  ladderMotion,
  stepZoomMotion,
  type ZoomMotion,
} from "../src/cameraMotion.ts";

/**
 * The levels visited stepping from `start` until the ladder ends, in percent.
 */
function walk(start: number, direction: "in" | "out"): number[] {
  const seen: number[] = [];
  let zoom: number | null = start;
  for (let guard = 0; guard < 40; guard++) {
    zoom = ladderStep(zoom, direction);
    if (zoom === null) break;
    seen.push(Math.round(zoom * 100));
  }
  return seen;
}

Deno.test("zoom ladder: from 1% to 400%, in order", () => {
  assertEquals(ZOOM_LADDER[0], MIN_ZOOM);
  assertEquals(ZOOM_LADDER.at(-1), MAX_ZOOM);
  for (let index = 1; index < ZOOM_LADDER.length; index++) {
    assert((ZOOM_LADDER[index] ?? 0) > (ZOOM_LADDER[index - 1] ?? 0));
  }
});

Deno.test("zoom ladder: from 100% five steps reach 400%, and no further", () => {
  assertEquals(walk(1, "in"), [125, 150, 200, 300, 400]);
  assertEquals(ladderStep(4, "in"), null);
});

Deno.test("zoom ladder: from 100% out visits every level down to 1% and stops", () => {
  assertEquals(walk(1, "out"), [75, 50, 33, 25, 20, 15, 10, 5, 3, 2, 1]);
  assertEquals(ladderStep(0.01, "out"), null);
});

Deno.test("zoom ladder: between levels, the next one each way, within a 0.5% tolerance", () => {
  assertEquals(ladderStep(0.87, "in"), 1);
  assertEquals(ladderStep(0.87, "out"), 0.75);
  assertEquals(ladderStep(0.997, "in"), 1.25, "99.7% counts as 100%");
  assertEquals(ladderStep(1.004, "out"), 0.75, "100.4% counts as 100%");
  assertEquals(ladderStep(0.014, "out"), 0.01);
  assertEquals(ladderStep(3.99, "in"), null, "399% counts as 400%");
  assertEquals(ladderStep(0.01004, "out"), null, "1.004% counts as 1%");
});

Deno.test("zoom ladder: a zoom that is not a positive number steps nowhere", () => {
  for (const zoom of NUMERIC_EDGES) {
    if (Number.isFinite(zoom) && zoom > 0) continue;
    assertEquals(ladderStep(zoom, "in"), null, String(zoom));
    assertEquals(ladderStep(zoom, "out"), null, String(zoom));
  }
});

Deno.test("zoom ladder: the anchor's board point stays within half a pixel on every frame", () => {
  const anchor = { x: 640, y: 300 };
  let camera = { x: -120, y: 80, zoom: 1 };
  const board = screenToBoard(camera, anchor);
  const motion = ladderMotion(camera, camera.zoom, "in", anchor);
  if (motion === null) throw new Error("no step");
  assertEquals(motion.targetZoom, 1.25);
  for (let frame = 0; frame < 40 && !isZoomMotionSettled(camera, motion); frame++) {
    camera = stepZoomMotion(camera, motion, 16);
    const at = boardToScreen(camera, board);
    assertAlmostEquals(at.x, anchor.x, 0.5);
    assertAlmostEquals(at.y, anchor.y, 0.5);
  }
  assertEquals(camera.zoom, 1.25);
});

Deno.test("zoom ladder: ten quick presses land exactly ten steps on, or at the limit", () => {
  let camera = { x: 0, y: 0, zoom: 1 };
  let motion: ZoomMotion | null = null;
  for (let press = 0; press < 10; press++) {
    const heading: number = motion === null ? camera.zoom : motion.targetZoom;
    motion = ladderMotion(camera, heading, "out", { x: 100, y: 100 }, motion) ?? motion;
    // A frame between presses: the camera is only part of the way there.
    if (motion !== null) camera = stepZoomMotion(camera, motion, 8);
  }
  assertEquals(motion?.targetZoom, 0.02, "ten steps down from 100%");
  for (let press = 0; press < 30; press++) {
    const heading: number = motion === null ? camera.zoom : motion.targetZoom;
    motion = ladderMotion(camera, heading, "in", { x: 100, y: 100 }, motion) ?? motion;
  }
  assertEquals(motion?.targetZoom, 4, "and no further than 400%");
});
