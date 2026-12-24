/**
 * @module
 * @notorious/canvas/plugin: the canvas's side of a block kind a plugin package owns (ADR-0364
 * addendum). A plugin that draws a block imports the canvas only from here: the shape of a kind's
 * drawing (`BlockDrawing`) and the types a drawing is handed, the block as the scene keeps it, the
 * pen it draws its shape with, its text and minimap looks and the scene's theme. A drawing is
 * data and pure functions; the page's composition hands it to the canvas's table of drawings
 * (`joinBlockDrawings`) once, before the first frame, so drawing a frame looks up nothing new.
 *
 * What a kind's author checks the drawing against is here too: the rules the scene reads from a
 * definition and a drawing (`rulesOf`), the image export that paints a block by its kind's drawing
 * (`paintBlock`), and the theme the canvas draws in before the page's is read (`FALLBACK_THEME`).
 * A card kind that draws text (the sticky and the shape, #1544) builds its looks with the shared
 * card helpers here: its outline (`drawCardShape`, `shapeLook`, `cardMapLook`), its style
 * (`styleFor`, `textStyle`) and its text fitted to its room (`fitText`, `textAtSize`, `fontOf`,
 * `fontWidths`, `TEXT_LEADING`, on the ladder `FIT_SIZES` with `FIT_SLACK` to spare), the dashes
 * along a border (`marksAlong`, `drawMarks`), and a row of tag chips keeps to `CHIP_ROW` and
 * `CHIP_INSET`, as the shared readers place it.
 *
 * Nothing here reaches the scene, its camera or its input.
 */
export { characterWidth, fitLineToWidth } from "./src/fitLine.ts";
export { glyphDrop, pixiFontBox } from "./src/lineBox.ts";
export {
  type BlockDrawing,
  type CharacterWidth,
  drawMarks,
  fitText,
  fontOf,
  fontWidths,
  type Grip,
  type HeaderActionKind,
  type MapLook,
  marksAlong,
  type NameLabel,
  type OutlineRing,
  type PenPaint,
  type PenStroke,
  type PicturePlace,
  type SceneBlock,
  type ShapePen,
  styleFor,
  TEXT_LEADING,
  textAtSize,
  type TextFit,
  type TextLook,
  type ThemeFonts,
} from "./src/blocks/drawing.ts";
// The card drawing a kind shares with the cards the canvas draws itself (the tables, stickies and
// shapes plugins).
export {
  CARD_PADDING,
  cardMapLook,
  drawBoxBorder,
  drawCardShape,
  markMapLook,
  type OwnLook,
  plainName,
  type ScenePicture,
  shapeLook,
  textStyle,
} from "./src/blocks/drawing.ts";
// The one block header a plugin's kind draws through (design specification §3, blockHeaders.ts).
export { HEADER_GRIP, headerLabel } from "./src/blocks/drawing.ts";
export { canvasWords } from "./src/canvasWords.ts";
export { HEADER_BAND, HEADER_HIDE_WIDTH } from "./src/blockHeaders.ts";
// The kit skeleton's pills, for a kind whose content the page draws (a diagram), as a pointed block's bars.
export { drawNodeBars } from "./src/pointedBars.ts";
export { CHIP_INSET, CHIP_ROW } from "./src/tagChips.ts";
export { FIT_SIZES, FIT_SLACK, type FitRange } from "./src/textFit.ts";
export { type BlockRules, rulesOf } from "./src/blocks/rules.ts";
// The freehand outline and the ink a drawing is painted in, which the scene's live line under the
// pen shares with the drawings plugin's drawing (ADR-0390).
export {
  type FreehandLine,
  freehandOutline,
  type FreehandPoint,
  measuredPressure,
} from "./src/freehand.ts";
export { strokePaint } from "./src/inkPaint.ts";
export { type ImageContext, paintBlock } from "./src/selectionImage.ts";
export { type SceneTheme, type StickyPaper } from "./src/sceneTheme.ts";
export { FALLBACK_STICKY_PAPER, FALLBACK_THEME } from "./src/sceneThemeFallback.ts";
// A paper kind's lift (ADR-0442): the sticky's drawing hands it to the sprite.
export type { PaperLift } from "./src/paperLift.ts";
// What the images plugin's drawing reads a decoded picture and its placeholder's look as (ADR-0388).
export type { PictureBitmap, ShapeLook } from "./src/blocks/drawing.ts";
