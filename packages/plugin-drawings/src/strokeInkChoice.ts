/**
 * @module
 * Which ink a palette-colored stroke draws in on the board's DOM card (#3026, #3404, #2051): the
 * palette color's own hue and saturation with its lightness moved only as far as it takes to stand
 * out from the board (`penInkColor`), a neutral taking whichever of its fill and ink stands out more,
 * the rule the canvas applies below the kit's zoom (`paletteInk` in the canvas's inkPaint.ts), so a
 * stroke is the same color either side of the 35% swap. The comparison is made on the tokens as the
 * page has them, so the theme and a board's own background both count. Pure, the page's tokens
 * handed in.
 */
import { penInkColor } from "@notorious/common";
import { isBoardColor } from "@notorious/model/blocks";
import { boardColorToken, boardInkToken } from "@notorious/ui";

/**
 * Reads a custom property by name, with its leading dashes, as the page has it.
 */
export type TokenReader = (name: string) => string;

/**
 * The CSS color a palette color's stroke is drawn in at `opacity`: its fill token or its ink token
 * when the color stands out as it is, else the color moved as `penInkColor` moves it, as `#rrggbb`.
 * Undefined for a color that is no palette color (a custom color, `auto`, none), which the card
 * draws as it is stored.
 */
export function paletteStrokeColor(
  color: string | undefined,
  read: TokenReader,
  opacity = 1,
): string | undefined {
  if (color === undefined || !isBoardColor(color)) return undefined;
  const fillToken = `--${boardColorToken(color)}`;
  const inkToken = `--${boardInkToken(color)}`;
  const fill = read(fillToken).trim();
  const ink = read(inkToken).trim();
  const drawn = penInkColor(fill, ink, read("--canvas").trim(), opacity);
  // The tokens themselves where the color is one of them, so the card follows a token that changes.
  if (drawn === fill) return `var(${fillToken})`;
  return drawn === ink ? `var(${inkToken})` : drawn;
}
