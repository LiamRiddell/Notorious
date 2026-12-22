/**
 * @module
 * The board palette is written down three times, by packages that cannot import one another:
 * its names and light values in the model (for exports), its tokens with light and dark values
 * in the interface, and the token names the canvas reads. The app sees all three, so it holds
 * them equal here.
 */
import { assertEquals, assertNotEquals } from "@std/assert";
import {
  BOARD_COLOR_LIGHT,
  BOARD_COLORS,
  BOARD_INK_LIGHT,
  COLOR_TONES,
  HIGHLIGHT_COLORS,
  normalizeColor,
  STICKY_COLORS,
  STICKY_PAPER_LIGHT,
} from "@notorious/model/blocks";
import {
  FALLBACK_STICKY_PAPER,
  FALLBACK_THEME,
  paletteToken,
  readSceneTheme,
  stickyPaperToken as canvasPaperToken,
  toneBorderToken,
} from "@notorious/canvas";
import {
  BOARD_PALETTE,
  BOARD_PALETTE_NAMES,
  boardColorToken,
  type BoardPaletteName,
  color,
  HIGHLIGHT_PALETTE_NAMES,
  isColor,
  parseHexInput,
  STICKY_PALETTE_NAMES,
  STICKY_PAPER,
  stickyPaperToken,
} from "@notorious/ui";

/**
 * A `#rrggbb` as the number the canvas draws with.
 */
function numberOf(hex: string): number {
  return Number.parseInt(hex.slice(1), 16);
}

Deno.test("palette: the model, the interface and the canvas name the same colors in one order", () => {
  assertEquals([...BOARD_COLORS], [...BOARD_PALETTE_NAMES]);
  assertEquals([...FALLBACK_THEME.palette.keys()], [...BOARD_COLORS]);
});

Deno.test("palette: the model's light values are the interface's light tokens", () => {
  for (const name of BOARD_PALETTE_NAMES) {
    const model: BoardPaletteName = name;
    assertEquals(BOARD_PALETTE.light[name].fill, BOARD_COLOR_LIGHT[model], name);
    assertEquals(BOARD_PALETTE.light[name].ink, BOARD_INK_LIGHT[model], name);
    assertEquals(FALLBACK_THEME.palette.get(name)?.fill, numberOf(BOARD_PALETTE.light[name].fill));
  }
});

Deno.test("palette: the canvas reads the tokens the interface declares", () => {
  for (const name of BOARD_PALETTE_NAMES) assertEquals(paletteToken(name), boardColorToken(name));
});

Deno.test("palette: the model and the interface name the same sixteen sticky colors", () => {
  assertEquals([...STICKY_PALETTE_NAMES], [...STICKY_COLORS]);
});

Deno.test("palette: the model and the interface offer the same highlight colors (#211)", () => {
  assertEquals([...HIGHLIGHT_PALETTE_NAMES], [...HIGHLIGHT_COLORS]);
});

Deno.test("palette: the hex field reads a color in the form the protocol stores it", () => {
  for (const typed of ["#abc", "ABC", "#AaBbCc", " #a1b2c3 ", "000"]) {
    const parsed = parseHexInput(typed);
    assertEquals(parsed, normalizeColor(`#${typed.trim().replace("#", "")}`), typed);
  }
});

Deno.test("palette: every sticky tone is a kit tone, its light border the canvas's fallback (#1318)", () => {
  for (const tone of COLOR_TONES) {
    const token = toneBorderToken(tone);
    for (const part of [token, `tone-${tone}-fg`, `tone-${tone}-bg`]) {
      assertEquals(isColor(part), true, `${part} is a kit color`);
    }
    if (!isColor(token)) continue;
    assertEquals(FALLBACK_THEME.toneBorders.get(tone), numberOf(color(token, "light")), tone);
  }
});

Deno.test("palette: the canvas reads each tone's border in the dark theme from its token (#1318)", () => {
  const dark = readSceneTheme((token) => {
    const name = token.slice(2);
    return isColor(name) ? color(name, "dark") : "";
  });
  for (const tone of COLOR_TONES) {
    const token = toneBorderToken(tone);
    if (!isColor(token)) continue;
    assertEquals(dark.toneBorders.get(tone), numberOf(color(token, "dark")), tone);
  }
  // The pink sticky's edge differs from the yellow's in both themes.
  assertNotEquals(dark.toneBorders.get("pink"), dark.toneBorders.get("amber"));
  assertNotEquals(FALLBACK_THEME.toneBorders.get("pink"), FALLBACK_THEME.toneBorders.get("amber"));
});

Deno.test("palette: the model, the interface and the canvas hold the same sticky papers (ADR-0442)", () => {
  for (const name of STICKY_PALETTE_NAMES) {
    assertEquals(STICKY_PAPER.light[name], STICKY_PAPER_LIGHT[name], name);
    assertEquals(FALLBACK_STICKY_PAPER.colors.get(name), {
      fill: numberOf(STICKY_PAPER.light[name].fill),
      ink: numberOf(STICKY_PAPER.light[name].ink),
    });
    assertEquals(canvasPaperToken(name), stickyPaperToken(name));
  }
  assertEquals([...FALLBACK_STICKY_PAPER.colors.keys()], [...STICKY_COLORS]);
});
