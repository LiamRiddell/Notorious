/**
 * @module
 * A pen preset's swatch is the ink its stroke is drawn in (parity_16): `auto` the theme's
 * foreground, a palette color its own hue in both themes and standing out on the board (a neutral
 * its fill or its ink), never a block's fill alone, so no preset draws near invisible in either
 * theme. Every default pen and highlighter color, and white and black, keep at least 3 to 1 with
 * the board in both themes.
 */
import { assert, assertEquals } from "@std/assert";
import { contrastRatio } from "@notorious/common";
import { BOARD_COLORS } from "@notorious/model/blocks";
import { DEFAULT_PEN_PRESETS } from "@notorious/protocol";
import { BOARD_PALETTE, COLOR_TOKENS } from "@notorious/ui";
import { swatchColor } from "../src/blocks/shared/penPresets.ts";

const THEMES = ["light", "dark"] as const satisfies readonly ("light" | "dark")[];

Deno.test("pen ink: auto is the theme's foreground, never the card color", () => {
  assertEquals(swatchColor("auto", "dark"), COLOR_TOKENS.foreground.dark);
  assertEquals(swatchColor("auto", "light"), COLOR_TOKENS.foreground.light);
  assert(swatchColor("auto", "dark") !== BOARD_PALETTE.dark.white.fill, "not #151517");
});

Deno.test("pen ink: auto, white, black and every default preset keep 3 to 1 with the board", () => {
  const presets = [...DEFAULT_PEN_PRESETS.pen, ...DEFAULT_PEN_PRESETS.highlighter].map((each) =>
    each.color
  );
  for (const theme of THEMES) {
    const board = COLOR_TOKENS.canvas[theme];
    for (const color of ["auto", "white", "black", ...presets]) {
      const ratio = contrastRatio(swatchColor(color, theme), board);
      assert(ratio >= 3, `${color} in ${theme}: ${ratio.toFixed(2)} to 1`);
    }
  }
  // "White" in the dark theme draws near white.
  assertEquals(swatchColor("white", "dark"), BOARD_PALETTE.dark.white.ink);
});

Deno.test("pen ink: a hue keeps its own in both themes and stands out, a neutral takes its fill or its ink", () => {
  for (const theme of THEMES) {
    const board = COLOR_TOKENS.canvas[theme];
    for (const name of BOARD_COLORS) {
      const swatch = BOARD_PALETTE[theme][name];
      const drawn = swatchColor(name, theme);
      const best = Math.max(contrastRatio(swatch.fill, board), contrastRatio(swatch.ink, board));
      assert(contrastRatio(drawn, board) >= Math.min(3, best), `${name} in ${theme}: ${drawn}`);
    }
  }
  // Blue draws blue, in the light theme and in the dark, never the navy ink or the washed one.
  for (const theme of THEMES) {
    const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) =>
      Number.parseInt(swatchColor("blue", theme).slice(at, at + 2), 16)
    );
    assert(blue > green && green >= red, `blue in ${theme}`);
  }
  // A neutral is its fill or its ink: black is the pen's adapting.
  for (const theme of THEMES) {
    const swatch = BOARD_PALETTE[theme].black;
    const drawn = swatchColor("black", theme);
    assert(drawn === swatch.fill || drawn === swatch.ink, `black in ${theme}`);
  }
});

Deno.test("pen ink: a hex code is itself, and a name that is no color is passed through as text", () => {
  assertEquals(swatchColor("#12ab34", "dark"), "#12ab34");
  for (const hostile of ["__proto__", "constructor", "Red", "rеd", "<script>"]) {
    assertEquals(swatchColor(hostile, "light"), hostile);
  }
});
