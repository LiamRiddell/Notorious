/**
 * @module
 * The menu's scroll padding (kitMenuScroll.ts): the menu's own padding, carried by the kit's
 * amendments, with no value written by hand.
 */
import { assertEquals, assertStringIncludes } from "@std/assert";
import { KIT_AMENDMENTS_CSS } from "../module.ts";
import { MENU_SCROLL_CSS } from "../src/kitMenuScroll.ts";

Deno.test("the menu scrolls a row to its edge with the menu's own padding", () => {
  assertStringIncludes(MENU_SCROLL_CSS, "scroll-padding-block: var(--nui-menu-pad)");
});

Deno.test("the kit's amendments carry it once, and it holds no number written by hand", () => {
  assertEquals(KIT_AMENDMENTS_CSS.split(MENU_SCROLL_CSS).length - 1, 1);
  assertEquals(/\d/.test(MENU_SCROLL_CSS.replace("nui-menu-pad", "")), false);
});
