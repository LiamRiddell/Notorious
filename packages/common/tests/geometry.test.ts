/**
 * @module
 * The geometry helpers: ordinary rectangles and segments, their edges, and every hostile number,
 * as hit testing, routing and pen strokes meet them.
 */
import { assert, assertAlmostEquals, assertEquals, assertFalse } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { centerOf, containsPoint, sameRect, segmentDistance } from "../module.ts";

const BOX = { x: 0, y: 0, w: 10, h: 10 };

Deno.test("sameRect: equal numbers at all four places are the same rectangle", () => {
  assert(sameRect(BOX, { x: 0, y: 0, w: 10, h: 10 }));
  assert(sameRect(BOX, BOX));
  for (const other of [{ ...BOX, x: 1 }, { ...BOX, y: 1 }, { ...BOX, w: 9 }, { ...BOX, h: 11 }]) {
    assertFalse(sameRect(BOX, other), JSON.stringify(other));
  }
});

Deno.test("sameRect: two nulls are the same, and null never matches a rectangle", () => {
  assert(sameRect(null, null));
  assertFalse(sameRect(BOX, null));
  assertFalse(sameRect(null, BOX));
});

Deno.test("sameRect: NaN matches only the same object, and negative zero equals zero", () => {
  const lost = { x: Number.NaN, y: 0, w: 1, h: 1 };
  assert(sameRect(lost, lost));
  assertFalse(sameRect(lost, { ...lost }));
  assert(sameRect({ ...BOX, x: -0 }, BOX));
  const far = { x: Number.MAX_VALUE, y: -Infinity, w: Infinity, h: 0 };
  assert(sameRect(far, { ...far }));
});

Deno.test("containsPoint: inside and on every edge counts; just outside does not", () => {
  for (const point of [{ x: 5, y: 5 }, { x: 0, y: 0 }, { x: 10, y: 10 }, { x: 10, y: 0 }]) {
    assert(containsPoint(BOX, point), JSON.stringify(point));
  }
  for (const point of [{ x: 10.1, y: 0 }, { x: -0.1, y: 5 }, { x: 5, y: 10.000001 }]) {
    assertFalse(containsPoint(BOX, point), JSON.stringify(point));
  }
  assert(containsPoint(BOX, { x: -0, y: -0 }));
});

Deno.test("containsPoint: NaN, a negative size and an empty rectangle", () => {
  for (const edge of NUMERIC_EDGES.filter(Number.isNaN)) {
    assertFalse(containsPoint(BOX, { x: edge, y: 5 }));
    assertFalse(containsPoint({ ...BOX, w: edge }, { x: 5, y: 5 }));
  }
  assertFalse(containsPoint({ x: 0, y: 0, w: -5, h: 5 }, { x: -1, y: 1 }));
  assert(containsPoint({ x: 3, y: 3, w: 0, h: 0 }, { x: 3, y: 3 }), "a point holds itself");
  assert(containsPoint({ x: 0, y: 0, w: Infinity, h: Infinity }, { x: 1e300, y: 1e300 }));
  assertFalse(containsPoint(BOX, { x: Infinity, y: 5 }));
});

Deno.test("centerOf: halfway along and halfway down, a new point every time", () => {
  assertEquals(centerOf(BOX), { x: 5, y: 5 });
  assertEquals(centerOf({ x: -10, y: 4, w: 4, h: -2 }), { x: -8, y: 3 });
  assert(centerOf(BOX) !== centerOf(BOX));
  assert(Number.isNaN(centerOf({ ...BOX, w: Number.NaN }).x));
  assertEquals(centerOf({ x: Number.MAX_VALUE, y: 0, w: 0, h: 0 }).x, Number.MAX_VALUE);
});

Deno.test("segmentDistance: to the segment's middle, past either end, and on it", () => {
  assertEquals(segmentDistance(5, 3, 0, 0, 10, 0), 3);
  assertEquals(segmentDistance(-3, 4, 0, 0, 10, 0), 5, "past the start, to the start");
  assertEquals(segmentDistance(13, 4, 0, 0, 10, 0), 5, "past the end, to the end");
  assertEquals(segmentDistance(5, 0, 0, 0, 10, 0), 0);
  assertAlmostEquals(segmentDistance(0, 10, 0, 0, 10, 10), Math.SQRT2 * 5);
});

Deno.test("segmentDistance: a segment whose ends meet is a point", () => {
  assertEquals(segmentDistance(0, 3, 0, 0, 0, 0), 3);
  assertEquals(segmentDistance(0, 0, 0, 0, 0, 0), 0);
  assertEquals(segmentDistance(-0, -0, 0, 0, -0, 0), 0);
});

Deno.test("segmentDistance: a hostile coordinate never gives a finite wrong distance", () => {
  for (const edge of NUMERIC_EDGES.filter((value) => !Number.isFinite(value))) {
    for (
      const distance of [
        segmentDistance(edge, 0, 0, 0, 10, 0),
        segmentDistance(5, 5, edge, 0, 10, 0),
        segmentDistance(5, 5, 0, 0, 10, edge),
      ]
    ) {
      assert(!Number.isFinite(distance), `${edge}: ${distance}`);
    }
  }
  assertEquals(segmentDistance(1e300, 0, 0, 0, 1, 0), 1e300 - 1);
});
