/**
 * @module
 * How the canvas draws a frame: a filled region with its name above it, where it is grabbed,
 * since its inside is board. The name is the one block header every named kind shows (design
 * specification §3, `blockHeaders.ts`): the pill 32 pixels high and 8 above the frame at every
 * zoom, its icon then its name, and a press in that 40 pixel band takes the frame, as does a press
 * within 6 pixels of its border (#174). A frame under 32 pixels wide on screen shows no header and
 * has no band, but its border still takes it. A click on a selected frame selects it and edits nothing,
 * and it has no original size, as the reference whiteboard does not scale frames. Its add tool
 * draws a new frame at the dragged size (#58). The frames plugin hands it to the canvas (#1544,
 * ADR-0387); what the canvas does with what a frame holds (clipping it, covering it, the frame a
 * dragged block joins) reads the frame's stored fields, not this drawing, and is the canvas's.
 */
import { FRAME } from "@notorious/model/blocks";
import { translate } from "./framesWords.ts";
import {
  type BlockDrawing,
  drawBoxBorder,
  type Grip,
  HEADER_BAND,
  HEADER_GRIP,
  HEADER_HIDE_WIDTH,
  type HeaderActionKind,
  type MapLook,
  type NameLabel,
  type SceneBlock,
  type SceneTheme,
  shapeLook,
  type ShapePen,
  type TextLook,
} from "@notorious/canvas/plugin";

/**
 * The narrowest a frame may be on screen, in pixels, to show its name and be taken by its band.
 */
export const FRAME_NAME_MINIMUM_WIDTH = HEADER_HIDE_WIDTH;

/**
 * How far either side of a frame's border a press takes the frame, in screen pixels.
 */
export const FRAME_BORDER_BAND = 6;

/**
 * Where a press takes a frame: its header's band above it, 40 screen pixels at every zoom, and
 * FRAME_BORDER_BAND pixels either side of its border.
 */
export const FRAME_NAME_BAND: Grip = Object.freeze({ ...HEADER_GRIP, edge: FRAME_BORDER_BAND });

/**
 * The radius of a frame's corners, in board units, at every level of detail: the kit's `radius-md`
 * (8), where it was 16 close up and square far out, so the corners never jump as the zoom crosses a
 * level (#1791).
 */
export const FRAME_RADIUS = 8;

/**
 * The width of a frame's border, in board units: the 1 its definition declares, on the canvas, the
 * card and export alike.
 */
export const FRAME_BORDER_WIDTH = 1;

/**
 * The size the look is asked for a frame's text in; a frame draws no text of its own (its name is
 * the header's), so only the look's other fields are read.
 */
const FRAME_TEXT_SIZE = 14;

/**
 * The largest the cover's eye mark is, in board units, so it reads at every zoom without filling a
 * large frame.
 */
export const COVER_MARK_LARGEST = 96;

/**
 * Where an image of the board paints a frame's name: the band 24 high and 4 in that a frame always
 * painted, before it had a header.
 */
const PICTURE_NAME = Object.freeze({ band: 24, inset: 4 });

/**
 * A frame's name above it, as its block header: the header's band, the icon its interaction row
 * names, and its name or the placeholder.
 */
export const FRAME_NAME_LABEL: NameLabel = Object.freeze({
  band: HEADER_BAND,
  inset: 0,
  minimumWidth: FRAME_NAME_MINIMUM_WIDTH,
  icon: FRAME.interaction.header?.icon ?? "frame",
  // A frame folds, so its action pill holds the chevron, then More.
  actions: Object.freeze(["fold", "more"] satisfies HeaderActionKind[]),
  // A picture of the board keeps the name band it always painted (24 high, 4 in).
  picture: PICTURE_NAME,
  text(block: SceneBlock) {
    return block.title === ""
      ? { text: translate("frame.untitled"), placeholder: true }
      : { text: block.title, placeholder: false };
  },
});

/**
 * No text inside a frame: its name is drawn by the name label, at one size on screen.
 */
const NO_TEXT: TextLook = Object.freeze({ title: null, body: null });

/**
 * The cover's mark (#128): an eye struck through, in the frame's label color, in the middle of
 * the frame, a fifth of its smaller side across and never over 96 board units, so it reads at
 * every zoom; the kit card writes "Content hidden" under it close up.
 */
export function drawHiddenMark(card: ShapePen, w: number, h: number, theme: SceneTheme): void {
  const size = Math.min(COVER_MARK_LARGEST, Math.min(w, h) / 5);
  if (!(size > 0)) return;
  const x = w / 2, y = h / 2;
  const line = Math.max(1, size / 12);
  card.ellipse(x, y, size / 2, size / 3.4);
  card.stroke({ width: line, color: theme.frameLabel });
  card.circle(x, y, size / 8);
  card.fill({ color: theme.frameLabel });
  card.moveTo(x - size / 2, y + size / 2.6).lineTo(x + size / 2, y - size / 2.6);
  card.stroke({ width: line, color: theme.frameLabel });
}

/**
 * The frame's drawing.
 */
export const FRAME_DRAWING: BlockDrawing = Object.freeze({
  kind: "frame",
  // Its selection line follows its rounded corners (ADR-0418).
  selectionRadius: FRAME_RADIUS,
  grip: FRAME_NAME_BAND,
  nameLabel: FRAME_NAME_LABEL,
  clickEdits: false,
  addTool: Object.freeze({ cursor: "crosshair" }),
  drawShape(
    card: ShapePen,
    block: SceneBlock,
    height: number,
    theme: SceneTheme,
    far: boolean,
  ): void {
    // Filled in the kit Frame's region color, or its own fill, with a hairline, as the kit draws
    // it; the corners are as round far out as close up.
    const look = shapeLook(FRAME, block.style, theme, {
      fill: theme.frameFill,
      border: theme.frameBorder,
      borderWidth: FRAME_BORDER_WIDTH,
      radius: FRAME_RADIUS,
      foreground: theme.frameLabel,
      font: "sans",
      textSize: FRAME_TEXT_SIZE,
    });
    const region = () => card.roundRect(0, 0, block.w, height, look.radius);
    // A frame hiding its contents is a cover: its region color under any fill, so it is opaque.
    // The region is traced once for each fill: a path traced twice before one fill would be
    // filled twice, drawing a fill at half opacity as three quarters (#215).
    if (block.contentHidden === true) {
      region();
      card.fill({ color: theme.frameFill });
    }
    if (look.fill !== null) {
      region();
      card.fill({ color: look.fill, alpha: look.fillAlpha });
    }
    // Its border, solid, dashed or dotted, inside the region (#216).
    // A solid border is as round far out as close up; a dashed or dotted one stays a plain stroke
    // far out, where its marks would only cost the GPU.
    drawBoxBorder(card, block.w, height, look, far && look.borderStyle !== "solid");
    if (block.contentHidden === true) drawHiddenMark(card, block.w, height, theme);
  },
  mapLook: (block: Pick<SceneBlock, "style">, theme: SceneTheme): MapLook => ({
    color: shapeLook(FRAME, block.style, theme, {
      fill: theme.frameFill,
      border: theme.frameBorder,
      borderWidth: FRAME_BORDER_WIDTH,
      radius: FRAME_RADIUS,
      foreground: theme.frameLabel,
      font: "sans",
      textSize: FRAME_TEXT_SIZE,
    }).border ?? theme.frameBorder,
    outline: true,
  }),
  textLook(): TextLook {
    return NO_TEXT;
  },
  originalSize: () => null,
});
