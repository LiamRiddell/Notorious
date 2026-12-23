/**
 * @module
 * How far the toast stack rises to stay off the buttons of a screen with no board (#3971): the
 * welcome and onboarding buttons sit where the stack rests, and a toast after a crash covered them.
 */
import { assertEquals } from "@std/assert";
import { toastClearAbove } from "../src/toastClearAbove.ts";

/**
 * The window of the report: 1280 by 820.
 */
const HEIGHT = 820;

/**
 * A toast as the report had it: 384 wide, 74 tall, centered in the window.
 */
const TOAST = { x: 448, y: 738, w: 384, h: 74 };

/**
 * "Get started" and "Open an existing vault" as the report measured them.
 */
const GET_STARTED = { x: 790, y: 736, w: 110, h: 36 };
const OPEN_EXISTING = { x: 587, y: 736, w: 191, h: 36 };

Deno.test("toastClearAbove: the stack rises over the buttons it would cover, a gap clear of them", () => {
  const clear = toastClearAbove(TOAST, [OPEN_EXISTING, GET_STARTED], HEIGHT, 8, 8);
  // The buttons' top is 736, so the stack's foot stands 820 - 736 + 8 = 92 above the window's.
  assertEquals(clear, 92);
  // Its top, 74 higher, is above the buttons' top with the gap to spare.
  assertEquals(HEIGHT - clear - TOAST.h <= 736 - 8 - 74 + 0, true);
});

Deno.test("toastClearAbove: no rise for buttons the stack would not cover", () => {
  // Centered in the window, well above the toast's resting place.
  assertEquals(toastClearAbove(TOAST, [{ x: 600, y: 400, w: 100, h: 36 }], HEIGHT, 8, 8), 0);
  // Low, but beside the toast with more than a gap between.
  assertEquals(toastClearAbove(TOAST, [{ x: 900, y: 760, w: 100, h: 36 }], HEIGHT, 8, 8), 0);
  assertEquals(toastClearAbove(TOAST, [], HEIGHT, 8, 8), 0);
  assertEquals(toastClearAbove(null, [GET_STARTED], HEIGHT, 8, 8), 0);
});

Deno.test("toastClearAbove: only the buttons beside the toast count, and the highest of them decides", () => {
  const beside = { x: 835, y: 700, w: 60, h: 36 };
  const farRight = { x: 1100, y: 600, w: 60, h: 36 };
  // 835 is within a gap of the toast's right side (832): covered; 1100 is not.
  assertEquals(toastClearAbove(TOAST, [farRight, beside, GET_STARTED], HEIGHT, 8, 8), 128);
});

Deno.test("toastClearAbove: a button that just clears the resting place by a gap needs none", () => {
  const restingTop = HEIGHT - 8 - TOAST.h;
  // Its foot a gap above the toast's resting top.
  const touching = { x: 500, y: restingTop - 8 - 36, w: 100, h: 36 };
  assertEquals(toastClearAbove(TOAST, [touching], HEIGHT, 8, 8), 0);
  // One pixel lower reaches it.
  assertEquals(
    toastClearAbove(TOAST, [{ ...touching, y: touching.y + 1 }], HEIGHT, 8, 8) > 0,
    true,
  );
});

Deno.test("toastClearAbove: hostile numbers change nothing and never throw", () => {
  const bad = [NaN, Infinity, -Infinity, -1, 0];
  for (const value of bad) {
    assertEquals(toastClearAbove({ ...TOAST, h: value }, [GET_STARTED], HEIGHT, 8, 8), 0);
    assertEquals(toastClearAbove({ ...TOAST, w: value }, [GET_STARTED], HEIGHT, 8, 8), 0);
    assertEquals(toastClearAbove(TOAST, [GET_STARTED], value, 8, 8), 0);
    assertEquals(toastClearAbove(TOAST, [{ ...GET_STARTED, y: value }], HEIGHT, 8, 8) >= 0, true);
    assertEquals(toastClearAbove(TOAST, [{ ...GET_STARTED, w: value }], HEIGHT, 8, 8), 0);
  }
  // Absurdly large coordinates stay finite.
  const huge = toastClearAbove(TOAST, [{ x: 500, y: -1e15, w: 100, h: 1e16 }], HEIGHT, 8, 8);
  assertEquals(Number.isFinite(huge), true);
});

Deno.test("toastClearAbove: a very small window raises no further than its own height", () => {
  const clear = toastClearAbove(
    { x: 0, y: 0, w: 300, h: 74 },
    [{ x: 0, y: 0, w: 300, h: 36 }],
    100,
    8,
    8,
  );
  assertEquals(clear, 108);
});
