/**
 * @module
 * Moving the view from the minimap (#146): a drag moves the camera by the pointer's travel over
 * the map's scale, a press must move more than DRAG_THRESHOLD to drag, the map's name says how
 * much of the board is in view, its keys run view commands, and the wheel zooms a scene about a
 * board point; a click on a collaborator's view goes to its middle (#152); hostile numbers leave
 * the camera as it was.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { boardToScreen, type Camera, centeredCamera, type Point } from "@notorious/canvas";
import {
  clickTarget,
  DRAG_THRESHOLD,
  draggedCamera,
  MAP_ARROW,
  minimapKeyCall,
  movedEnough,
  overviewLabel,
  visibleShare,
  zoomSceneAround,
} from "../src/minimapGestures.ts";

const START: Camera = { x: 100, y: 50, zoom: 0.5 };

Deno.test("minimap drag: the camera moves by the pointer's travel over the map's scale", () => {
  assertEquals(draggedCamera(START, 0.1, { x: 10, y: 10 }, { x: 30, y: 15 }), {
    x: 300,
    y: 100,
    zoom: 0.5,
  });
  for (const scale of NUMERIC_EDGES) {
    const camera = draggedCamera(START, scale, { x: 0, y: 0 }, { x: 5, y: 5 });
    assert([camera.x, camera.y, camera.zoom].every(Number.isFinite), String(scale));
    if (!(scale > 0) || !Number.isFinite(scale)) assertEquals(camera, START, String(scale));
  }
  assertEquals(draggedCamera(START, 1, { x: 0, y: 0 }, { x: Number.NaN, y: 0 }), START);
});

Deno.test("minimap press: a drag only past the threshold", () => {
  assert(!movedEnough({ x: 0, y: 0 }, { x: DRAG_THRESHOLD, y: 0 }));
  assert(movedEnough({ x: 0, y: 0 }, { x: DRAG_THRESHOLD, y: 1 }));
  assert(!movedEnough({ x: 0, y: 0 }, { x: Number.NaN, y: 0 }), "no drag from a broken point");
});

Deno.test("minimap name: how much of the board is in view, or an empty board", () => {
  const extent = { x: 0, y: 0, w: 1000, h: 1000 };
  assertEquals(visibleShare({ x: 0, y: 0, w: 500, h: 680 }, extent), 34);
  assertEquals(visibleShare({ x: -5000, y: -5000, w: 20_000, h: 20_000 }, extent), 100);
  assertEquals(visibleShare({ x: 5000, y: 0, w: 10, h: 10 }, extent), 0);
  assertEquals(visibleShare(null, extent), 0);
  assertEquals(visibleShare({ x: 0, y: 0, w: 10, h: 10 }, null), null);
  assertEquals(visibleShare({ x: 0, y: 0, w: 1, h: 1 }, { x: 0, y: 0, w: 0, h: 0 }), 100);
  assertEquals(overviewLabel(34), "Board overview, showing 34% of the board");
  assertEquals(overviewLabel(null), "Board overview, empty board");
  for (const value of NUMERIC_EDGES) {
    const share = visibleShare({ x: value, y: 0, w: value, h: 10 }, extent);
    assert(share === 0 || (share !== null && share >= 0 && share <= 100), String(value));
  }
});

Deno.test("minimap keys: arrows pan a tenth (Shift half), plus and minus zoom, Enter fits", () => {
  assertEquals(minimapKeyCall("ArrowRight", false), {
    command: "app.view.pan",
    input: { x: MAP_ARROW.step, y: 0, unit: "viewport" },
  });
  assertEquals(minimapKeyCall("ArrowUp", true), {
    command: "app.view.pan",
    input: { x: 0, y: -MAP_ARROW.large, unit: "viewport" },
  });
  assertEquals(minimapKeyCall("+", false)?.command, "app.view.zoom_in");
  assertEquals(minimapKeyCall("=", false)?.command, "app.view.zoom_in");
  assertEquals(minimapKeyCall("-", false)?.command, "app.view.zoom_out");
  assertEquals(minimapKeyCall("Enter", false)?.command, "app.view.fit");
  for (const key of ["a", "Escape", "Tab", " ", "__proto__", "constructor", "", "ArrowLeftx"]) {
    assertEquals(minimapKeyCall(key, false), null, key);
  }
});

Deno.test("minimap wheel: a scene zooms about a board point, which stays put", () => {
  let camera: Camera = { x: 0, y: 0, zoom: 1 };
  const smooth: { screen: Point; factor: number }[] = [];
  const scene = {
    get camera() {
      return camera;
    },
    setCamera: (next: Camera) => void (camera = next),
    zoomSmoothly: (screen: Point, factor: number) => void smooth.push({ screen, factor }),
  };
  const point = { x: 2000, y: -500 };
  const before = boardToScreen(camera, point);
  zoomSceneAround(scene, point, 2, false);
  const after = boardToScreen(camera, point);
  assertAlmostEquals(after.x, before.x);
  assertAlmostEquals(after.y, before.y);
  assertEquals(camera.zoom, 2);
  // A mouse notch is eased about the board point's place on screen, even off screen.
  zoomSceneAround(scene, point, 1.2, true);
  assertEquals(smooth.length, 1);
  // Hostile factors and points zoom nothing.
  const kept = camera;
  for (const factor of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    zoomSceneAround(scene, point, factor, false);
  }
  zoomSceneAround(scene, { x: Number.NaN, y: 0 }, 2, false);
  zoomSceneAround(scene, { x: 0, y: Number.POSITIVE_INFINITY }, 2, false);
  assertEquals(camera, kept);
  assertEquals(smooth.length, 1);
});

Deno.test("center on: the board point in the middle of the screen at the same zoom", () => {
  const camera = centeredCamera({ x: 0, y: 0, zoom: 2 }, { width: 800, height: 600 }, {
    x: 1000,
    y: 500,
  });
  assertEquals(camera, { x: 800, y: 350, zoom: 2 });
  const start = { x: 1, y: 2, zoom: 1 };
  for (const value of NUMERIC_EDGES) {
    if (Number.isFinite(value)) continue;
    assertEquals(centeredCamera(start, { width: 800, height: 600 }, { x: value, y: 0 }), start);
  }
  assertEquals(centeredCamera(start, { width: -1, height: 600 }, { x: 0, y: 0 }), start);
});

Deno.test("minimap click: on a collaborator's view, to its middle; elsewhere, to the point", () => {
  const view = { x: 100, y: 50, w: 200, h: 100 };
  assertEquals(clickTarget(view, { x: 120, y: 60 }), { x: 200, y: 100 });
  assertEquals(clickTarget(null, { x: 120, y: 60 }), { x: 120, y: 60 });
  assertEquals(clickTarget(null, null), null);
  // A view or a point that is not finite is passed over, never sent as a camera.
  assertEquals(clickTarget({ ...view, w: Number.POSITIVE_INFINITY }, { x: 1, y: 2 }), {
    x: 1,
    y: 2,
  });
  assertEquals(clickTarget({ ...view, x: Number.NaN }, { x: Number.NaN, y: 0 }), null);
  for (const value of NUMERIC_EDGES) {
    const target = clickTarget({ x: value, y: value, w: 10, h: 10 }, null);
    assert(
      target === null || (Number.isFinite(target.x) && Number.isFinite(target.y)),
      String(value),
    );
  }
});
