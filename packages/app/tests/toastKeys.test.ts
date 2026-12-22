/**
 * @module
 * What the keyboard and the pointer leave behind on the toast stack: only a plain Escape asks to
 * dismiss a toast, and a stack with nothing in it holds nothing, however the pointer was left.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { dismissesToast, pointerIsOver, stackStaysHeld } from "../src/toastKeys.ts";
import { holdStack } from "../src/toastHold.ts";

const ESCAPE = { key: "Escape" };

Deno.test("Escape alone dismisses a toast", () => {
  assert(dismissesToast(ESCAPE));
});

Deno.test("any other key, a composing Escape and Escape with a modifier do not", () => {
  assertFalse(dismissesToast({ ...ESCAPE, key: "Enter" }));
  assertFalse(dismissesToast({ ...ESCAPE, key: "escape" }));
  assertFalse(dismissesToast({ ...ESCAPE, key: "Esc" }));
  assertFalse(dismissesToast({ ...ESCAPE, key: "" }));
  assertFalse(dismissesToast({ ...ESCAPE, isComposing: true }));
  for (const modifier of ["ctrlKey", "altKey", "metaKey", "shiftKey"]) {
    assertFalse(dismissesToast({ ...ESCAPE, [modifier]: true }), modifier);
  }
  assertFalse(dismissesToast({ key: "__proto__" }));
  assert(dismissesToast({ key: "Escape", isComposing: false }));
});

Deno.test("the stack stays held only with a toast in it and the pointer over it or the keyboard in it", () => {
  assert(stackStaysHeld(1, true, false));
  assert(stackStaysHeld(3, false, true));
  assertFalse(stackStaysHeld(2, false, false));
  // The last toast went under the pointer: nothing is left to hold, and no pointer-leave will come.
  assertFalse(stackStaysHeld(0, true, false));
  assertFalse(stackStaysHeld(0, true, true));
  assertFalse(stackStaysHeld(-1, true, true));
});

Deno.test("letting go of an emptied stack is safe to repeat and to run with nothing held", () => {
  holdStack(false);
  holdStack(false);
  holdStack(true);
  holdStack(false);
  assertEquals(1, 1);
});

Deno.test("a pointer at rest where the stack was is over a new toast's box, and a missing one is over nothing", () => {
  const box = { left: 100, right: 400, top: 500, bottom: 560 };
  assert(pointerIsOver(box, { x: 250, y: 530 }));
  assert(pointerIsOver(box, { x: 100, y: 500 }));
  assert(pointerIsOver(box, { x: 400, y: 560 }));
  assertFalse(pointerIsOver(box, { x: 99, y: 530 }));
  assertFalse(pointerIsOver(box, { x: 250, y: 561 }));
  assertFalse(pointerIsOver(box, null));
  assertFalse(pointerIsOver(box, { x: Number.NaN, y: 530 }));
  assertFalse(pointerIsOver(box, { x: Number.POSITIVE_INFINITY, y: 530 }));
  // The new toast under the resting pointer holds the stack; none left holds nothing.
  assert(stackStaysHeld(1, pointerIsOver(box, { x: 250, y: 530 }), false));
  assertFalse(stackStaysHeld(0, pointerIsOver(box, { x: 250, y: 530 }), false));
});
