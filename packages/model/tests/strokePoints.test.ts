/**
 * A stroke's points (#167, ADR-0106): samples freed of anything not finite, simplified to half a
 * screen pixel at the zoom drawn, kept to the 10,000 point limit however many arrive, a Shift line
 * held to 45 degree steps, and the stored flat list read back point for point.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import {
  DEFAULT_PRESSURE,
  eraseAlong,
  finiteSamples,
  MAX_ERASED_PIECES,
  MAX_STROKE_POINTS,
  placedStroke,
  simplifyPoints,
  simplifyStroke,
  straightEnd,
  strokeBounds,
  type StrokePoint,
  strokePointsOf,
  strokePressure,
} from "../src/blocks/strokePoints.ts";

/**
 * A point with the default pressure.
 */
const at = (x: number, y: number, pressure = DEFAULT_PRESSURE): StrokePoint => ({ x, y, pressure });

Deno.test("stroke points: a straight run of samples keeps only its ends", () => {
  const line = Array.from({ length: 100 }, (_, step) => at(step, step * 2));
  assertEquals(simplifyPoints(line, 0.5), [at(0, 0), at(99, 198)]);
  // A corner is kept.
  const corner = [at(0, 0), at(5, 0), at(10, 0), at(10, 5), at(10, 10)];
  assertEquals(simplifyPoints(corner, 0.5), [at(0, 0), at(10, 0), at(10, 10)]);
  // Two points or fewer, or no tolerance, come back as they are.
  assertEquals(simplifyPoints([at(1, 2)], 0.5), [at(1, 2)]);
  assertEquals(simplifyPoints(corner, 0), corner);
  assertEquals(simplifyPoints(corner, Number.NaN), corner);
});

Deno.test("stroke points: the tolerance is half a screen pixel at the zoom drawn", () => {
  // A wobble of 0.4 units is under half a pixel at 100% and over it at 200%.
  const wobble = [at(0, 0), at(5, 0.4), at(10, 0)];
  assertEquals(simplifyStroke(wobble, 1).points.length, 2);
  assertEquals(simplifyStroke(wobble, 2).points.length, 3);
  // A zoom that is not a number reads as 100%.
  for (const zoom of [0, -1, Number.NaN, Infinity]) {
    assertEquals(simplifyStroke(wobble, zoom).points.length, 2, String(zoom));
  }
});

Deno.test("stroke points: 100,000 samples come down to the limit, and say so", () => {
  // A scribble that never runs straight: every sample is a corner at any small tolerance.
  const scribble = Array.from(
    { length: 100_000 },
    (_, step) => at(step * 0.5, step % 2 === 0 ? 0 : 40),
  );
  const { points, reduced } = simplifyStroke(scribble, 1);
  assert(points.length <= MAX_STROKE_POINTS, `${points.length} points`);
  assert(reduced);
  assertEquals(points[0], scribble[0]);
  assertEquals(points.at(-1), scribble.at(-1));
  // A small limit holds too, the ends kept.
  const few = simplifyStroke(scribble, 1, 10);
  assert(few.points.length <= 10);
  assertEquals(few.points.at(-1), scribble.at(-1));
  // A short stroke is not reduced.
  assertEquals(simplifyStroke([at(0, 0), at(5, 5)], 1).reduced, false);
});

Deno.test("stroke points: points that are not finite are left out, and repeats dropped", () => {
  const samples = [
    at(0, 0),
    at(Number.NaN, 1),
    at(1, Infinity),
    at(-Infinity, 2),
    at(0, 0),
    at(3, 4, Number.NaN),
  ];
  assertEquals(finiteSamples(samples), [at(0, 0), at(3, 4)]);
  for (const value of NUMERIC_EDGES) {
    const kept = finiteSamples([at(value, value)]);
    assertEquals(kept.length, Number.isFinite(value) ? 1 : 0, String(value));
  }
  assertEquals(simplifyStroke([at(Number.NaN, 0), at(0, Number.NaN)], 1).points, []);
});

Deno.test("stroke points: pressure is kept in 0 to 1, the default where none is reported", () => {
  assertEquals(strokePressure(0.7), 0.7);
  assertEquals(strokePressure(1.5), 1);
  for (const none of [0, -0.2, Number.NaN, -Infinity]) {
    assertEquals(strokePressure(none), DEFAULT_PRESSURE, String(none));
  }
  assertEquals(strokePressure(Infinity), DEFAULT_PRESSURE);
});

Deno.test("stroke points: Shift holds a line to 45 degree steps from the press", () => {
  // Drawn at 50 degrees, the line runs at 45.
  const angle = (50 * Math.PI) / 180;
  const end = straightEnd(at(0, 0), at(Math.cos(angle) * 100, Math.sin(angle) * 100));
  assertAlmostEquals(Math.atan2(end.y, end.x), Math.PI / 4, 1e-9);
  assertAlmostEquals(Math.hypot(end.x, end.y), 100 * Math.cos((5 * Math.PI) / 180), 1e-9);
  // Near level, it is level; straight down, it is straight down.
  const level = straightEnd(at(10, 10), at(110, 14));
  assertAlmostEquals(level.y, 10, 1e-9);
  const down = straightEnd(at(0, 0), at(1, -50));
  assertAlmostEquals(down.x, 0, 1e-9);
  assertAlmostEquals(down.y, -50, 1e-9);
  // No travel, or a point that is not finite, stays at the press.
  assertEquals(straightEnd(at(3, 3), at(3, 3)), at(3, 3));
  assertEquals(straightEnd(at(3, 3), at(Number.NaN, 3)), at(3, 3));
});

Deno.test("stroke points: placed in whole units around the line, read back as drawn", () => {
  const drawn = [at(10.25, 20, 0.3), at(30.5, 40.75, 0.9)];
  const placed = placedStroke(drawn, 4);
  if (placed === null) throw new Error("no stroke");
  // Grown by half the width, out to whole units.
  assertEquals(placed.box, { x: 8, y: 18, w: 25, h: 25 });
  assertEquals(placed.points, [2.25, 2, 0.3, 22.5, 22.75, 0.9]);
  const read = strokePointsOf(placed.points);
  assertEquals(read.map((point) => [point.x + 8, point.y + 18, point.pressure]), [
    [10.25, 20, 0.3],
    [30.5, 40.75, 0.9],
  ]);
  assertEquals(placedStroke([], 4), null);
  // One point is a dot, at least a unit across.
  const dot = placedStroke([at(5, 5)], 0);
  assertEquals(dot?.box.w, 1);
});

Deno.test("stroke points: a stored list with a broken tail or bad values reads what it can", () => {
  assertEquals(strokePointsOf([1, 2, 0.5, 3, 4]), [at(1, 2)]);
  assertEquals(strokePointsOf([1, Number.NaN, 0.5, 3, 4, 0.5]), [at(3, 4)]);
  assertEquals(strokePointsOf([1, 2, -1]), [at(1, 2)], "a bad pressure reads as the default");
  assertEquals(strokePointsOf([]), []);
});

Deno.test("stroke points: the box around points, at least a unit across", () => {
  assertEquals(strokeBounds([], 2), null);
  assertEquals(strokeBounds([at(1, 1), at(4, 9)], 1), { x: 0, y: 0, w: 5, h: 10 });
  assertEquals(strokeBounds([at(1, 1)], Number.NaN), { x: 1, y: 1, w: 1, h: 1 });
});

Deno.test("erase along: the precision eraser leaves the runs of points it never came near", () => {
  const line = Array.from({ length: 11 }, (_, step) => at(step * 10, 0));
  // A swipe down through x = 50 cuts the line in two.
  const pieces = eraseAlong(line, [{ x: 50, y: -50 }, { x: 50, y: 50 }], 5);
  assertEquals(pieces.map((piece) => piece.map((point) => point.x)), [
    [0, 10, 20, 30, 40],
    [60, 70, 80, 90, 100],
  ]);
  // A swipe that never comes near leaves it whole; one along it leaves nothing.
  assertEquals(eraseAlong(line, [{ x: 0, y: 100 }, { x: 100, y: 100 }], 5), [line]);
  assertEquals(eraseAlong(line, [{ x: -10, y: 0 }, { x: 110, y: 0 }], 5), []);
  // No path, or a path of broken points, erases nothing.
  assertEquals(eraseAlong(line, [], 5), [line]);
  assertEquals(eraseAlong(line, [{ x: Number.NaN, y: 0 }], 5), [line]);
  // A reach that is no number reaches only the path itself.
  assertEquals(eraseAlong(line, [{ x: 50, y: 0 }], Number.NaN).length, 2);
});

Deno.test("hostile: the precision eraser cuts a drawing into at most 100 pieces", () => {
  const line = Array.from({ length: 1_000 }, (_, step) => at(step, 0));
  // A comb touching every other point, up and over between them, would cut 500 pieces.
  const comb = Array.from({ length: 500 }, (_, step) => [
    { x: step * 2 + 1, y: 0 },
    { x: step * 2 + 1, y: 10 },
    { x: step * 2 + 3, y: 10 },
  ]).flat();
  const pieces = eraseAlong(line, comb, 0.4);
  assertEquals(pieces.length, MAX_ERASED_PIECES);
  assertEquals(pieces[0]?.[0], line[0], "the first pieces along the line are kept");
});
