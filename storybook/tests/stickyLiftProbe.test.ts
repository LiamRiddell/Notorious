/**
 * @module
 * Tests for the sticky lift's reading (../scripts/stickyLiftProbe.ts, ADR-0442): the sticky board
 * is measured beside the largest one against its own budget at 60, at a zoom inside the middle
 * form, and the camera script keeps the middle of the screen where it was and refuses a zoom that
 * is not a number above zero.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { BESIDE_BOARDS, PROBE_BLOCKS } from "../scripts/performanceProbe/probeSetup.ts";
import { budgetOf } from "../scripts/frameStatistics.ts";
import {
  liftZoomScript,
  STICKY_LIFT_BOARD,
  STICKY_LIFT_BUDGET,
  STICKY_LIFT_STORY,
  STICKY_LIFT_ZOOM,
  zoomAboutMiddle,
} from "../scripts/stickyLiftProbe.ts";

const BUDGETS: unknown = JSON.parse(
  await Deno.readTextFile(new URL("../../benchmarks/budgets.json", import.meta.url)),
);

Deno.test("sticky lift probe: the sticky board is measured beside the largest one at 60", () => {
  assert(BESIDE_BOARDS.includes(STICKY_LIFT_BOARD));
  assertEquals(STICKY_LIFT_BOARD.minimumBlocks, PROBE_BLOCKS);
  assertEquals(budgetOf(BUDGETS, STICKY_LIFT_BUDGET), { limit: 60, kind: "min", unit: "fps" });
  // Inside the middle form, where the lift is drawn from the shared texture.
  assert(STICKY_LIFT_ZOOM >= 0.15 && STICKY_LIFT_ZOOM < 0.35);
});

Deno.test("sticky lift probe: the camera moves to the zoom about the middle of the screen", () => {
  const script = zoomAboutMiddle(0.25, 1280, 800);
  assertStringIncludes(script, "x: camera.x + 640 / camera.zoom - 640 / 0.25");
  assertStringIncludes(script, "y: camera.y + 400 / camera.zoom - 400 / 0.25");
  assertStringIncludes(liftZoomScript(STICKY_LIFT_STORY, { width: 1280, height: 800 }), "0.25");
  // Any other story keeps its fitted camera.
  assertEquals(
    liftZoomScript("canvas-board--largest-board", { width: 1280, height: 800 }),
    "false",
  );
});

Deno.test("sticky lift probe: hostile: a zoom that is no number above zero moves nothing", () => {
  for (const zoom of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, undefined]) {
    assertEquals(zoomAboutMiddle(zoom, 1280, 800), "false", String(zoom));
  }
});
