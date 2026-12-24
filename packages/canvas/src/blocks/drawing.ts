/**
 * @module
 * The contract a kind's drawing meets in the canvas: how Pixi draws the kind's shape, where its
 * title and text go far out, where it is grabbed outside its rectangle and whether a click on
 * it, when selected, edits it. Every other gesture rule is derived from the kind's definition
 * (rules.ts), so a drawing never disagrees with the model. The fallback draws a kind this build
 * does not know, which only a broken or hostile page bridge can send
 * (docs/architecture/block-modules.md).
 */
import {
  type BlockDefinition,
  type BlockKind,
  borderInset,
  foldedTitle,
  type Size,
  type TextAlign,
} from "@notorious/model/blocks";
import type { HeaderTone } from "@notorious/model/blocks";
import { type BorderMarks, borderMarks } from "./borderDashes.ts";
import type { ShapeLook, TextStyle } from "./styleLook.ts";
import type { SceneBlock } from "../blockSprite/spriteTypes.ts";
import type { LinkPreview } from "../linkLook.ts";
import type { LineResult } from "../noteLayout.ts";
import type { PaperLift } from "../paperLift.ts";
import type { PictureBitmap } from "../pictureLook.ts";
import type { SceneTheme } from "../sceneTheme.ts";
import type { TextFit } from "../textFit.ts";

export type { SceneBlock } from "../blockSprite/spriteTypes.ts";
export { type LinkPreview, plainName, type PreviewRect, type SceneLink } from "../linkLook.ts";
// The one block header a kind with a header row draws through (design specification §3).
export { HEADER_GRIP, headerLabel } from "../blockHeaders.ts";
export {
  LOADING_PICTURE,
  PICTURE_COPY_SIDE,
  type PictureBitmap,
  type PictureState,
  type ScenePicture,
} from "../pictureLook.ts";
export {
  type BorderMarks,
  borderMarks,
  KEPT_BORDERS,
  marksAlong,
  MAX_BORDER_MARKS,
} from "./borderDashes.ts";
export { type CharacterWidth, fitText, textAtSize, type TextFit } from "../textFit.ts";
export { fontWidths } from "../fontWidths.ts";
// A note's Markdown as its lines are drawn (#1742).
export { noteMarkdownView } from "../noteMarkdownView.ts";
export { TEXT_LEADING } from "../textLayout.ts";
export {
  type FreehandLine,
  freehandOutline,
  type FreehandPoint,
  measuredPressure,
} from "../freehand.ts";
export {
  colorNumber,
  fontOf,
  inkOn,
  type OwnLook,
  type ShapeLook,
  shapeLook,
  styleFor,
  type TextStyle,
  textStyle,
  type ThemeFonts,
} from "./styleLook.ts";

/**
 * The space inside a card's edge, in board units, where its title and lines start: the kit's
 * `card-padding-board` (16), the same value the kit's card pads its body by (#1838).
 */
export const CARD_PADDING = 16;

/**
 * Where a card's lines sit inside its box, in board units: the inline start, the top of the first
 * line and the room kept under the last. A kind that sets none gets the card padding on the sides
 * and the top and half of it under (`CARD_BODY_INSET`).
 */
export interface BodyInset {
  readonly x: number;
  readonly top: number;
  readonly bottom: number;
  /**
   * True when each line's glyphs sit in the middle of its row, as the kit's card sets them with
   * `line-height`; left out, they start at the row's top.
   */
  readonly halfLeading?: boolean;
}

/**
 * The inset of a card that sets none.
 */
export const CARD_BODY_INSET: BodyInset = Object.freeze({
  x: CARD_PADDING,
  top: CARD_PADDING,
  bottom: CARD_PADDING / 2,
});

/**
 * A band outside the block's rectangle that grabs it, from each edge (a frame's name band is 28
 * screen pixels above it), and a band along the rectangle's edge itself (a frame's border).
 * Data, so hit testing allocates nothing.
 */
export interface Grip {
  readonly above: number;
  readonly below: number;
  readonly left: number;
  readonly right: number;
  /**
   * How far each side of the rectangle's edge a press still takes the block, in and out, or 0
   * for none: a frame's border is taken within 6 screen pixels of its edge, as the reference
   * whiteboard selects a frame by its border. The edge band is there at every width on screen, so a
   * frame too narrow for its name can still be taken.
   */
  readonly edge: number;
  /**
   * What the sides are measured in: board units, which grow and shrink with the zoom, or screen
   * pixels, which stay the same at every zoom (a band that follows a name drawn at one size).
   */
  readonly unit: "board" | "screen";
  /**
   * The narrowest the block may be on screen, in pixels, for the band to be there: a frame too
   * narrow to show its name has no band. 0 for always.
   */
  readonly minimumWidth: number;
}

/**
 * A name drawn in a band above the block at the same size on screen at every zoom, as the reference
 * whiteboard and a design tool draw a frame's name: the scene draws it over the board
 * (nameLabels.ts), never wider than the block, ending in an ellipsis when it does not fit.
 */
export interface NameLabel {
  /**
   * The band's height above the block, in screen pixels: a line of the kit's `text-label` type
   * and the gap under it.
   */
  readonly band: number;
  /**
   * How far the name starts from the block's left edge, in screen pixels.
   */
  readonly inset: number;
  /**
   * The narrowest the block may be on screen, in pixels, for its name to be drawn.
   */
  readonly minimumWidth: number;
  /**
   * The name the block shows, and whether it is the placeholder for a block with none.
   */
  text(block: SceneBlock): { readonly text: string; readonly placeholder: boolean };
  /**
   * The kit icon of a block header (design specification §3, `blockHeaders.ts`): with one, the
   * name is drawn as the header's name pill, the icon then the title, hugging its content; left
   * out, as a plain band of text as wide as the block (a frame's name, until it moves onto the
   * header).
   */
  readonly icon?: string;
  /**
   * Whether the header shows while its block is neither selected nor under the pointer; left out,
   * it does (ADR-0455). A picture's and a group's does not.
   */
  readonly atRest?: boolean;
  /**
   * The tone of a header's icon at rest and under the pointer (`tone-<tone>-fg`), as the kind's
   * header row names it; left out, the icon is muted and then `foreground`.
   */
  readonly tone?: HeaderTone;
  /**
   * Where an image of the board paints a header's name above its block, in board units at 100%:
   * a frame keeps its name band in pictures (24 high, 4 in), as before it had a header. Left out,
   * an image paints no header.
   */
  readonly picture?: { readonly band: number; readonly inset: number };
  /**
   * The buttons of a header's action pill (design specification §3.1), shown while the block is
   * selected or under the pointer: the fold chevron for a kind that folds, then More.
   */
  readonly actions?: readonly HeaderActionKind[];
  /**
   * The kind's own buttons for `block`, drawn before the chevron and More: a link card's Open,
   * for one. Left out, the header has only the shared buttons.
   */
  buttons?(block: SceneBlock): readonly HeaderButton[];
  /**
   * A mark drawn in place of the icon for `block`: a link's site initial, until its favicon
   * comes. Only its first letter or digit is drawn; empty, or none, draws the icon.
   */
  mark?(block: SceneBlock): string;
  /**
   * The summary a full header shows after its title, in the header's summary slot (design
   * specification §3.4): a note's "Total 1,240.00". `total` is the block's Total when its Solve
   * worker worked one out. Empty, or none, draws no summary and no gap.
   */
  summary?(block: SceneBlock, total: string | undefined): string;
}

/**
 * A button of a block header's action pill: the fold chevron, or More, which opens the block's
 * menu.
 */
export type HeaderActionKind = "fold" | "more";

/**
 * A kind's own button in its header's action pill (design specification §3.1, the kind's
 * action): its id, its kit icon, its words for a screen reader, and the registered command it
 * runs with its input, so an agent reaches the same action as a tool.
 */
export interface HeaderButton {
  readonly id: string;
  readonly icon: string;
  readonly label: string;
  readonly command: string;
  readonly input: unknown;
}

/**
 * Where a block's title and text go in the far drawing, in which colors, typefaces and sizes,
 * and how its lines sit in it.
 */
export interface TextLook {
  /**
   * The title's text, its place from the block's top left corner, its color and opacity, its
   * typeface and size, and where it sits across, or null for no title.
   */
  readonly title: {
    readonly text: string;
    readonly x: number;
    readonly y: number;
    readonly fill: number;
    readonly alpha: number;
    readonly fontFamily: string;
    readonly fontSize: number;
    readonly align: TextAlign;
    /**
     * The weight of its type on the GPU, semibold when left out; a sticky's author line is
     * regular (#206).
     */
    readonly fontWeight?: "400" | "600";
  } | null;
  /**
   * How the body's lines are drawn, or null when the kind draws no body.
   */
  readonly body: TextStyle | null;
  /**
   * Where a card's lines sit inside its box, for a kind whose kit card pads its body differently
   * from `CARD_BODY_INSET` (a note's, #1838). Left out, the default.
   */
  readonly inset?: BodyInset;
  /**
   * The block as its lines are drawn, for a kind whose text is read before it is laid out: a
   * note's Markdown, its markers out and its marks and list lines in their place (#1742). The
   * block's own text is never changed.
   */
  readonly view?: (block: SceneBlock, results: readonly LineResult[]) => SceneBlock;
  /**
   * Set for text with no card round it (a text block, ADR-0079): its lines sit just inside its
   * box and wrap at its width when the width is fixed (textLayout.ts). Left out, the lines are a
   * card's, inside its padding, each cut to fit.
   */
  readonly free?: { readonly widthMode: "auto" | "fixed" };
  /**
   * Set for text fitted inside the block's box (a sticky, #106): the lines and the size they
   * were fitted at, `inset` in from each side, placed down the box as the body's vertical
   * alignment says; text that does not fit fades out over its last line.
   */
  readonly fitted?: {
    readonly fit: TextFit & { readonly text: string };
    readonly inset: number;
  };
  /**
   * The box inside the block its lines are laid out in, in board units from its top left corner:
   * a shape's text box, inside its outline (#53). The whole block when left out.
   */
  readonly box?: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
}

/**
 * Where a block's picture goes at the middle level of detail, in board units from its top left
 * corner, how opaque it is, and what it shows: a board link's preview (ADR-0072), painted into a
 * texture every card showing that board shares, or an image's decoded picture (ADR-0117). The
 * sprite crops it to the place's shape and never stretches it, and mirrors it left to right with
 * `flipX` and top to bottom with `flipY` (ADR-0218) within the same place.
 */
export type PicturePlace =
  & {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
    readonly alpha: number;
    readonly flipX?: boolean;
    readonly flipY?: boolean;
  }
  & (
    | { readonly preview: LinkPreview; readonly bitmap?: never }
    | {
      readonly bitmap: PictureBitmap;
      readonly preview?: never;
      /**
       * The part of the picture shown, as shares of its width and height (an image's crop,
       * ADR-0124); the whole picture when left out.
       */
      readonly part?: {
        readonly x: number;
        readonly y: number;
        readonly w: number;
        readonly h: number;
      };
      /**
       * The radius the picture's corners are rounded to, in board units (an image's corner
       * radius less its border, ADR-0124); square when left out or 0.
       */
      readonly radius?: number;
    }
  );

/**
 * A solid fill or stroke color as a pen takes it: 0xRRGGBB and its opacity.
 */
export interface PenPaint {
  readonly color: number;
  readonly alpha?: number;
}

/**
 * A stroke as a pen takes it: its color, its width in board units and its ends.
 */
export interface PenStroke extends PenPaint {
  readonly width: number;
  readonly cap?: "butt" | "round" | "square";
}

/**
 * What a kind's shape is drawn with: the Pixi `Graphics` calls the drawings use, so the same
 * drawing paints a block on the GPU and into a 2D canvas for an image of the selection (#197,
 * ADR-0098). A shape call starts a path, or adds to the one being drawn; a fill or a stroke paints
 * the path, and the next shape starts a new one.
 */
export interface ShapePen {
  rect(x: number, y: number, w: number, h: number): ShapePen;
  roundRect(x: number, y: number, w: number, h: number, radius?: number): ShapePen;
  circle(x: number, y: number, radius: number): ShapePen;
  ellipse(x: number, y: number, radiusX: number, radiusY: number): ShapePen;
  poly(points: number[], close?: boolean): ShapePen;
  moveTo(x: number, y: number): ShapePen;
  lineTo(x: number, y: number): ShapePen;
  fill(style: PenPaint): ShapePen;
  stroke(style: PenStroke): ShapePen;
}

/**
 * Where a kind's selection line sits (ADR-0418): on its edge, or outside it.
 */
export type SelectionOffset = "inset" | "outset";

/**
 * A block's true edge for the lines round it (#1825): the polygon as flat x, y pairs in the
 * block's own coordinates, 0 to its width and 0 to its height. `thin` is true for a drawing whose
 * ink is a line, so its hover line sits `selection-offset-outset` outside it, as its selection
 * line does, and never on the ink itself.
 */
export interface OutlineRing {
  readonly points: readonly number[];
  readonly thin: boolean;
}

/**
 * One kind's drawing on the GPU. `drawShape` uses solid fills and strokes on the Graphics it
 * is given and nothing else: no gradient or texture fill, filter, mask, blend mode,
 * `cacheAsTexture` or added display object, so 10,000 tiles stay in a few batches. It is called
 * only with a finite width and height above zero, and only when the block's drawing changed.
 */
export interface BlockDrawing {
  /**
   * The kind, or null for the fallback that draws a name this build does not know.
   */
  readonly kind: BlockKind | null;
  /**
   * The band outside the block that grabs it, or null for none.
   */
  readonly grip: Grip | null;
  /**
   * The name drawn in a band above the block at one size on screen, or null for none.
   */
  readonly nameLabel: NameLabel | null;
  /**
   * Whether a click on the block, when it is the only one selected, starts editing.
   */
  readonly clickEdits: boolean;
  /**
   * Whether the card layer draws the kit's collapse chevron on the block's own header row, so a
   * press there collapses or expands it (#777, `collapseToggle.ts`); left out, it has none. Only a
   * kind not yet on the block header has one (the table's, #1507): `true` shows it while the block
   * is collapsed or selected, `"folded"` only while it is collapsed.
   */
  readonly collapseToggle?: boolean | "folded";
  /**
   * Where the overlay draws the block's selection line (ADR-0418, #1807): `"outset"` sets it
   * `selection-offset-outset` outside the block's edge, as the reference whiteboard draws a
   * sticky's, a shape's, a picture's and a drawing's; `"inset"`, the default when left out, on the
   * block's own edge, as a card's border turns blue. The one thing a kind says about its selection:
   * the overlay draws every kind's line, hover and handles from the shared selection look.
   */
  readonly selectionOffset?: SelectionOffset;
  /**
   * The radius of the block's corners in board units, which its selection and hover lines follow
   * (ADR-0418); left out, square corners.
   */
  readonly selectionRadius?: number;
  /**
   * Whether this block keeps its proportions when resized, which makes its handles the corners of
   * an image's (#182, ADR-0270): a link card shown as an embed. Left out, the kind's own rule.
   */
  keepsRatio?(block: SceneBlock): boolean;
  /**
   * Whether the card layer draws a play glyph on this block, so a press on it plays it (#182,
   * ADR-0270, `playGlyph.ts`): a link card shown as an embed. Left out, it has none.
   */
  playGlyph?(block: SceneBlock): boolean;
  /**
   * The lift the block casts on the board as paper (a sticky, fiveStars 54): one soft shadow
   * under it, drawn by the sprite as a shared pre-blurred texture, never by `drawShape`; a far
   * tile casts none. Left out, or null, the block sits flat.
   */
  lift?(block: SceneBlock, theme: SceneTheme): PaperLift | null;
  /**
   * Draws the block's shape into `card`, `height` tall: a plain tile when `far`, otherwise
   * its outline and fill.
   */
  drawShape(
    card: ShapePen,
    block: SceneBlock,
    height: number,
    theme: SceneTheme,
    far: boolean,
  ): void;
  /**
   * Where the block's title and lines go and their colors.
   */
  textLook(block: SceneBlock, theme: SceneTheme): TextLook;
  /**
   * The size "Scale to original size" brings the block back to, or null when the kind offers
   * none (a frame, as in the reference whiteboard, and a kind this build does not know). It
   * allocates one object and throws nothing, whatever the block's size.
   */
  originalSize(block: SceneBlock): Size | null;
  /**
   * How the block shows on the minimap (#141, ADR-0094): its color, and whether it is drawn as an
   * outline under the cards (a frame) rather than a tile.
   */
  mapLook(block: Pick<SceneBlock, "style">, theme: SceneTheme): MapLook;
  /**
   * The picture the block shows beside its shape, `height` tall, when it is not drawn as a far
   * tile, or null for none: a board link's preview, painted once into a texture shared by every
   * card showing it. A kind with no picture leaves it out.
   */
  picture?(block: SceneBlock, height: number, theme?: SceneTheme): PicturePlace | null;
  /**
   * The other pictures the block shows over its shape, `height` tall, when it is not drawn as a
   * far tile: a table's row covers in the cards layout (#1411), each cut to its place. A kind
   * with none leaves it out.
   */
  pictures?(block: SceneBlock, height: number): readonly PicturePlace[];
  /**
   * Whether a board point inside the block's rectangle hits the block: inside a shape's outline
   * or within `reach` board units of its edge, so a press in an oval's empty corner falls through
   * to what is under it (#53). Left out, the whole rectangle hits.
   */
  hits?(block: SceneBlock, at: { readonly x: number; readonly y: number }, reach: number): boolean;
  /**
   * The block's edge when it is not its box (#1825): an oval's, a rhombus's, a stroke's, as one
   * closed polygon in the block's own coordinates, so the hover line, the selection line and the
   * find ring follow it. Made once for the block's size and kept, so the same object comes back
   * until the block changes. Null, or left out, when the edge is the box or the box with rounded
   * corners (`selectionRadius`), which the rectangle's line already follows.
   */
  outlineRing?(block: SceneBlock): OutlineRing | null;
  /**
   * The word of the status chip the block carries while it is selected, drawn on the overlay inside
   * its bottom start corner (#1898, blocks K12): an image with no alt text says "Alt". Null or
   * left out for none.
   */
  statusChip?(block: SceneBlock): string | null;
  /**
   * The kind's add tool's cursor over the board, when it is not the crosshair: a text block's
   * text cursor. What a drag with the tool draws is the kind's interaction row's (`drawToAdd`,
   * ADR-0417), never the drawing's.
   */
  readonly addTool?: { readonly cursor: string };
}

/**
 * How a block shows on the minimap: a tile in `color`, or an outline in it. An outline is drawn
 * under the cards, as a frame is, unless `over` is set: a block with no body of its own, a pen
 * drawing or a block of text, is a light outline of its box drawn over the cards, so it never
 * hides what it is drawn on (#4115).
 */
export interface MapLook {
  readonly color: number;
  readonly outline: boolean;
  readonly over?: boolean;
}

/**
 * How a block with no body of its own shows on the minimap (#4115): a pen drawing is mostly the
 * empty space inside its box, and a block of text is a few lines of ink, so neither is a tile. Each
 * is the outline of its box in the border gray, drawn over the cards, which holds its place and
 * size and covers nothing, in light and in dark. A box under a few pixels is a small mark in the
 * same gray.
 */
export function markMapLook(theme: SceneTheme): MapLook {
  return { color: theme.border, outline: true, over: true };
}

/**
 * A card's tile on the minimap: its fill, or its border where it has no fill or keeps the card
 * color, which would not show on the map's glass.
 */
export function cardMapLook(look: ShapeLook, theme: SceneTheme): MapLook {
  const plain = look.fill === null || look.fill === theme.card;
  return { color: plain ? look.border ?? theme.border : look.fill ?? theme.border, outline: false };
}

/**
 * What a drag with a kind's add tool draws: a width, the block's height following its text (a
 * text block, #171), or a box, its width and height both (a shape and a frame, #58), or a line
 * freehand under the pen, every press to release one drawing (a stroke, #167).
 */
export type AddDrag = "width" | "box" | "box-ratio" | "ink";

/**
 * No text, for a kind that draws none.
 */
const NO_TEXT: TextLook = Object.freeze({ title: null, body: null });

/**
 * The drawing of a kind this build does not know: an outline, no text, no grip, never edited by
 * a click. It is selectable and draggable like a card, with no handles (rules.ts).
 */
export const FALLBACK_DRAWING: BlockDrawing = Object.freeze({
  kind: null,
  grip: null,
  nameLabel: null,
  clickEdits: false,
  drawShape(card: ShapePen, block: SceneBlock, height: number, theme: SceneTheme): void {
    card.rect(0, 0, block.w, height).stroke({ width: 1, color: theme.border });
  },
  textLook(): TextLook {
    return NO_TEXT;
  },
  originalSize: () => null,
  mapLook: (_block: Pick<SceneBlock, "style">, theme: SceneTheme): MapLook => ({
    color: theme.border,
    outline: false,
  }),
});

/**
 * A box's border as its look says, inside the box `w` by `h` (#216): solid as one rounded stroke,
 * dashed or dotted as marks along the same inset edge; far out always solid and square, where a
 * dash would be under a pixel. Nothing for no border or one 0 wide.
 */
export function drawBoxBorder(
  card: ShapePen,
  w: number,
  h: number,
  look: ShapeLook,
  far: boolean,
): void {
  if (look.border === null || !(look.borderWidth > 0)) return;
  const inset = borderInset(look.borderWidth, w, h);
  const inner = { w: w - inset * 2, h: h - inset * 2, radius: Math.max(0, look.radius - inset) };
  const paint = { color: look.border, alpha: look.borderAlpha, width: look.borderWidth };
  if (far) {
    card.rect(inset, inset, inner.w, inner.h).stroke(paint);
    return;
  }
  if (look.borderStyle === "solid") {
    card.roundRect(inset, inset, inner.w, inner.h, inner.radius).stroke(paint);
    return;
  }
  const marks = borderMarks(inner.w, inner.h, inner.radius, look.borderWidth, look.borderStyle);
  drawMarks(card, marks, paint, inset);
}

/**
 * A card's shape as its look says: a plain tile far out, where corners and borders would only
 * cost the GPU at a few pixels on screen; otherwise a rounded card in its fill with its border,
 * solid, dashed or dotted, inside its bounds. A block with no style is drawn as before styles: a
 * rounded path filled, then a 1 unit hairline just inside it.
 */
export function drawCardShape(
  card: ShapePen,
  block: SceneBlock,
  height: number,
  look: ShapeLook,
  far: boolean,
): void {
  if (far) {
    // A tile in the fill, or in the border's color when there is no fill, so it still shows.
    const tile = look.fill ?? look.border;
    const alpha = look.fill === null ? look.borderAlpha : look.fillAlpha;
    if (tile !== null) card.rect(0, 0, block.w, height).fill({ color: tile, alpha });
    return;
  }
  // The fill's path and the border's are traced each for what draws it, so neither adds to the
  // other: a path traced twice before one fill is filled twice.
  if (look.fill !== null) {
    card.roundRect(0, 0, block.w, height, look.radius).fill({
      color: look.fill,
      alpha: look.fillAlpha,
    });
  }
  drawBoxBorder(card, block.w, height, look, false);
}

/**
 * A dashed border's segments as one stroke, or a dotted one's dots as one fill, each moved
 * `offset` right and down (marks worked out for a box inset in its block).
 */
export function drawMarks(
  card: ShapePen,
  marks: BorderMarks,
  paint: { readonly color: number; readonly alpha: number; readonly width: number },
  offset = 0,
): void {
  const values = marks.values;
  if (values.length === 0) return;
  const at = (index: number) => (values[index] ?? 0) + offset;
  if (marks.style === "dotted") {
    for (let index = 0; index + 1 < values.length; index += 2) {
      card.circle(at(index), at(index + 1), marks.dotRadius);
    }
    card.fill({ color: paint.color, alpha: paint.alpha });
    return;
  }
  for (let index = 0; index + 3 < values.length; index += 4) {
    card.moveTo(at(index), at(index + 1)).lineTo(at(index + 2), at(index + 3));
  }
  card.stroke({ width: paint.width, color: paint.color, alpha: paint.alpha, cap: "butt" });
}

/**
 * A card's text: its title at the top inside the padding, a step larger than its lines and in
 * the sans typeface unless the block names one, and its lines as its style says. A collapsed
 * card with no title is named from its text, as the card layer names it (`foldedTitle`).
 */
export function cardTextLook(block: SceneBlock, style: TextStyle): TextLook {
  return {
    title: {
      text: block.collapsed ? foldedTitle(block.title, block.text) : block.title,
      x: CARD_PADDING,
      y: CARD_PADDING - 2,
      fill: style.color,
      alpha: style.alpha,
      fontFamily: style.titleFontFamily,
      fontSize: style.fontSize + 1,
      align: style.align,
    },
    body: style,
  };
}

/**
 * The original size of a kind whose height follows its text (a note, a sticky): the width a new
 * one starts at, and the block's own height, which its text sets again once the width changes.
 * A height that is not a size reads as the kind's default height.
 */
export function reflowOriginalSize(definition: BlockDefinition, block: SceneBlock): Size {
  const usable = Number.isFinite(block.h) && block.h > 0;
  return { w: definition.defaultSize.w, h: usable ? block.h : definition.defaultSize.h };
}
// A text block's bars, one for each line, far out (#1743).
export { drawTextFarBars } from "../textFarBars.ts";
// The rules of a note's quote and divider lines (#1742).
export { drawNoteRules } from "../noteRules.ts";
// The words a kind's drawing says, from the catalog (#1838).
export { canvasWords } from "../canvasWords.ts";
