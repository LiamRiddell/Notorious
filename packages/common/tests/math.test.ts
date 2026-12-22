/**
 * @module
 * The number helpers: ordinary values, the edges of a range, and every hostile number there is.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { clamp, roundToHundredths } from "../module.ts";

Deno.test("clamp: a value inside the range is read as it is", () => {
  assertEquals(clamp(3, 2, 5), 3);
  assertEquals(clamp(2, 2, 5), 2);
  assertEquals(clamp(5, 2, 5), 5);
  assertEquals(clamp(0.25, 0, 1), 0.25);
});

Deno.test("clamp: a value past an end is read at that end", () => {
  assertEquals(clamp(9, 2, 5), 5);
  assertEquals(clamp(-9, 2, 5), 2);
  assertEquals(clamp(1e300, -1e9, 1e9), 1e9);
  assertEquals(clamp(-Number.MAX_VALUE, 1, 2), 1);
});

Deno.test("clamp: NaN reads as the low end, and the infinities as the end they point to", () => {
  assertEquals(clamp(Number.NaN, 2, 5), 2);
  assertEquals(clamp(Number.POSITIVE_INFINITY, 2, 5), 5);
  assertEquals(clamp(Number.NEGATIVE_INFINITY, 2, 5), 2);
});

Deno.test("clamp: negative zero is kept when the range holds it", () => {
  assert(Object.is(clamp(-0, -1, 1), -0));
  assert(Object.is(clamp(-0, -0, 1), -0));
});

Deno.test("clamp: when the low end is above the high end, the low end wins", () => {
  assertEquals(clamp(3, 5, 2), 5);
  assertEquals(clamp(Number.NaN, 5, 2), 5);
});

Deno.test("clamp: every edge number lands inside a finite range", () => {
  for (const edge of NUMERIC_EDGES) {
    const held = clamp(edge, -10, 10);
    assert(held >= -10 && held <= 10, String(edge));
  }
});

Deno.test("clamp: an endless range lets every number but NaN through", () => {
  for (const edge of NUMERIC_EDGES.filter((value) => !Number.isNaN(value))) {
    assert(Object.is(clamp(edge, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY), edge));
  }
});

Deno.test("roundToHundredths: two decimal places, halves towards positive infinity", () => {
  assertEquals(roundToHundredths(1.234), 1.23);
  assertEquals(roundToHundredths(0.125), 0.13);
  assertEquals(roundToHundredths(-0.125), -0.12);
  assertEquals(roundToHundredths(12), 12);
  assertEquals(roundToHundredths(0.1 + 0.2), 0.3);
  // 1.005 is stored a hair under, so it rounds down.
  assertEquals(roundToHundredths(1.005), 1);
});

Deno.test("roundToHundredths: negative zero, NaN, the infinities and the largest numbers", () => {
  assert(Object.is(roundToHundredths(-0), -0));
  assert(Object.is(roundToHundredths(-0.001), -0));
  assert(Number.isNaN(roundToHundredths(Number.NaN)));
  assertEquals(roundToHundredths(Number.POSITIVE_INFINITY), Number.POSITIVE_INFINITY);
  assertEquals(roundToHundredths(Number.NEGATIVE_INFINITY), Number.NEGATIVE_INFINITY);
  assertEquals(roundToHundredths(Number.MAX_VALUE), Number.MAX_VALUE);
  assertEquals(roundToHundredths(-Number.MAX_VALUE), -Number.MAX_VALUE);
  for (const edge of NUMERIC_EDGES.filter(Number.isFinite)) {
    const rounded = roundToHundredths(edge);
    assert(
      Number.isFinite(rounded) && Math.abs(rounded - edge) <= 0.005 + Math.abs(edge) * 1e-15,
      String(edge),
    );
  }
});
