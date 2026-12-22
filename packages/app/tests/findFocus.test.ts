/**
 * The find bar gives the keyboard back to the board only when it was the one holding it.
 */
import { assertEquals } from "@std/assert";
import { holdsKeyboard } from "../src/findFocus.ts";

const inside = {};
const outside = {};
const panel = { contains: (other: unknown) => other === inside };

Deno.test("find focus: an element inside the bar holds the keyboard, one outside does not", () => {
  assertEquals(holdsKeyboard(panel, inside), true);
  assertEquals(holdsKeyboard(panel, outside), false);
});

Deno.test("find focus: no bar, no active element and hostile values are never the bar's", () => {
  assertEquals(holdsKeyboard(null, inside), false);
  assertEquals(holdsKeyboard(panel, null), false);
  assertEquals(holdsKeyboard(panel, "text"), false);
  assertEquals(holdsKeyboard({ contains: () => true }, undefined), false);
});
