/**
 * @module
 * The color helpers: numbers and `#rrggbb` each way round, the WCAG 2 luminance and contrast of
 * known pairs, and values that are no color: other types, prototype names, look-alike digits,
 * the edge numbers.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import {
  colorToHex,
  contrastRatio,
  hexToColor,
  INK_MUTED_SHARE,
  mixColors,
  mutedInk,
  relativeLuminance,
} from "../module.ts";

Deno.test("colorToHex and hexToColor: each way round, lower-case and padded", () => {
  assertEquals(colorToHex(0x2563eb), "#2563eb");
  assertEquals(colorToHex(0), "#000000");
  assertEquals(colorToHex(0xffffff), "#ffffff");
  assertEquals(colorToHex(0x00000f), "#00000f");
  assertEquals(hexToColor("#2563eb"), 0x2563eb);
  assertEquals(hexToColor("#2563EB"), 0x2563eb);
  for (const color of [0, 1, 0x123456, 0xabcdef, 0xffffff]) {
    assertEquals(hexToColor(colorToHex(color)), color);
  }
});

Deno.test("colorToHex: a number out of range is held, a fraction rounded, and no number is black", () => {
  assertEquals(colorToHex(-1), "#000000");
  assertEquals(colorToHex(0x1000000), "#ffffff");
  assertEquals(colorToHex(0x2563eb + 0.4), "#2563eb");
  for (const edge of NUMERIC_EDGES) {
    assert(/^#[0-9a-f]{6}$/.test(colorToHex(edge)), String(edge));
  }
  assertEquals(colorToHex(Number.NaN), "#000000");
  assertEquals(colorToHex(Number.POSITIVE_INFINITY), "#000000");
});

Deno.test("hexToColor: anything that is not # and six hex digits is black", () => {
  const lookAlike = `#${String.fromCharCode(0xff10)}00000`;
  for (
    const text of [
      "",
      "#fff",
      "#ff00001",
      "ff0000",
      "#gg0000",
      lookAlike,
      ...TEXT_EDGES,
      ...PROTOTYPE_WORDS,
    ]
  ) {
    assertEquals(hexToColor(text), 0, JSON.stringify(text.slice(0, 20)));
  }
});

Deno.test("relativeLuminance: black is 0, white is 1, and the channels are weighted", () => {
  assertEquals(relativeLuminance("#000000"), 0);
  assertEquals(relativeLuminance("#ffffff"), 1);
  assertAlmostEquals(relativeLuminance("#ff0000"), 0.2126, 1e-12);
  assertAlmostEquals(relativeLuminance("#00ff00"), 0.7152, 1e-12);
  assertAlmostEquals(relativeLuminance("#0000ff"), 0.0722, 1e-12);
  assertEquals(relativeLuminance("#0B84DD"), relativeLuminance("#0b84dd"));
});

Deno.test("contrastRatio: 21 for black on white, 1 for a color on itself, either order", () => {
  assertAlmostEquals(contrastRatio("#000000", "#ffffff"), 21, 1e-9);
  assertAlmostEquals(contrastRatio("#ffffff", "#000000"), 21, 1e-9);
  assertEquals(contrastRatio("#0b84dd", "#0B84DD"), 1);
  // A pair that sits near the 4.5:1 line for text.
  assertAlmostEquals(contrastRatio("#767676", "#ffffff"), 4.54, 0.01);
});

Deno.test("hostile: a value that is no color gives NaN, never a ratio", () => {
  for (const value of [...VALUE_EDGES, ...PROTOTYPE_WORDS, "#fff", "#ff00001", "red", null, 7]) {
    assert(Number.isNaN(relativeLuminance(value)), typeof value);
    assert(Number.isNaN(contrastRatio(value, "#ffffff")), typeof value);
    assert(Number.isNaN(contrastRatio("#ffffff", value)), typeof value);
  }
});

Deno.test("color mixing: a share of one color and the rest of the other, channel by channel", () => {
  assertEquals(mixColors(0xffffff, 0x000000, 0.5), 0x808080);
  assertEquals(mixColors(0xff0000, 0x0000ff, 1), 0xff0000);
  assertEquals(mixColors(0xff0000, 0x0000ff, 0), 0x0000ff);
  assertEquals(mixColors(0x102030, 0x102030, 0.37), 0x102030);
});

Deno.test("color mixing: a share past either end is held to it, and one that is no number is all of the first", () => {
  assertEquals(mixColors(0x112233, 0xffffff, 7), 0x112233);
  assertEquals(mixColors(0x112233, 0xffffff, -7), 0xffffff);
  for (const edge of NUMERIC_EDGES) {
    if (Number.isFinite(edge)) continue;
    assertEquals(mixColors(0x112233, 0xffffff, edge), 0x112233);
    assertEquals(mixColors(edge, 0xffffff, 0.5), mixColors(0, 0xffffff, 0.5));
  }
});

Deno.test("muted ink: INK_MUTED_SHARE of the ink and the rest of the ground, and no color is lost to a channel overflow", () => {
  assertEquals(INK_MUTED_SHARE, 0.84);
  assertEquals(mutedInk(0x000000, 0xffffff), mixColors(0, 0xffffff, INK_MUTED_SHARE));
  assertEquals(mutedInk(0x1a1a1a, 0x1a1a1a), 0x1a1a1a);
  for (const ink of [0x000000, 0xffffff, 0x1a1a1a, 0xff00ff]) {
    const muted = mutedInk(ink, 0x808080);
    assert(muted >= 0 && muted <= 0xffffff && Number.isInteger(muted));
  }
});
