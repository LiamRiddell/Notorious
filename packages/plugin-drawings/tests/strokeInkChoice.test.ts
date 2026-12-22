/**
 * Which ink a palette colored stroke's card draws in (strokeInkChoice.ts, #3026): the card must
 * choose the fill or the ink exactly as the canvas does below the 35% swap (`strokePaint`), for every
 * palette color, on a light board and on a dark one, so a stroke keeps its color across the swap.
 * Hostile: names that are no palette color, prototype words, tokens the page does not have.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { colorToHex, contrastRatio } from "@notorious/common";
import { FALLBACK_THEME, strokePaint } from "@notorious/canvas/plugin";
import { paletteStrokeColor, type TokenReader } from "../src/strokeInkChoice.ts";

/**
 * The custom property a palette color's fill is declared as, and its ink with `-ink`.
 */
function fillToken(name: string): string {
  return `--board-color-${name.replaceAll("_", "-")}`;
}

/**
 * The page's tokens as a theme holds them: each palette color's fill and ink, and the board.
 */
function tokensOf(theme: typeof FALLBACK_THEME): TokenReader {
  const tokens = new Map<string, string>([["--canvas", colorToHex(theme.canvas)]]);
  for (const [name, swatch] of theme.palette) {
    tokens.set(fillToken(name), colorToHex(swatch.fill));
    tokens.set(`${fillToken(name)}-ink`, colorToHex(swatch.ink));
  }
  return (name) => tokens.get(name) ?? "";
}

/**
 * The themes the card is checked against: the light board, and the same palette on a dark one.
 */
const THEMES = [
  ["light", FALLBACK_THEME],
  ["dark", { ...FALLBACK_THEME, canvas: 0x101012 }],
] as const;

/**
 * The color a card's CSS choice comes to, as `#rrggbb`: a token as the page has it, or the color
 * itself.
 */
function resolved(chosen: string | undefined, read: TokenReader): string {
  const single = /^var\((--[a-z-]+)\)$/.exec(chosen ?? "");
  return single === null ? chosen ?? "" : read(single[1] ?? "");
}

Deno.test("stroke ink: for every palette color the card draws what the canvas draws, on both boards", () => {
  for (const [board, theme] of THEMES) {
    const read = tokensOf(theme);
    for (
      const [name, opacity] of [...theme.palette.keys()].flatMap((key) =>
        [[key, 1], [key, 0.35]] as const
      )
    ) {
      const chosen = paletteStrokeColor(name, read, opacity);
      const canvas = strokePaint({ style: { border: name, strokeOpacity: opacity } }, theme).color;
      assertEquals(resolved(chosen, read), colorToHex(canvas), `${board}: ${name} at ${opacity}`);
    }
  }
});

Deno.test("stroke ink: a colored pen keeps its hue on a light and on a dark board, and stands out", () => {
  // The channel that makes each color what it is: blue's last, red's first, green's middle.
  const dominant = { blue: 2, red: 0, green: 1 } as const;
  for (const [board, theme] of THEMES) {
    const read = tokensOf(theme);
    for (const [name, channel] of Object.entries(dominant)) {
      const hex = resolved(paletteStrokeColor(name, read), read);
      const channels = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
      assertEquals(
        channels.indexOf(Math.max(...channels)),
        channel,
        `${board}: ${name} draws ${hex}, not its own hue`,
      );
      assert(contrastRatio(hex, colorToHex(theme.canvas)) >= 3, `${board}: ${name} ${hex}`);
    }
  }
});

Deno.test("stroke ink: the choice moves with the board, so some color changes between light and dark", () => {
  const light = tokensOf(FALLBACK_THEME);
  const dark = tokensOf({ ...FALLBACK_THEME, canvas: 0x101012 });
  const differs = [...FALLBACK_THEME.palette.keys()].some((name) =>
    paletteStrokeColor(name, light) !== paletteStrokeColor(name, dark)
  );
  assert(differs, "at least one palette color switches between its fill and its ink");
});

Deno.test("stroke ink: a color that is no palette color is left to the card", () => {
  const read = tokensOf(FALLBACK_THEME);
  for (
    const color of [undefined, "auto", "none", "#336699", "", "not_a_color", ...PROTOTYPE_WORDS]
  ) {
    assertEquals(paletteStrokeColor(color, read), undefined, String(color));
  }
});

Deno.test("stroke ink: tokens the page does not have leave the fill, never a throw", () => {
  assertEquals(paletteStrokeColor("blue", () => ""), `var(${fillToken("blue")})`);
  assertEquals(
    paletteStrokeColor("blue", () => "calc(1px)"),
    `var(${fillToken("blue")})`,
  );
});
