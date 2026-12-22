/**
 * @module
 * Tests of contrast on the board (#130): WCAG 2's luminance and ratio, and the ink a custom fill
 * takes when the text color is `auto`, 4.5:1 or better on every color there is.
 */
import { contrastRatio, relativeLuminance } from "@notorious/common";
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { CUSTOM_INKS, customInk } from "../blocks.ts";

Deno.test("contrast: WCAG's luminance and ratio", () => {
  assertEquals(relativeLuminance("#000000"), 0);
  assertEquals(relativeLuminance("#ffffff"), 1);
  assertEquals(contrastRatio("#000000", "#ffffff"), 21);
  assertEquals(contrastRatio("#ffffff", "#000000"), 21, "either way round");
  assertEquals(contrastRatio("#777777", "#777777"), 1);
  assertAlmostEquals(contrastRatio("#767676", "#ffffff"), 4.54, 0.01);
  assertAlmostEquals(contrastRatio("#ABCDEF", "#abcdef"), 1);
});

Deno.test("contrast: a custom fill's ink is 4.5:1 or better, whatever the fill", () => {
  assertEquals(customInk("#ffffff"), CUSTOM_INKS.dark);
  assertEquals(customInk("#000000"), CUSTOM_INKS.light);
  assertEquals(customInk("#1a2b3c"), CUSTOM_INKS.light);
  assertEquals(customInk("#f0e6d2"), CUSTOM_INKS.dark);
  // Every 4,096th color of the 16.7 million, and the grays where the two inks meet.
  let lowest = 21;
  for (let value = 0; value <= 0xffffff; value += 4_096) {
    const fill = `#${value.toString(16).padStart(6, "0")}`;
    lowest = Math.min(lowest, contrastRatio(fill, customInk(fill)));
  }
  for (let gray = 0x70; gray <= 0x80; gray++) {
    const fill = `#${gray.toString(16).repeat(3)}`;
    lowest = Math.min(lowest, contrastRatio(fill, customInk(fill)));
  }
  assert(lowest >= 4.5, `the lowest ink contrast is ${lowest}`);
});

Deno.test("hostile: anything that is no color has no luminance, and inks black", () => {
  const notColors: unknown[] = [
    "#fff",
    "#gggggg",
    "red",
    "#ffffff ",
    "#ffffff00",
    "",
    null,
    undefined,
    0xffffff,
    {},
    "url(x)",
    ...PROTOTYPE_WORDS,
  ];
  for (const value of notColors) {
    assert(Number.isNaN(relativeLuminance(value)), String(value));
    assert(Number.isNaN(contrastRatio(value, "#ffffff")), String(value));
    assertEquals(customInk(value), CUSTOM_INKS.dark, String(value));
  }
});
