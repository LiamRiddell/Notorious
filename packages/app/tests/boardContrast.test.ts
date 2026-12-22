/**
 * @module
 * The board's chrome in Windows high contrast (#230): every floating part of the chrome gets a
 * CanvasText edge and whatever has the keyboard a 2 pixel Highlight outline, only under forced
 * colors, and the rules hold no markup that could close the style element.
 */
import { assert, assertEquals } from "@std/assert";
import { BOARD_CONTRAST_CSS, FLOATING_CHROME } from "../src/boardContrast.ts";

Deno.test("contrast: only under forced colors, an edge for each floating part, a Highlight outline", () => {
  assert(BOARD_CONTRAST_CSS.startsWith("@media (forced-colors: active) {"));
  for (const part of FLOATING_CHROME) assert(BOARD_CONTRAST_CSS.includes(part), part);
  assert(BOARD_CONTRAST_CSS.includes("border: 1px solid CanvasText"));
  assert(BOARD_CONTRAST_CSS.includes("outline: 2px solid Highlight"));
  assert(BOARD_CONTRAST_CSS.includes("[data-board-focus]:focus-visible"));
  // One block of rules, balanced, and nothing that ends a style element early.
  const opened = [...BOARD_CONTRAST_CSS].filter((char) => char === "{").length;
  const closed = [...BOARD_CONTRAST_CSS].filter((char) => char === "}").length;
  assertEquals(opened, closed);
  assert(!BOARD_CONTRAST_CSS.includes("<"));
  assert(Object.isFrozen(FLOATING_CHROME));
});
