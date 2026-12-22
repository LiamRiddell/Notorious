/// <reference lib="dom" />
/**
 * @module
 * The checks play functions make. They throw a `StoryCheckError`, an `InvalidOperationError`
 * from `@notorious/validation/errors`, that says what was expected
 * and what happened, which fails the story in Storybook's Interactions panel and in
 * `deno task storybook:test`. They are our own rather than `storybook/test`'s `expect` so the
 * harness imports nothing outside the Deno workspace (ADR-0020).
 */
import { ignoreExpected, InvalidOperationError } from "@notorious/validation/errors";

/**
 * A story's check failed.
 */
export class StoryCheckError extends InvalidOperationError {
  /**
   * Makes the error with the message saying what was expected.
   */
  constructor(message: string) {
    super({ message, part: "page" });
    this.name = "StoryCheckError";
  }
}

/**
 * A page element as short text: its tag, id and the attributes that name it on the board.
 */
function describeElement(element: Element): string {
  const named = ["id", "role", "aria-label", "data-slot", "data-control", "data-layer-row"]
    .flatMap((name) => {
      const value = element.getAttribute(name);
      return value === null ? [] : [`${name}="${value.slice(0, 40)}"`];
    });
  return `<${element.localName}${named.length === 0 ? "" : " "}${named.join(" ")}>`;
}

/**
 * A value as short text for a message, whatever it is.
 */
export function describeValue(value: unknown): string {
  if (typeof value === "number") {
    return Number.isNaN(value) ? "NaN" : String(value);
  }
  if (typeof value === "string") return JSON.stringify(value.slice(0, 120));
  // A page element is named by its tag and a few attributes: JSON would walk the framework's fiber
  // tree hanging off it, which holds the whole page and can take minutes (#2636).
  if (typeof Element !== "undefined" && value instanceof Element) return describeElement(value);
  try {
    const text = JSON.stringify(value);
    return text === undefined ? String(value) : text.slice(0, 200);
  } catch (error) {
    // A value JSON cannot hold (a cycle, a big integer) throws a TypeError and is named by kind.
    ignoreExpected(error, TypeError);
    return `a ${typeof value}`;
  }
}

/**
 * Checks that a condition holds.
 */
export function expectTrue(
  condition: boolean,
  what: string,
): asserts condition {
  if (condition !== true) throw new StoryCheckError(`expected ${what}`);
}

/**
 * Checks that a rectangle, in canvas pixels, lies whole inside a canvas of `size`, so a picture
 * taken then shows all of it: an empty board or a block cut off by an edge is a failed story, not
 * a picture to be retaken.
 */
export function expectRectInside(
  rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
  size: { readonly width: number; readonly height: number },
  what: string,
): void {
  const inside = Number.isFinite(rect.x) && Number.isFinite(rect.y) && Number.isFinite(rect.w) &&
    Number.isFinite(rect.h) && rect.x >= 0 && rect.y >= 0 && rect.x + rect.w <= size.width &&
    rect.y + rect.h <= size.height;
  expectTrue(
    inside,
    `${what} whole inside the ${size.width} by ${size.height} canvas, got ` +
      `${describeValue(rect)}`,
  );
}

/**
 * Checks that a number is within `tolerance` of the one expected; a number that is not
 * finite never is.
 */
export function expectNear(
  actual: number,
  expected: number,
  tolerance: number,
  what: string,
): void {
  const near = Number.isFinite(actual) && Number.isFinite(expected) &&
    Math.abs(actual - expected) <= Math.abs(tolerance);
  if (!near) {
    throw new StoryCheckError(
      `expected ${what} to be ${describeValue(expected)} (within ${tolerance}), ` +
        `but it was ${describeValue(actual)}`,
    );
  }
}

/**
 * Checks that two lists hold the same items in the same order.
 */
export function expectSameList(
  actual: readonly unknown[],
  expected: readonly unknown[],
  what: string,
): void {
  const same = actual.length === expected.length &&
    actual.every((item, index) => Object.is(item, expected[index]));
  if (!same) {
    // Both lists are cut short in the message, so the first place they differ is named apart.
    const at = actual.findIndex((item, index) => !Object.is(item, expected[index]));
    const index = at === -1 ? Math.min(actual.length, expected.length) : at;
    throw new StoryCheckError(
      `expected ${what} to be ${describeValue(expected)}, but it was ${describeValue(actual)}` +
        ` (first difference at ${index}: ${describeValue(expected[index])} expected, ` +
        `${describeValue(actual[index])} found)`,
    );
  }
}

/**
 * The value, or a failed check when it is undefined.
 */
export function expectDefined<Value>(
  value: Value | undefined,
  what: string,
): Value {
  if (value === undefined) {
    throw new StoryCheckError(`expected ${what}, but there was none`);
  }
  return value;
}

/**
 * Checks that a value is the one expected (`Object.is`), naming what it is when not.
 */
export function expectEqual(
  actual: unknown,
  expected: unknown,
  what = "the value",
): void {
  if (!Object.is(actual, expected)) {
    throw new StoryCheckError(
      `expected ${what} to be ${describeValue(expected)}, but it was ${describeValue(actual)}`,
    );
  }
}
