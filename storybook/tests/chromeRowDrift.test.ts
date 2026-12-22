/**
 * @module
 * The chrome rows of the visual pass (V24 and V25, #3453) fail on a value that drifts: a pin or
 * chip of another size, a border of another width or color, a corner of another radius and an
 * inset of another distance each throw, and the right values pass.
 */
import { assertThrows } from "@std/assert";
import { StoryCheckError } from "../harness/assertions.ts";
import {
  expectBorderIs,
  expectCornerIs,
  expectInsetIs,
  expectSquareOf,
} from "../harness/chromeRowChecks.ts";

Deno.test("chrome rows: a square holds its side and fails on another size or a hostile number", () => {
  expectSquareOf({ width: 28, height: 28 }, 28, "the pin");
  expectSquareOf({ width: 28.4, height: 27.6 }, 28, "within a pixel");
  for (
    const box of [
      { width: 36, height: 28 },
      { width: 28, height: 20 },
      { width: Number.NaN, height: 28 },
      { width: 28, height: Number.POSITIVE_INFINITY },
      { width: -28, height: -28 },
    ]
  ) {
    assertThrows(() => expectSquareOf(box, 28, "the pin"), StoryCheckError);
  }
});

Deno.test("chrome rows: a border holds its width and color and fails on a drift in either", () => {
  const held = { width: "1px", color: 0xe5e5e5 };
  expectBorderIs(held, held, "the pin");
  assertThrows(() => expectBorderIs({ ...held, width: "2px" }, held, "the pin"), StoryCheckError);
  assertThrows(() => expectBorderIs({ ...held, width: "" }, held, "the pin"), StoryCheckError);
  assertThrows(
    () => expectBorderIs({ ...held, color: 0x2563eb }, held, "the pin"),
    StoryCheckError,
  );
});

Deno.test("chrome rows: a round corner is the token's radius and a tail corner is square", () => {
  expectCornerIs(9999, 9999, "round");
  expectCornerIs(0, 0, "square");
  for (const drifted of [14, 8, 0, Number.NaN, -1]) {
    assertThrows(() => expectCornerIs(drifted, 9999, "the corner"), StoryCheckError);
  }
  assertThrows(() => expectCornerIs(4, 0, "the tail"), StoryCheckError);
});

Deno.test("chrome rows: a chip's inset holds its distance and fails on another", () => {
  expectInsetIs(18, 18, "the inset");
  expectInsetIs(18.6, 18, "within a pixel");
  for (const drifted of [0, 12, 24, Number.NaN, Number.NEGATIVE_INFINITY]) {
    assertThrows(() => expectInsetIs(drifted, 18, "the inset"), StoryCheckError);
  }
});
