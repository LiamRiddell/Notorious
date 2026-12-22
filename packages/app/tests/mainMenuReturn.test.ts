/**
 * Closing the main menu with Escape gives the keyboard back to what opened it.
 */
import { assertEquals, assertStrictEquals } from "@std/assert";
import { type Focusable, mainMenuReturnTarget, TITLEBAR_MENU_ID } from "../src/mainMenuReturn.ts";

const row: Focusable = { focus: () => {} };
const mark: Focusable = { focus: () => {} };
const find = (id: string) => (id === TITLEBAR_MENU_ID ? mark : null);

Deno.test("main menu return: a menu opened beside the panel's row returns to that row", () => {
  assertStrictEquals(mainMenuReturnTarget(row, () => true, find), row);
});

Deno.test("main menu return: a menu opened under the mark returns to the mark", () => {
  assertStrictEquals(mainMenuReturnTarget(null, () => true, find), mark);
});

Deno.test("main menu return: a row that left the page, as an overlay panel does, returns to the mark", () => {
  assertStrictEquals(mainMenuReturnTarget(row, () => false, find), mark);
});

Deno.test("main menu return: with no mark either there is nowhere to go, and nothing throws", () => {
  assertEquals(mainMenuReturnTarget(null, () => true, () => null), null);
});
