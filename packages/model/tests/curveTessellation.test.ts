/**
 * Curves cut by screen error (#1825, outlineParts.ts): an ellipse and a rounded corner are cut into
 * as many segments as keep every point of the curve within `CURVE_ERROR` of the polygon (half a
 * screen pixel at 400%), never fewer than the fixed counts of before and never more than
 * `MOST_CIRCLE_SEGMENTS`. Hostile: sizes that are no number, zero, infinite or enormous.
 */
import { assert, assertEquals } from "@std/assert";
import {
  circleSegments,
  CURVE_ERROR,
  ellipse,
  MOST_CIRCLE_SEGMENTS,
  roundedRect,
} from "../src/blocks/outlineParts.ts";

/**
 * How far the middle of each segment of a circle-shaped polygon stands inside the circle of
 * `radius` about (`radius`, `radius`): the worst gap between the polygon and the curve.
 */
function worstGap(points: readonly { readonly x: number; readonly y: number }[], radius: number) {
  let worst = 0;
  for (let index = 0; index < points.length; index++) {
    const from = points[index];
    const to = points[(index + 1) % points.length];
    if (from === undefined || to === undefined) continue;
    const middle = { x: (from.x + to.x) / 2 - radius, y: (from.y + to.y) / 2 - radius };
    worst = Math.max(worst, radius - Math.hypot(middle.x, middle.y));
  }
  return worst;
}

Deno.test("curve tessellation: a large oval shows no facet at 400%", () => {
  for (const size of [100, 400, 1_000, 3_000]) {
    const polygon = ellipse(size, size).polygon;
    const gap = worstGap(polygon, size / 2);
    assert(gap <= CURVE_ERROR + 1e-9, `${size}: ${gap} against ${CURVE_ERROR}`);
  }
});

Deno.test("curve tessellation: a small oval keeps the 64 segments it had, a large one gets more", () => {
  assertEquals(ellipse(100, 100).polygon.length, 64);
  assert(ellipse(1_000, 1_000).polygon.length > 140);
  assertEquals(ellipse(1e9, 1e9).polygon.length, MOST_CIRCLE_SEGMENTS);
});

Deno.test("curve tessellation: a rounded corner keeps its error under the bound too", () => {
  const polygon = roundedRect({ x: 0, y: 0, w: 4_000, h: 4_000 }, 1_500);
  assert(polygon.length > 4 * 9, "a large corner is cut finer than eight segments a quarter");
  // The first quarter arc runs round the top right corner, about the center (2,500, 1,500).
  const quarter = polygon.slice(0, polygon.length / 4);
  let worst = 0;
  for (let index = 0; index + 1 < quarter.length; index++) {
    const from = quarter[index];
    const to = quarter[index + 1];
    if (from === undefined || to === undefined) continue;
    const middle = { x: (from.x + to.x) / 2 - 2_500, y: (from.y + to.y) / 2 - 1_500 };
    worst = Math.max(worst, 1_500 - Math.hypot(middle.x, middle.y));
  }
  assert(worst <= CURVE_ERROR + 1e-9, `${worst}`);
  assertEquals(roundedRect({ x: 0, y: 0, w: 100, h: 100 }, 12).length, 36);
});

Deno.test("curve tessellation: hostile: a radius that is no number, zero or negative gets the least", () => {
  for (const radius of [Number.NaN, Number.POSITIVE_INFINITY, 0, -50, CURVE_ERROR]) {
    assertEquals(circleSegments(radius, 64), 64, String(radius));
  }
  assertEquals(circleSegments(1e300, 64), MOST_CIRCLE_SEGMENTS);
  for (const size of [0, Number.NaN, -10]) {
    const polygon = ellipse(size, size).polygon;
    assertEquals(polygon.length, 64, String(size));
  }
});
