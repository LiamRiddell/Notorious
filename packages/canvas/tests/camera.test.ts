import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import {
  boardToScreen,
  clampZoom,
  edgePoint,
  fitRects,
  HOME_CAMERA,
  MAX_ZOOM,
  MIN_ZOOM,
  overlaps,
  pan,
  screenToBoard,
  visibleRect,
  zoomAt,
} from "../src/camera.ts";

Deno.test("camera: screen and board points convert back and forth", () => {
  const camera = { x: 100, y: -50, zoom: 2 };
  const board = screenToBoard(camera, { x: 40, y: 60 });
  assertEquals(board, { x: 120, y: -20 });
  assertEquals(boardToScreen(camera, board), { x: 40, y: 60 });
});

Deno.test("camera: zooming keeps the point under the pointer where it is", () => {
  const camera = { x: 0, y: 0, zoom: 1 };
  const screen = { x: 300, y: 200 };
  const before = screenToBoard(camera, screen);
  const zoomed = zoomAt(camera, screen, 1.5);
  const after = screenToBoard(zoomed, screen);
  assertAlmostEquals(after.x, before.x, 1e-9);
  assertAlmostEquals(after.y, before.y, 1e-9);
  assertEquals(zoomed.zoom, 1.5);
});

Deno.test("camera: zoom stays within its limits, whatever it is asked", () => {
  assertEquals(zoomAt(HOME_CAMERA, { x: 0, y: 0 }, 1e9).zoom, MAX_ZOOM);
  assertEquals(zoomAt(HOME_CAMERA, { x: 0, y: 0 }, 1e-9).zoom, MIN_ZOOM);
  for (const value of [...NUMERIC_EDGES, NaN, Infinity, -1, 0]) {
    const zoom = clampZoom(value);
    assert(zoom >= MIN_ZOOM && zoom <= MAX_ZOOM && Number.isFinite(zoom), String(value));
    const camera = zoomAt(HOME_CAMERA, { x: 10, y: 10 }, value);
    assert(Number.isFinite(camera.x) && Number.isFinite(camera.zoom), String(value));
  }
});

Deno.test("camera: panning moves by screen pixels at any zoom", () => {
  assertEquals(pan({ x: 0, y: 0, zoom: 2 }, 100, -40), { x: -50, y: 20, zoom: 2 });
  assertEquals(visibleRect({ x: 10, y: 20, zoom: 2 }, 800, 600), { x: 10, y: 20, w: 400, h: 300 });
});

Deno.test("camera: fitting shows every block, never closer than 100%", () => {
  const camera = fitRects([{ x: 0, y: 0, w: 100, h: 100 }], 1000, 800);
  assertEquals(camera.zoom, 1);
  // The block sits in the middle of the screen.
  assertAlmostEquals(boardToScreen(camera, { x: 50, y: 50 }).x, 500, 1e-9);
  const wide = fitRects(
    [{ x: 0, y: 0, w: 10_000, h: 100 }, { x: -5_000, y: 0, w: 10, h: 10 }],
    1000,
    800,
  );
  assert(wide.zoom < 0.1);
  assertEquals(fitRects([], 1000, 800), HOME_CAMERA);
  assertEquals(fitRects([{ x: 0, y: 0, w: 1, h: 1 }], 0, 0), HOME_CAMERA);
});

Deno.test("camera: rectangles overlap at their edges", () => {
  const rect = { x: 0, y: 0, w: 10, h: 10 };
  assert(overlaps(rect, { x: 10, y: 10, w: 5, h: 5 }));
  assert(!overlaps(rect, { x: 11, y: 0, w: 5, h: 5 }));
});

Deno.test("camera: a connector meets a block at its edge, from any side", () => {
  const rect = { x: 0, y: 0, w: 100, h: 50 };
  assertEquals(edgePoint(rect, { x: 500, y: 25 }), { x: 100, y: 25 });
  assertEquals(edgePoint(rect, { x: 50, y: -500 }), { x: 50, y: 0 });
  assertEquals(edgePoint(rect, { x: 50, y: 25 }), { x: 50, y: 25 });
});
