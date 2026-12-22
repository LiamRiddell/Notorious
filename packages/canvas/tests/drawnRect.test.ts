/**
 * @module
 * The box an add tool draws (#58), as pure geometry: from the press to the pointer in each
 * direction, a square with Shift, about the press with Alt, held to the kind's smallest size, its
 * moving edges snapped to other blocks' lines and to the grid, and points that are not finite.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { drawBox, drawnRect, movingEdges, placedRatio } from "../src/drawnRect.ts";
import { SnapTargets } from "../src/snapping.ts";

/**
 * Plain options: no keys held, a smallest size of 8 by 8.
 */
const PLAIN = Object.freeze({ square: false, fromCenter: false, minimum: { w: 8, h: 8 } });

/**
 * Options for `drawBox` with snapping on, no lines, no grid and a reach of 8 units.
 */
const SNAPPING = Object.freeze({
  ...PLAIN,
  snap: true,
  targets: new SnapTargets([]),
  reach: 8,
  grid: 0,
});

Deno.test("drawn box: from the press to the pointer, in each direction", () => {
  const anchor = { x: 100, y: 100 };
  assertEquals(drawnRect(anchor, { x: 300, y: 200 }, PLAIN), { x: 100, y: 100, w: 200, h: 100 });
  assertEquals(drawnRect(anchor, { x: -100, y: 0 }, PLAIN), { x: -100, y: 0, w: 200, h: 100 });
  assertEquals(drawnRect(anchor, { x: 300, y: 0 }, PLAIN), { x: 100, y: 0, w: 200, h: 100 });
  assertEquals(drawnRect(anchor, { x: -100, y: 200 }, PLAIN), { x: -100, y: 100, w: 200, h: 100 });
});

Deno.test("drawn box: held to a ratio, a rectangle sticky's 1.5 to 1 (#1800)", () => {
  const anchor = { x: 0, y: 0 };
  const wide = { ...PLAIN, square: true, ratio: 1.5 };
  // The width the longer of the two as the ratio reads them, the height from it.
  assertEquals(drawnRect(anchor, { x: 300, y: 50 }, wide), { x: 0, y: 0, w: 300, h: 200 });
  assertEquals(drawnRect(anchor, { x: 30, y: 200 }, wide), { x: 0, y: 0, w: 300, h: 200 });
  assertEquals(drawnRect(anchor, { x: -300, y: -10 }, wide), { x: -300, y: -200, w: 300, h: 200 });
  // The smallest box keeps the ratio too.
  assertEquals(drawnRect(anchor, { x: 1, y: 1 }, wide), { x: 0, y: 0, w: 12, h: 8 });
  // A ratio that is not a number above zero is a square.
  for (const ratio of [0, -2, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(
      drawnRect(anchor, { x: 300, y: 50 }, { ...wide, ratio }),
      { x: 0, y: 0, w: 300, h: 300 },
      String(ratio),
    );
  }
  // Unheld, the ratio is not read.
  assertEquals(drawnRect(anchor, { x: 300, y: 50 }, { ...PLAIN, ratio: 1.5 }), {
    x: 0,
    y: 0,
    w: 300,
    h: 50,
  });
});

Deno.test("drawn box: a click's size gives the ratio a drag keeps, 1 for none or a broken one", () => {
  assertEquals(placedRatio({ w: 300, h: 200 }), 1.5);
  assertEquals(placedRatio({ w: 200, h: 200 }), 1);
  assertEquals(placedRatio(null), 1);
  assertEquals(placedRatio({ w: 300, h: 0 }), 1);
  assertEquals(placedRatio({ w: Number.NaN, h: 200 }), 1);
  assertEquals(placedRatio({ w: -300, h: 200 }), 1);
});

Deno.test("drawn box: Shift draws a square of the longer side, Alt grows about the press", () => {
  const anchor = { x: 0, y: 0 };
  const square = { ...PLAIN, square: true };
  assertEquals(drawnRect(anchor, { x: 50, y: -200 }, square), { x: 0, y: -200, w: 200, h: 200 });
  assertEquals(drawnRect(anchor, { x: -30, y: 10 }, square), { x: -30, y: 0, w: 30, h: 30 });
  const centered = { ...PLAIN, fromCenter: true };
  assertEquals(drawnRect(anchor, { x: 50, y: -20 }, centered), { x: -50, y: -20, w: 100, h: 40 });
  const both = { ...PLAIN, square: true, fromCenter: true };
  assertEquals(drawnRect(anchor, { x: 10, y: -40 }, both), { x: -40, y: -40, w: 80, h: 80 });
});

Deno.test("drawn box: held to the smallest size, growing away from the press", () => {
  const anchor = { x: 100, y: 100 };
  const frame = { ...PLAIN, minimum: { w: 80, h: 80 } };
  assertEquals(drawnRect(anchor, { x: 100, y: 100 }, frame), { x: 100, y: 100, w: 80, h: 80 });
  assertEquals(drawnRect(anchor, { x: 90, y: 300 }, frame), { x: 20, y: 100, w: 80, h: 200 });
  // A square takes the larger of the two smallest sides.
  const tall = { ...PLAIN, square: true, minimum: { w: 10, h: 40 } };
  assertEquals(drawnRect(anchor, { x: 101, y: 101 }, tall), { x: 100, y: 100, w: 40, h: 40 });
  // About the press, the smallest box is centered on it.
  const centered = { ...frame, fromCenter: true };
  assertEquals(drawnRect(anchor, { x: 101, y: 100 }, centered), { x: 60, y: 60, w: 80, h: 80 });
});

Deno.test("hostile: a pointer that is not finite draws the smallest box at the press", () => {
  for (const value of NUMERIC_EDGES) {
    const rect = drawnRect({ x: 0, y: 0 }, { x: value, y: value }, PLAIN);
    assert([rect.x, rect.y, rect.w, rect.h].every(Number.isFinite), String(value));
    assert(rect.w >= 8 && rect.h >= 8, String(value));
  }
  assertEquals(drawnRect({ x: 5, y: 5 }, { x: Number.NaN, y: Number.NaN }, PLAIN), {
    x: 5,
    y: 5,
    w: 8,
    h: 8,
  });
});

Deno.test("drawn box: the moving edges are the ones on the pointer's side", () => {
  const anchor = { x: 0, y: 0 };
  assertEquals(movingEdges(anchor, { x: 5, y: 5 }), {
    left: false,
    right: true,
    top: false,
    bottom: true,
  });
  assertEquals(movingEdges(anchor, { x: -5, y: -5 }), {
    left: true,
    right: false,
    top: true,
    bottom: false,
  });
  // A pointer straight below the press moves the right edge, as the box grows right.
  assertEquals(movingEdges(anchor, { x: 0, y: 9 }).right, true);
});

Deno.test("drawn box: the moving edges snap to a line, then the grid; keys turn it off", () => {
  const targets = new SnapTargets([{ x: 400, y: 0, w: 100, h: 600 }]);
  const lined = drawBox({ x: 100, y: 100 }, { x: 396, y: 293 }, { ...SNAPPING, targets, grid: 20 });
  assertEquals(lined.rect, { x: 100, y: 100, w: 300, h: 200 });
  assert(lined.guides.some((guide) => guide.axis === "x"));
  const off = drawBox({ x: 100, y: 100 }, { x: 396, y: 293 }, {
    ...SNAPPING,
    targets,
    snap: false,
  });
  assertEquals([off.rect.w, off.rect.h, off.guides.length], [296, 193, 0]);
  // A square or a box about the press moves two edges at once, so it does not snap.
  const square = drawBox({ x: 100, y: 100 }, { x: 396, y: 293 }, {
    ...SNAPPING,
    targets,
    square: true,
  });
  assertEquals([square.rect.w, square.guides.length], [296, 0]);
});
