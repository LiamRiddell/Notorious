/**
 * The keyboard is given to the screen only when a closed dialog left it on nothing.
 */
import { assertEquals } from "@std/assert";
import { keyboardIsLost } from "../src/focusAfterClose.ts";

const body = {};

Deno.test("focus after close: nothing, or the body, is lost; a control is not", () => {
  assertEquals(keyboardIsLost(null, body), true);
  assertEquals(keyboardIsLost(undefined, body), true);
  assertEquals(keyboardIsLost(body, body), true);
  assertEquals(keyboardIsLost({}, body), false);
});

Deno.test("focus after close: hostile values that are not the body are taken as held", () => {
  assertEquals(keyboardIsLost("body", body), false);
  assertEquals(keyboardIsLost(0, body), false);
});
