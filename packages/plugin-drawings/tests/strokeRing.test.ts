/**
 * @module
 * The edge the lines round a stroke follow (#1825): its line grown by a radius as one closed
 * polygon with round caps. Every point of it lies the radius from the line along a straight one,
 * a dot is a circle, a bend is round outside and cut inside, and a line with no point that is a
 * number, or a radius that is no size, has none.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { assertFasterThan, NUMERIC_EDGES } from "#test-kit";
import { segmentDistance } from "@notorious/common";
import type { StrokePoint } from "@notorious/model/blocks";
import { grownLine } from "../src/strokeRing.ts";

/**
 * Points of a line, each at the middling pressure.
 */
function line(...coordinates: readonly (readonly [number, number])[]): StrokePoint[] {
  return coordinates.map(([x, y]) => ({ x, y, pressure: 0.5 }));
}

/**
 * How far point `at` of the polygon is from the line, the least over its segments.
 */
function distanceFromLine(points: readonly StrokePoint[], x: number, y: number): number {
  if (points.length === 1) return Math.hypot(x - (points[0]?.x ?? 0), y - (points[0]?.y ?? 0));
  let least = Number.POSITIVE_INFINITY;
  for (let index = 1; index < points.length; index++) {
    const from = points[index - 1];
    const to = points[index];
    if (from === undefined || to === undefined) continue;
    least = Math.min(least, segmentDistance(x, y, from.x, from.y, to.x, to.y));
  }
  return least;
}

Deno.test("grown line: every point round a straight line is the radius from it", () => {
  const straight = line([0, 0], [100, 20]);
  const grown = grownLine(straight, 8);
  assert(grown.length >= 12 && grown.length % 2 === 0);
  for (let at = 0; at < grown.length; at += 2) {
    assertAlmostEquals(distanceFromLine(straight, grown[at] ?? 0, grown[at + 1] ?? 0), 8, 1e-6);
  }
});

Deno.test("grown line: the caps are round, so the line is wider at its ends than its width", () => {
  const grown = grownLine(line([0, 0], [100, 0]), 8);
  const xs = grown.filter((_, at) => at % 2 === 0);
  assertAlmostEquals(Math.min(...xs), -8, 1e-6);
  assertAlmostEquals(Math.max(...xs), 108, 1e-6);
});

Deno.test("grown line: a dot is a circle the radius round it", () => {
  const grown = grownLine(line([30, 40]), 6);
  assert(grown.length >= 12);
  for (let at = 0; at < grown.length; at += 2) {
    assertAlmostEquals(Math.hypot((grown[at] ?? 0) - 30, (grown[at + 1] ?? 0) - 40), 6, 1e-6);
  }
});

Deno.test("grown line: a gentle curve keeps at least the radius from its line everywhere", () => {
  const wave = line(...Array.from({ length: 40 }, (_, step): [number, number] => [
    step * 6,
    Math.sin(step / 5) * 30,
  ]));
  const grown = grownLine(wave, 8);
  for (let at = 0; at < grown.length; at += 2) {
    const far = distanceFromLine(wave, grown[at] ?? 0, grown[at + 1] ?? 0);
    assert(far >= 8 - 1e-6 && far <= 8 + 0.1, `a point ${far} from the line`);
  }
});

Deno.test("grown line: a sharp bend is round outside and never a spike inside", () => {
  const sharp = line([0, 0], [100, 5], [0, 10]);
  const grown = grownLine(sharp, 8);
  for (let at = 0; at < grown.length; at += 2) {
    const x = grown[at] ?? Number.NaN;
    const y = grown[at + 1] ?? Number.NaN;
    assert(Number.isFinite(x) && Number.isFinite(y));
    // Nothing is thrown out past the radius times the cut limit from the line.
    assert(distanceFromLine(sharp, x, y) <= 8 * 3 + 1e-6);
  }
});

Deno.test("grown line: points on top of each other are one, and a line of one place is a dot", () => {
  const same = grownLine(line([5, 5], [5, 5], [5, 5]), 4);
  const dot = grownLine(line([5, 5]), 4);
  assertEquals(same, dot);
});

Deno.test("grown line: no points, or a radius that is no size, has none", () => {
  assertEquals(grownLine([], 8), []);
  for (const radius of [0, -3, Number.NaN, Infinity, -Infinity]) {
    assertEquals(grownLine(line([0, 0], [10, 0]), radius), [], `radius ${radius}`);
  }
});

Deno.test("hostile: points that are not numbers are left out and never reach the polygon", () => {
  for (const bad of NUMERIC_EDGES.filter((edge) => !Number.isFinite(edge))) {
    const grown = grownLine(line([0, 0], [bad, 5], [50, bad], [100, 0]), 8);
    assert(grown.length >= 12);
    assert(grown.every(Number.isFinite), `a polygon with a point at ${bad}`);
  }
});

Deno.test("hostile: a line of 10,000 points is made in one pass and stays finite", () => {
  const long = line(...Array.from({ length: 10_000 }, (_, step): [number, number] => [
    step,
    Math.sin(step / 50) * 40,
  ]));
  const started = performance.now();
  const grown = grownLine(long, 8);
  assertFasterThan(performance.now() - started, 200, "the time limit");
  assert(grown.length > 20_000 && grown.every(Number.isFinite));
});
