/**
 * @module
 * The ink a drawing is painted in (#167, ADR-0106): its color, the theme's foreground for `auto`,
 * and its tool's opacity, opaque for the pen and at 35 percent for the highlighter. The scene's
 * live line under the pen paints with it as it is drawn, and so do the drawings plugin's drawing
 * and its minimap look once it is let go (ADR-0390), so a line looks the same before and after
 * the release. It stays the canvas's since the pen's live line is the scene's own input.
 */
import { colorToHex, hexToColor, penInkColor } from "@notorious/common";
import { strokeInk } from "@notorious/model/blocks";
import { colorNumber } from "./blocks/styleLook.ts";
import type { SceneBlock } from "./blocks/drawing.ts";
import type { SceneTheme } from "./sceneTheme.ts";

/**
 * The ink a stroke is drawn in: its color, the theme's foreground for `auto`, and its tool's
 * opacity. A palette color is an ink, never a block's fill (parity_16): it keeps its own hue in
 * both themes and stands out on the board (`penInkColor`), so "Blue" draws blue and only the
 * neutrals, "White" in the dark theme among them, adapt to the theme.
 */
export function strokePaint(
  block: Pick<SceneBlock, "style">,
  theme: SceneTheme,
): { readonly color: number; readonly alpha: number } {
  const alpha = strokeInk(block).opacity;
  const color = paletteInk(block.style.border, theme, alpha) ??
    colorNumber(block.style.border, theme) ?? theme.groundInk ?? theme.cardForeground;
  return { color, alpha };
}

/**
 * A palette color drawn as an ink on the board in `theme`, at `opacity`: its own hue and saturation,
 * its lightness moved as far as it takes to stand out from the board (`penInkColor`); undefined for
 * anything that is no palette color.
 */
export function paletteInk(
  color: string | undefined,
  theme: SceneTheme,
  opacity = 1,
): number | undefined {
  const swatch = color === undefined ? undefined : theme.palette.get(color);
  if (swatch === undefined) return undefined;
  const board = colorToHex(theme.canvas);
  return hexToColor(penInkColor(colorToHex(swatch.fill), colorToHex(swatch.ink), board, opacity));
}
