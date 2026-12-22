/**
 * @module
 * A stand-in for the frames plugin's drawing of a frame (#1544, ADR-0387) in this package's tests:
 * the scene's grips, name labels, capture, clipping, covers, line ends and stacking are the
 * canvas's, and the frame they are tested on is drawn by the frames plugin, which no package here
 * may import. The stand-in has the plugin drawing's grip (a 28 pixel band above the frame and 6
 * pixels either side of its border, none under 40 pixels wide), its name label (24 pixels, 4 in),
 * a click that never edits and an add tool that drags a box; it draws its region in the kit
 * Frame's colors and its outline on the minimap. The plugin's own drawing, and how it looks, is
 * tested in `packages/plugin-frames`. `frameStandInJoined.ts` joins it to the canvas's table of
 * drawings.
 */
import { FRAME } from "@notorious/model/blocks";
import {
  type BlockDrawing,
  drawBoxBorder,
  type Grip,
  type NameLabel,
  type SceneBlock,
  shapeLook,
  type ShapePen,
} from "../src/blocks/drawing.ts";
import type { SceneTheme } from "../src/sceneTheme.ts";

/**
 * The frame's band above it and either side of its border, as the plugin's drawing grips it.
 */
export const FRAME_NAME_BAND: Grip = Object.freeze({
  above: 28,
  below: 0,
  left: 0,
  right: 0,
  edge: 6,
  unit: "screen",
  minimumWidth: 40,
});

/**
 * The frame's name above it, as the plugin's drawing labels it.
 */
export const FRAME_NAME_LABEL: NameLabel = Object.freeze({
  band: 24,
  inset: 4,
  minimumWidth: 40,
  text(block: SceneBlock) {
    return block.title === ""
      ? { text: "Untitled frame", placeholder: true }
      : { text: block.title, placeholder: false };
  },
});

/**
 * The frame's look, in the kit Frame's colors.
 */
function frameLook(block: Pick<SceneBlock, "style">, theme: SceneTheme) {
  return shapeLook(FRAME, block.style, theme, {
    fill: theme.frameFill,
    border: theme.frameBorder,
    borderWidth: 1.5,
    radius: 16,
    foreground: theme.frameLabel,
    font: "sans",
    textSize: 14,
  });
}

/**
 * The stand-in drawing of a frame.
 */
export const FRAME_STAND_IN: BlockDrawing = Object.freeze({
  kind: "frame",
  grip: FRAME_NAME_BAND,
  nameLabel: FRAME_NAME_LABEL,
  clickEdits: false,
  addTool: Object.freeze({ cursor: "crosshair" }),
  drawShape(card: ShapePen, block: SceneBlock, height: number, theme: SceneTheme, far: boolean) {
    const look = frameLook(block, theme);
    if (look.fill !== null) {
      card.rect(0, 0, block.w, height);
      card.fill({ color: look.fill, alpha: look.fillAlpha });
    }
    drawBoxBorder(card, block.w, height, look, far);
  },
  mapLook: (block: Pick<SceneBlock, "style">, theme: SceneTheme) => ({
    color: frameLook(block, theme).border ?? theme.frameBorder,
    outline: true,
  }),
  textLook: () => ({ title: null, body: null }),
  originalSize: () => null,
});
