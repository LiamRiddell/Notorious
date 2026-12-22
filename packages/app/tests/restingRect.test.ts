/**
 * @module
 * Tests for `restingRect` (../src/canvasInsets.ts, #2636): a chrome part measured while it slides
 * registers the rectangle it rests at, so Fit and the zoom to read keep clear of a panel that has
 * only just opened.
 */
import { assertEquals } from "@std/assert";
import { restingRect } from "../src/canvasInsets.ts";

Deno.test("resting rect: the slide's translation is taken off", () => {
  // A 376 wide panel opened at the end of a 1280 canvas, 360 pixels into its slide.
  const sliding = { x: 904 + 360, y: 72, w: 376, h: 500 };
  assertEquals(restingRect(sliding, 360, 0), { x: 904, y: 72, w: 376, h: 500 });
  assertEquals(restingRect({ x: 10, y: 20, w: 5, h: 6 }, -40, 8), { x: 50, y: 12, w: 5, h: 6 });
});

Deno.test("resting rect: no motion leaves the rectangle as measured", () => {
  const rect = { x: 3, y: 4, w: 5, h: 6 };
  assertEquals(restingRect(rect, 0, 0), rect);
});

Deno.test("resting rect: a shift that is not a number is no shift", () => {
  const rect = { x: 3, y: 4, w: 5, h: 6 };
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assertEquals(restingRect(rect, bad, bad), rect);
  }
});
