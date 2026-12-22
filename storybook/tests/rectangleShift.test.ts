/**
 * @module
 * The layout shift plays' arithmetic (../harness/rectangleShift.ts, #3450): two readings of a
 * box differ by the largest gap of its four edges, a size that differs by one pixel is over the
 * tolerance, and a rectangle that is not a finite rectangle is an infinite shift.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { SHIFT_TOLERANCE, shiftBetween } from "../harness/rectangleShift.ts";

const BOX = { left: 10, top: 20, width: 280, height: 160 };

Deno.test("rectangle shift: the same rectangle is no shift", () => {
  assertEquals(shiftBetween(BOX, { ...BOX }), 0);
});

Deno.test("rectangle shift: a one pixel difference in any edge is over the tolerance", () => {
  for (const name of ["left", "top", "width", "height"] as const) {
    for (const gap of [1, -1]) {
      const shift = shiftBetween(BOX, { ...BOX, [name]: BOX[name] + gap });
      assertEquals(shift, 1, `${name} by ${gap}`);
      assert(shift > SHIFT_TOLERANCE);
    }
  }
});

Deno.test("rectangle shift: the shift is the largest gap and float noise is within the tolerance", () => {
  assertEquals(shiftBetween(BOX, { ...BOX, left: 12, height: 157 }), 3);
  assert(shiftBetween(BOX, { ...BOX, width: BOX.width + 0.0000001 }) <= SHIFT_TOLERANCE);
  assert(shiftBetween(BOX, { ...BOX, width: BOX.width + 0.5 }) > SHIFT_TOLERANCE);
});

Deno.test("rectangle shift: a rectangle that is not finite is an infinite shift", () => {
  for (const value of NUMERIC_EDGES.filter((edge) => !Number.isFinite(edge))) {
    assertEquals(shiftBetween(BOX, { ...BOX, top: value }), Number.POSITIVE_INFINITY);
    assertEquals(shiftBetween({ ...BOX, width: value }, BOX), Number.POSITIVE_INFINITY);
  }
});
