/**
 * @module
 * The pure checks the chrome rows of the visual pass read with (V24 and V25, #3453): a square of
 * a given side, a border width and color, a round corner and an inset from the edge. They take
 * the numbers and text the page's computed style gives, so `storybook/tests/chromeRowDrift.test.ts`
 * proves each throws on a wrong value without a browser.
 */
import { expectEqual, expectNear } from "./assertions.ts";
import { expectColor, expectRadiusIs } from "./visualRowPlays.ts";

/**
 * Checks a box is `side` wide and high, within a pixel.
 */
export function expectSquareOf(
  box: { readonly width: number; readonly height: number },
  side: number,
  what: string,
): void {
  expectNear(box.width, side, 1, `${what} width`);
  expectNear(box.height, side, 1, `${what} height`);
}

/**
 * Checks a computed border is `width` wide (as the browser writes it) and of the color `expected`.
 */
export function expectBorderIs(
  actual: { readonly width: string; readonly color: number },
  expected: { readonly width: string; readonly color: number },
  what: string,
): void {
  expectEqual(actual.width, expected.width, `${what} border width`);
  expectColor(actual.color, expected.color, `${what} border color`);
}

/**
 * Checks a corner is exactly the radius the token gives (within the pixel `expectRadiusIs` allows).
 */
export function expectCornerIs(actualPixels: number, expectedPixels: number, what: string): void {
  expectRadiusIs(actualPixels, expectedPixels, what);
}

/**
 * Checks a chip's middle is `inset` pixels in from an edge, within a pixel.
 */
export function expectInsetIs(actualPixels: number, inset: number, what: string): void {
  expectNear(actualPixels, inset, 1, what);
}
