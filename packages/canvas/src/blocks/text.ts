/**
 * @module
 * How the canvas draws a text block (#171, ADR-0079): no card, only its text, in the theme's
 * foreground unless it names a color, at its own type size; far out, a bar in that color for each
 * line (textFarBars.ts), as other blocks are tiles. Its lines sit just inside its box and wrap at
 * its width when the width is fixed (textLayout.ts). A click on a selected text block edits it.
 */
import { resolveStyle, TEXT } from "@notorious/model/blocks";
import type { SceneTheme } from "../sceneTheme.ts";
import {
  type BlockDrawing,
  colorNumber,
  drawTextFarBars,
  type MapLook,
  type OwnLook,
  type SceneBlock,
  type ShapePen,
  styleFor,
  type TextLook,
  textStyle,
} from "./drawing.ts";

/**
 * The text block's own look in a theme: no fill or border, the theme's foreground, the sans
 * typeface at the default size.
 */
function ownLook(theme: SceneTheme): OwnLook {
  return {
    fill: theme.canvas,
    border: theme.canvas,
    borderWidth: 0,
    radius: 0,
    foreground: theme.groundInk ?? theme.cardForeground,
    font: "sans",
    textSize: 24,
  };
}

/**
 * The text block's drawing.
 */
export const TEXT_DRAWING: BlockDrawing = Object.freeze({
  kind: "textBlock",
  grip: null,
  nameLabel: null,
  clickEdits: true,
  addTool: Object.freeze({ cursor: "text" }),
  drawShape(
    card: ShapePen,
    block: SceneBlock,
    height: number,
    theme: SceneTheme,
    far: boolean,
  ): void {
    // Its background, when it has one (#1794), under its text at every distance.
    const set = styleFor(TEXT, block.style);
    const fill = colorNumber(set.fill, theme);
    if (fill !== undefined && fill !== null) {
      const alpha = set.fillOpacity === undefined ? 1 : Math.min(1, Math.max(0, set.fillOpacity));
      card.rect(0, 0, block.w, height).fill({ color: fill, alpha });
      if (far) return;
    }
    // Close up, the text is the whole drawing; far out, a bar in its color stands for each line.
    if (!far) return;
    const look = textStyle(TEXT, block.style, theme, ownLook(theme));
    const widthMode = resolveStyle(TEXT, styleFor(TEXT, block.style)).widthMode ?? "auto";
    drawTextFarBars(card, block, look, widthMode);
  },
  mapLook: (block: Pick<SceneBlock, "style">, theme: SceneTheme): MapLook => ({
    color: textStyle(TEXT, block.style, theme, ownLook(theme)).color,
    outline: false,
  }),
  textLook(block: SceneBlock, theme: SceneTheme): TextLook {
    const style = textStyle(TEXT, block.style, theme, ownLook(theme));
    const widthMode = resolveStyle(TEXT, styleFor(TEXT, block.style)).widthMode ?? "auto";
    return { title: null, body: style, free: { widthMode } };
  },
  originalSize: () => null,
});
