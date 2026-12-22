/**
 * @module
 * Tests for the board palette's tokens (src/boardPalette.ts): every color has a fill and an ink
 * in both themes, each ink reads on its fill, the fills a selection line would be hard to see on
 * are named, dark keeps each color's hue, the defaults match the kit's own card, frame and amber
 * sticky, and the CSS that declares them.
 */
import { contrastRatio } from "@notorious/common";
import { assert, assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { ArgumentError } from "@notorious/validation/errors";
import {
  BOARD_PALETTE,
  BOARD_PALETTE_NAMES,
  boardColorToken,
  boardInkToken,
  boardPaletteCss,
  color,
  THEMES,
} from "../module.ts";

/**
 * The fills a selection line is under 3:1 on, in either theme: the overlay draws a one pixel
 * halo in the canvas's color inside its line, so the selection shows on them too.
 */
const HALO_FILLS = [
  "dark_gray",
  "black",
  "yellow",
  "orange",
  "red",
  "pink",
  "violet",
  "blue",
  "dark_blue",
  "green",
  "dark_green",
];

/**
 * A `#rrggbb` color's hue in degrees and its saturation from 0 to 1.
 */
function hueAndSaturation(hex: string): { hue: number; saturation: number } {
  const value = Number.parseInt(hex.slice(1), 16);
  const red = ((value >> 16) & 255) / 255;
  const green = ((value >> 8) & 255) / 255;
  const blue = (value & 255) / 255;
  const high = Math.max(red, green, blue);
  const low = Math.min(red, green, blue);
  const spread = high - low;
  if (spread === 0) return { hue: 0, saturation: 0 };
  const lightness = (high + low) / 2;
  const saturation = spread / (1 - Math.abs(2 * lightness - 1));
  // Which sixth of the color wheel the color is in, from its strongest channel.
  const sector = high === red
    ? ((green - blue) / spread) % 6
    : high === green
    ? (blue - red) / spread + 2
    : (red - green) / spread + 4;
  return { hue: (sector * 60 + 360) % 360, saturation };
}

Deno.test("board palette: every color has a fill and an ink in both themes", () => {
  assertEquals(BOARD_PALETTE_NAMES.length, 23);
  assertEquals(new Set(BOARD_PALETTE_NAMES).size, 23);
  for (const theme of THEMES) {
    assertEquals(Object.keys(BOARD_PALETTE[theme]).toSorted(), [...BOARD_PALETTE_NAMES].toSorted());
    for (const name of BOARD_PALETTE_NAMES) {
      const swatch = BOARD_PALETTE[theme][name];
      assert(/^#[0-9a-f]{6}$/.test(swatch.fill), `${name} fill in ${theme}`);
      assert(/^#[0-9a-f]{6}$/.test(swatch.ink), `${name} ink in ${theme}`);
    }
  }
});

Deno.test("board palette: every ink is 4.5:1 or better on its fill, in both themes", () => {
  for (const theme of THEMES) {
    for (const name of BOARD_PALETTE_NAMES) {
      const { fill, ink } = BOARD_PALETTE[theme][name];
      const ratio = contrastRatio(fill, ink);
      assert(ratio >= 4.5, `${name} in ${theme}: ${ratio.toFixed(2)}`);
    }
  }
});

Deno.test("board palette: the fills within 3:1 of the selection blue are named for a halo", () => {
  const flagged = BOARD_PALETTE_NAMES.filter((name) =>
    THEMES.some((theme) =>
      contrastRatio(BOARD_PALETTE[theme][name].fill, color("selection", theme)) < 3
    )
  );
  assertEquals(flagged, HALO_FILLS);
  for (const theme of THEMES) {
    // The halo itself, the canvas's color, stands 3:1 or better against the selection line.
    const ratio = contrastRatio(color("canvas", theme), color("selection", theme));
    assert(ratio >= 3, `the canvas against the selection in ${theme}: ${ratio.toFixed(2)}`);
  }
});

Deno.test("board palette: dark keeps each color's hue and changes its lightness", () => {
  for (const name of BOARD_PALETTE_NAMES) {
    const light = hueAndSaturation(BOARD_PALETTE.light[name].fill);
    const dark = hueAndSaturation(BOARD_PALETTE.dark[name].fill);
    assert(BOARD_PALETTE.light[name].fill !== BOARD_PALETTE.dark[name].fill, name);
    // A gray has no hue to keep.
    if (light.saturation < 0.2 || dark.saturation < 0.2) continue;
    const apart = Math.abs(light.hue - dark.hue);
    assert(Math.min(apart, 360 - apart) <= 10, `${name} turns ${apart.toFixed(1)} degrees`);
  }
});

Deno.test("board palette: a block with no color of its own keeps the kit's look", () => {
  for (const theme of THEMES) {
    assertEquals(BOARD_PALETTE[theme].white.fill, color("card", theme));
    assertEquals(BOARD_PALETTE[theme].light_gray.fill, color("canvas-frame", theme));
    assertEquals(BOARD_PALETTE[theme].light_yellow.fill, color("tone-amber-bg", theme));
  }
});

Deno.test("board palette: tokens are named with hyphens, a fill and an ink per color", () => {
  assertEquals(boardColorToken("light_yellow"), "board-color-light-yellow");
  assertEquals(boardInkToken("light_yellow"), "board-color-light-yellow-ink");
  const tokens = BOARD_PALETTE_NAMES.flatMap((name) => [
    boardColorToken(name),
    boardInkToken(name),
  ]);
  assertEquals(new Set(tokens).size, 46);
  for (const token of tokens) assert(/^board-color-[a-z]+(?:-[a-z]+)*$/.test(token), token);
});

Deno.test("board palette: the CSS declares every token in both themes", () => {
  const css = boardPaletteCss();
  // The light block comes first, then the dark one: each holds its own theme's values.
  const [light, dark] = css.split('[data-theme="dark"]');
  for (const name of BOARD_PALETTE_NAMES) {
    assertStringIncludes(
      light ?? "",
      `--${boardColorToken(name)}: ${BOARD_PALETTE.light[name].fill};`,
    );
    assertStringIncludes(
      light ?? "",
      `--${boardInkToken(name)}: ${BOARD_PALETTE.light[name].ink};`,
    );
    assertStringIncludes(
      dark ?? "",
      `--${boardColorToken(name)}: ${BOARD_PALETTE.dark[name].fill};`,
    );
  }
  assert(!css.includes("prefers-color-scheme"), "the system's theme is followed only when asked");
  const following = boardPaletteCss({ followSystem: true });
  assertStringIncludes(following, "@media (prefers-color-scheme: dark)");
  assertStringIncludes(following, ':root:not([data-theme="light"])');
  for (const forbidden of ["}", ";", "<"]) {
    for (const theme of THEMES) {
      for (const name of BOARD_PALETTE_NAMES) {
        assert(!BOARD_PALETTE[theme][name].fill.includes(forbidden));
      }
    }
  }
});

Deno.test("board palette: hostile options are refused or read as none", () => {
  for (const value of [null, 1, "dark", true]) {
    assertThrows(() => Reflect.apply(boardPaletteCss, undefined, [value]), ArgumentError);
  }
  assertEquals(boardPaletteCss(undefined), boardPaletteCss());
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(Object.hasOwn(BOARD_PALETTE.light, word), false, word);
  }
});
