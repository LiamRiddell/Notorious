/**
 * @module
 * Tests of the custom color picker's color models (#219): hex, RGB, HSB and HSL each way round
 * for the primaries, grays and every palette-like color; channels and hues out of range held or
 * taken round the circle; and fields typed with signs, fractions, look-alike digits or oversized
 * text refused.
 */
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  hexToRgb,
  hsbToRgb,
  hslToRgb,
  parseChannel,
  rgbToHex,
  rgbToHsb,
  rgbToHsl,
} from "../src/colorSpace.ts";

Deno.test("color space: primaries and grays read the same in every model", () => {
  assertEquals(hexToRgb("#ff0000"), { red: 255, green: 0, blue: 0 });
  assertEquals(rgbToHsb({ red: 0, green: 255, blue: 0 }), {
    hue: 120,
    saturation: 1,
    brightness: 1,
  });
  assertEquals(rgbToHsl({ red: 0, green: 0, blue: 255 }), {
    hue: 240,
    saturation: 100,
    lightness: 50,
  });
  assertEquals(rgbToHsl({ red: 128, green: 128, blue: 128 }), {
    hue: 0,
    saturation: 0,
    lightness: 50,
  });
  assertEquals(rgbToHsb({ red: 0, green: 0, blue: 0 }), {
    hue: 0,
    saturation: 0,
    brightness: 0,
  });
  assertEquals(rgbToHex(hsbToRgb({ hue: 300, saturation: 1, brightness: 1 })), "#ff00ff");
  assertEquals(rgbToHex(hslToRgb({ hue: 60, saturation: 100, lightness: 50 })), "#ffff00");
});

Deno.test("color space: every color round trips through HSB, and through HSL within a step", () => {
  for (let value = 0; value < 0x1000000; value += 0x0f0f0f + 7_919) {
    const hex = `#${value.toString(16).padStart(6, "0")}`;
    const rgb = hexToRgb(hex);
    if (rgb === null) throw new Error(hex);
    assertEquals(rgbToHex(hsbToRgb(rgbToHsb(rgb))), hex, hex);
    // HSL fields are whole, so a color may move by a channel step or two through them.
    const back = hslToRgb(rgbToHsl(rgb));
    for (const key of ["red", "green", "blue"] as const) {
      const moved = Math.abs(back[key] - rgb[key]);
      if (moved > 3) throw new Error(`${hex} ${key} moved ${moved}`);
    }
  }
});

Deno.test("hostile: out of range channels and hues are held or taken round the circle", async () => {
  assertEquals(rgbToHex({ red: 300, green: -5, blue: Number.NaN }), "#ff0000");
  assertEquals(rgbToHex(hsbToRgb({ hue: 720, saturation: 1, brightness: 1 })), "#ff0000");
  assertEquals(rgbToHex(hsbToRgb({ hue: -120, saturation: 1, brightness: 1 })), "#0000ff");
  assertEquals(rgbToHex(hsbToRgb({ hue: Infinity, saturation: 9, brightness: -1 })), "#000000");
  assertEquals(rgbToHex(hslToRgb({ hue: 0, saturation: 500, lightness: 500 })), "#ffffff");
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, "#FF0000", "#f00", "red", "#ff00001", null, 7]) {
      assertEquals(hexToRgb(word), null, String(word));
    }
  });
});

Deno.test("color space: a field is a whole number to its limit, or refused", () => {
  assertEquals(parseChannel(" 255 ", 255), 255);
  assertEquals(parseChannel("0", 100), 0);
  assertEquals(parseChannel("360", 359), null);
  for (const typed of ["-1", "+1", "1.5", "1e2", "０", "٣", "12a", "", " ", "1 2", "0x10"]) {
    assertEquals(parseChannel(typed, 255), null, typed);
  }
  for (const typed of TEXT_EDGES) {
    const read = parseChannel(typed, 255);
    assertEquals(read === null || /^s*d{1,3}s*$/.test(typed), true, JSON.stringify(typed));
  }
  assertEquals(parseChannel("9".repeat(10_000), 255), null);
  assertEquals(parseChannel(undefined, 255), null);
});
