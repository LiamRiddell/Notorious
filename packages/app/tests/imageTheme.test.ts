/**
 * @module
 * Tests of the theme an image is painted in (#130): light or dark read from the token tables,
 * whatever the screen shows, with the screen's typefaces; and the theme on screen for `current`.
 * `app.selection.copy_image`, which takes the choice, is the export extras plugin's and tested in
 * its package.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { cssColorToNumber, FALLBACK_THEME } from "@notorious/canvas";
import { BOARD_PALETTE, color } from "@notorious/ui";
import { imageTheme, tokenIn } from "../src/imageTheme.ts";

Deno.test("image theme: a token's value in a named theme, from the tables", () => {
  assertEquals(tokenIn("light", "--canvas"), color("canvas", "light"));
  assertEquals(tokenIn("dark", "--canvas"), color("canvas", "dark"));
  assertEquals(tokenIn("dark", "--board-color-pink"), BOARD_PALETTE.dark.pink.fill);
  assertEquals(
    tokenIn("light", "--board-color-light-blue-ink"),
    BOARD_PALETTE.light.light_blue.ink,
  );
  for (const token of ["--font-sans", "--nothing", "", "--board-color-", ...PROTOTYPE_WORDS]) {
    assertEquals(tokenIn("light", token), "", token);
  }
});

Deno.test("image theme: light and dark whatever the screen shows, current as it is", () => {
  const screen = { ...FALLBACK_THEME, fontSans: "Screen Sans" };
  assertEquals(imageTheme("current", screen), screen);
  const dark = imageTheme("dark", screen);
  assertEquals(dark.canvas, cssColorToNumber(color("canvas", "dark")));
  assertEquals(dark.palette.get("pink")?.fill, cssColorToNumber(BOARD_PALETTE.dark.pink.fill));
  assertEquals(dark.fontSans, "Screen Sans", "the screen's typefaces");
  const light = imageTheme("light", imageTheme("dark", screen));
  assertEquals(light.canvas, cssColorToNumber(color("canvas", "light")));
});
