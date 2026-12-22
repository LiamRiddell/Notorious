/**
 * @module
 * The keyboard stays in the window when a part a plugin draws goes away holding focus
 * (focusKeeper.ts): when a part holds the keyboard. Where focus goes and the mounted case (a layer
 * swapped for its card with focus inside it) are the story "A layer that throws gives the keyboard
 * back, and Try again redraws it", which runs in a browser. Hostile: nothing active, focus outside the part, a part that holds itself.
 */
import { assertEquals } from "@std/assert";
import { DEFAULT_HEIR_ORDER, heirOrderKey, holdsFocus } from "../src/focusKeeper.ts";

/**
 * A part that contains the names it was given.
 */
function part(...inside: string[]) {
  return { contains: (name: string) => inside.includes(name) };
}

Deno.test("focus keeper: a part holds focus only when the active element is inside it", () => {
  assertEquals(holdsFocus(part("button"), "button"), true);
  assertEquals(holdsFocus(part("button"), "search"), false);
  assertEquals(holdsFocus(part(), "button"), false);
});

Deno.test("focus keeper: nothing active, as after a click on the page's ground, is held by no part", () => {
  assertEquals(holdsFocus(part("button"), null), false);
});

Deno.test("focus keeper: the effect's key is the same for the same order written twice and differs for another order (#3101)", () => {
  // A literal in a component is a new array at every draw, so the identity of the list cannot be
  // what the effect depends on: a cleanup at each draw took the keyboard off the chat's field.
  assertEquals(heirOrderKey(["title", "board"]), heirOrderKey(["title", "board"]));
  assertEquals(heirOrderKey(DEFAULT_HEIR_ORDER), heirOrderKey(["board", "title"]));
  assertEquals(heirOrderKey(["title", "board"]) === heirOrderKey(["board", "title"]), false);
  assertEquals(heirOrderKey([]), "");
});

Deno.test("focus keeper: the default order is one frozen list, never rebuilt", () => {
  assertEquals(Object.isFrozen(DEFAULT_HEIR_ORDER), true);
  assertEquals([...DEFAULT_HEIR_ORDER], ["board", "title"]);
});
