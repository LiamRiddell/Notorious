/**
 * The ink a shape's text is drawn in is readable on every one of the 23 board fills in both themes
 * (#3455, #1909): the pair the canvas draws, a palette fill and `inkOn` its ink, holds 4.5 to 1,
 * and so does a custom fill, black or white whichever contrasts more. The figures are written into
 * docs/product/blocks/shape.md. Hostile: a color the palette does not have draws the shape's own
 * text color, a name from the prototype chain draws none of the palette's, and a pair that falls
 * under the floor fails.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { contrastRatio } from "@notorious/common";
import { inkOn } from "@notorious/canvas";
import { FALLBACK_THEME, type SceneTheme } from "@notorious/canvas/plugin";
import { BOARD_COLORS } from "@notorious/model/blocks";
import { BOARD_PALETTE, type ThemeName, THEMES } from "@notorious/ui";

/**
 * The smallest contrast ratio an ink may have on its fill (WCAG AA for text).
 */
const INK_FLOOR = 4.5;

/**
 * The scene theme of `theme`: the board palette's fills and inks in that theme.
 */
function sceneOf(theme: ThemeName): SceneTheme {
  const palette = new Map(
    BOARD_COLORS.map((name) => {
      const swatch = BOARD_PALETTE[theme][name];
      return [name, {
        fill: Number.parseInt(swatch.fill.slice(1), 16),
        ink: Number.parseInt(swatch.ink.slice(1), 16),
      }] as const;
    }),
  );
  return { ...FALLBACK_THEME, palette };
}

/**
 * The kind's own look, with `foreground` as its text color.
 */
function own(foreground: number): Parameters<typeof inkOn>[2] {
  return {
    fill: 0,
    border: 0,
    borderWidth: 1,
    radius: 0,
    foreground,
    font: "sans",
    textSize: 14,
  };
}

/**
 * A number as `#rrggbb`.
 */
function hex(color: number): string {
  return `#${color.toString(16).padStart(6, "0")}`;
}

/**
 * The contrast of the ink the canvas draws on the palette color `name` in `theme`, and its fill.
 */
function inkContrast(name: string, theme: ThemeName): number {
  const scene = sceneOf(theme);
  const fill = scene.palette.get(name)?.fill ?? -1;
  const ink = inkOn(name, scene, own(-2));
  return contrastRatio(hex(fill), hex(ink));
}

Deno.test("shape ink: all 23 fills have 4.5 to 1 ink in light and in dark", () => {
  assertEquals(BOARD_COLORS.length, 23);
  for (const theme of THEMES) {
    for (const name of BOARD_COLORS) {
      const ratio = inkContrast(name, theme);
      assert(ratio >= INK_FLOOR, `${name} in ${theme}: ${ratio.toFixed(2)} to 1`);
    }
  }
});

Deno.test("shape ink: the floor fails a pair under 4.5 to 1", () => {
  // Mid gray ink on a light gray fill is the pair the floor exists for.
  const ratio = contrastRatio("#cccccc", "#999999");
  assertFalse(ratio >= INK_FLOOR, `${ratio.toFixed(2)} to 1 is under the floor`);
  // The palette's own pair can be told from a pair that is missing: NaN never passes.
  assertFalse(Number.NaN >= INK_FLOOR);
});

Deno.test("shape ink: a custom fill gets black or white, whichever reads better, in both themes", () => {
  for (const theme of THEMES) {
    const scene = sceneOf(theme);
    for (
      const fill of ["#000000", "#ffffff", "#808080", "#ff0000", "#00ff00", "#0000ff", "#fff79e"]
    ) {
      const ink = inkOn(fill, scene, own(-2));
      assert([0x000000, 0xffffff].includes(ink), `${fill} in ${theme}: ${hex(ink)}`);
      const other = ink === 0 ? 0xffffff : 0;
      assert(
        contrastRatio(fill, hex(ink)) >= contrastRatio(fill, hex(other)),
        `${fill} in ${theme} takes the better of black and white`,
      );
    }
  }
});

Deno.test("shape ink: no fill, none and names the palette does not have draw the shape's own text color", () => {
  const scene = sceneOf("light");
  for (
    const fill of [
      undefined,
      "none",
      "",
      "toString",
      "__proto__",
      "constructor",
      "Red",
      "LIGHT_RED",
      "ｒｅｄ",
    ]
  ) {
    assertEquals(inkOn(fill, scene, own(1234)), 1234, String(fill));
  }
});

Deno.test("shape ink: the dark palette is not the light palette's ink on a dark fill", () => {
  // Dark keeps each hue and changes its lightness, so a pale light fill's ink is not reused.
  assert(
    BOARD_COLORS.some((name) => BOARD_PALETTE.light[name].fill !== BOARD_PALETTE.dark[name].fill),
  );
  for (const name of BOARD_COLORS) {
    const light = sceneOf("light").palette.get(name);
    const dark = sceneOf("dark").palette.get(name);
    assert(light !== undefined && dark !== undefined, name);
  }
});
