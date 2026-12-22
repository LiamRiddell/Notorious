/**
 * @module
 * A picture's theme (#236): the scene's colors read from a probe marked with the theme asked,
 * whatever the screen shows, and none where the page has no document.
 */
import { assertEquals, assertNotEquals } from "@std/assert";
import { FALLBACK_THEME } from "@notorious/canvas";
import { themeNamed, type ThemePage } from "../src/pictureTheme.ts";

Deno.test("picture theme: the theme asked is read from its own probe", () => {
  const asked: string[] = [];
  const page: ThemePage = {
    probe: (name, read) => {
      asked.push(name);
      // The dark probe reads a dark canvas token; anything else reads as unset.
      return read((token) => name === "dark" && token === "--canvas" ? "#101010" : "");
    },
  };
  const dark = themeNamed("dark", page);
  const light = themeNamed("light", page);
  assertEquals(asked, ["dark", "light"]);
  assertNotEquals(dark, null);
  assertNotEquals(light, null);
  assertEquals(themeNamed("dark", null), null, "no document, no theme");
  assertEquals(typeof FALLBACK_THEME.canvas, "number");
});
