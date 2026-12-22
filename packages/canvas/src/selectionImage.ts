/**
 * @module
 * An image of blocks off screen (#197, ADR-0098): the blocks and the connectors between them
 * painted into a 2D canvas the page never shows, through each kind's own drawing (its
 * `drawShape` on a `CanvasPen`, its `textLook` laid out as the GPU lays it out), so the picture
 * is the board's. The selection's bounds and 16 units round them are painted at twice the board's
 * scale, on the canvas's own color, frames first, then the connectors, then the cards, each in its
 * stacking order. Painting goes a slice at a time, a few milliseconds a frame, so pan and zoom keep
 * their budget while thousands of blocks are drawn; the browser then encodes the PNG off the main
 * thread. The longest side is held to 8,192 pixels, the scale lowered to fit. A block inside a
 * frame clipping its contents is cut off at the frame's edge, as the canvas draws it (#134). A note
 * the source reads for its card (`notes`) is painted as the card draws it, with its icon, its
 * syntax colors, its results and its Total (#1227, `notePicture.ts`). A kind that shows a picture
 * beside its shape (a Mermaid diagram, #1263) is painted with the picture the source hands for it
 * (`pictures`), drawn at the picture's own resolution where the canvas places the copy it draws,
 * when the context can draw images. The image export can use the same painter.
 *
 * ```mermaid
 * flowchart LR
 *   BLOCKS["Blocks, drawn sizes, paths, theme"] --> SIZE["imageSize: bounds + 16, x2, at most 8,192"]
 *   SIZE --> PAINTER["SelectionPainter: a slice a frame"]
 *   PAINTER --> SHAPE["drawShape on CanvasPen"] & TEXT["textLook, lineLayout, fillText"]
 *   PAINTER --> NOTE["paintNote: the card's rows, results and Total"]
 *   PAINTER --> LINES["drawGroup: each look's lines and caps"]
 *   PAINTER --> PNG["convertToBlob image/png"]
 * ```
 */
import { BackgroundBands } from "./imageBackground.ts";
import { paintLiftShadows, type ShadowContext } from "./paperLift.ts";
import { paintRichLine } from "./richLine.ts";
import { drawsRich } from "./textRuns.ts";
import { turnedBounds, turns } from "@notorious/model/blocks";
import { alignedX, lineLayout } from "./blockSprite/lineLayout.ts";
import { CLIPPED_LINE_ALPHA, type SceneBlock } from "./blockSprite/spriteTypes.ts";
import type { PenPaint, PenStroke, ShapePen } from "./blocks/drawing.ts";
import { drawingOf } from "./blocks/registry.ts";
import type { Rect } from "./camera.ts";
import { LABEL_WIDTH, labelScale, labelTextColor, type PlacedLabel } from "./connectorLabels.ts";
import { fontWidths, loadFontsForText, warmFontsForText } from "./fontWidths.ts";
import { LinePainter } from "./lineSteps.ts";
import type { StyledPath } from "./lineLooks.ts";
import { encloses, intersection, NO_ROOM } from "./frameClip.ts";
import { keptFrame, partOf } from "./pictureCrop.ts";
import type { SceneTheme } from "./sceneTheme.ts";
import {
  CHIP_FONT_SIZE,
  CHIP_HEIGHT,
  CHIP_INSET,
  CHIP_PADDING,
  CHIP_ROW,
  chipRow,
} from "./tagChips.ts";
import { LINK_CARD, NOTE } from "@notorious/model/blocks";
import { paintBoardLinkPreview, paintLinkCardPicture } from "./linkExportPictures.ts";
import { exportedTitleTop, fontBoxOf, type FontMetrics, glyphDrop } from "./lineBox.ts";
import { type PaintedNote, paintNote } from "./notePicture.ts";

/**
 * The room round the blocks in an image, in board units.
 */
export const IMAGE_PADDING = 16;

/**
 * The scale an image is painted at: two pixels a board unit, as a design tool copies.
 */
export const IMAGE_SCALE = 2;

/**
 * The longest side an image may have, in pixels.
 */
export const MAX_IMAGE_SIDE = 8_192;

/**
 * How long one slice of painting may take, in milliseconds, before the rest waits a frame.
 */
export const PAINT_SLICE_MS = 4;

/**
 * How closely a JPEG keeps the picture, from 0 to 1 (#1735): high, so lines and text stay clean.
 */
export const JPEG_QUALITY = 0.92;

/**
 * The calls of a 2D canvas an image is painted with.
 */
export type ImageContext =
  & Pick<
    OffscreenCanvasRenderingContext2D,
    | "fillStyle"
    | "strokeStyle"
    | "globalAlpha"
    | "lineWidth"
    | "lineCap"
    | "lineJoin"
    | "font"
    | "textAlign"
    | "textBaseline"
    | "beginPath"
    | "closePath"
    | "moveTo"
    | "lineTo"
    | "quadraticCurveTo"
    | "bezierCurveTo"
    | "rect"
    | "roundRect"
    | "arc"
    | "ellipse"
    | "fill"
    | "stroke"
    | "fillRect"
    | "fillText"
    | "save"
    | "restore"
    | "translate"
    | "rotate"
    | "scale"
    | "clip"
  >
  & {
    /**
     * How wide `text` is in the font set now (rich text's runs, #170), and the font's box from
     * the text baseline set now where the context measures it (a sticky's lines, #1419).
     */
    measureText(text: string): { readonly width: number } & FontMetrics;
  }
  & Pick<ShadowContext, "shadowColor" | "shadowBlur" | "shadowOffsetX" | "shadowOffsetY">;

/**
 * What an image is painted from: the blocks at the sizes they are drawn, the connectors between
 * them, and the theme.
 */
export interface ImageSource {
  readonly blocks: readonly SceneBlock[];
  /**
   * The connectors' paths as drawn, each with the style it is drawn in (ADR-0100).
   */
  readonly paths: readonly StyledPath[];
  /**
   * The connectors' labels at their places (#67), painted over the lines; none when left out.
   */
  readonly labels?: readonly PlacedLabel[];
  /**
   * The comment pins painted over everything when the picture asks for them (#208); none when
   * left out, as a picture has none unless asked.
   */
  readonly pins?: readonly PaintedPin[];
  readonly theme: SceneTheme;
  /**
   * A note read as its card draws it (#1227), asked for each note as the painter reaches it, or
   * null to paint it as the canvas draws it; every note is painted as the canvas draws it when
   * left out.
   */
  readonly notes?: (block: SceneBlock) => PaintedNote | null;
  /**
   * The picture a block is painted with where its kind's drawing places its picture (a Mermaid
   * diagram's drawing, #1263), asked for each block as the painter reaches it, or null to paint it
   * as the canvas draws it far from its picture; no block is painted with one when left out.
   */
  readonly pictures?: (block: SceneBlock) => PaintedPicture | null;
  /**
   * True to leave the board's color out, so only the blocks are painted (#236).
   */
  readonly transparent?: boolean;
}

/**
 * A picture a block is painted with: anything a 2D canvas draws (an SVG decoded as an image draws
 * crisp at any scale), with its size in pixels.
 */
export interface PaintedPicture {
  readonly image: CanvasImageSource;
  readonly width: number;
  readonly height: number;
}

/**
 * The context a block is painted on: the calls of an image, and drawing an image where the
 * canvas has it (a test's context need not).
 */
export type PaintingContext = ImageContext & {
  readonly drawImage?: OffscreenCanvasRenderingContext2D["drawImage"];
};

/**
 * A comment pin as a picture paints it: the board point it marks and the initials it shows.
 */
export interface PaintedPin {
  readonly x: number;
  readonly y: number;
  readonly text: string;
}

/**
 * A pin's side in the picture's pixels, as the board draws it on screen (28).
 */
export const PIN_PIXELS = 28;

/**
 * An image's size in pixels, the scale it is painted at, the board rectangle it shows, and
 * whether the scale was lowered to keep it within MAX_IMAGE_SIDE.
 */
export interface ImageSize {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly area: Rect;
  readonly scaledDown: boolean;
}

/**
 * The board rectangle round blocks, or null for none: the blocks and, above a frame, the band its
 * name is painted in.
 */
export function blocksBounds(blocks: readonly SceneBlock[]): Rect | null {
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const block of blocks) {
    if (![block.x, block.y, block.w, block.h].every(Number.isFinite)) continue;
    // A turned block takes the upright box around it (ADR-0104).
    const box = turnedBounds(block, block.rotation);
    // A frame's name is painted in its band above it, so the band is part of what the image shows.
    const band = block.rotation === undefined || block.rotation === 0
      ? paintedName(block.kind)?.band ?? 0
      : 0;
    left = Math.min(left, box.x);
    top = Math.min(top, box.y - band);
    right = Math.max(right, box.x + box.w);
    bottom = Math.max(bottom, box.y + box.h);
  }
  return left > right ? null : { x: left, y: top, w: right - left, h: bottom - top };
}

/**
 * The size of an image of `bounds`: the bounds and IMAGE_PADDING round them at `scale`, the scale
 * lowered so the longest side is at most MAX_IMAGE_SIDE; each side at least a pixel.
 */
export function imageSize(
  bounds: Rect,
  scale: number = IMAGE_SCALE,
  padding: number = IMAGE_PADDING,
): ImageSize {
  const area = {
    x: bounds.x - padding,
    y: bounds.y - padding,
    w: bounds.w + padding * 2,
    h: bounds.h + padding * 2,
  };
  const wanted = Number.isFinite(scale) && scale > 0 ? scale : IMAGE_SCALE;
  const fitting = Math.min(wanted, MAX_IMAGE_SIDE / Math.max(area.w, area.h));
  return {
    width: Math.max(1, Math.min(MAX_IMAGE_SIDE, Math.round(area.w * fitting))),
    height: Math.max(1, Math.min(MAX_IMAGE_SIDE, Math.round(area.h * fitting))),
    scale: fitting,
    area,
    scaledDown: fitting < wanted,
  };
}

/**
 * A color as CSS writes it, from 0xRRGGBB.
 */
export function cssHex(color: number): string {
  const value = Number.isFinite(color) ? Math.max(0, Math.min(0xffffff, Math.round(color))) : 0;
  return `#${value.toString(16).padStart(6, "0")}`;
}

/**
 * A `ShapePen` on a 2D canvas, painting as Pixi's Graphics does: a shape starts a path, or adds
 * to the one being drawn; a fill or a stroke paints it, and the next shape starts a new one.
 */
export class CanvasPen implements ShapePen {
  readonly #context: ImageContext;
  /**
   * Whether the path was painted, so the next shape begins a new one.
   */
  #painted = true;

  constructor(context: ImageContext) {
    this.#context = context;
  }

  #shape(): ImageContext {
    if (this.#painted) {
      this.#context.beginPath();
      this.#painted = false;
    }
    return this.#context;
  }

  rect(x: number, y: number, w: number, h: number): this {
    this.#shape().rect(x, y, w, h);
    return this;
  }

  roundRect(x: number, y: number, w: number, h: number, radius = 0): this {
    const corner = Math.max(0, Math.min(radius, Math.abs(w) / 2, Math.abs(h) / 2));
    this.#shape().roundRect(x, y, w, h, Number.isFinite(corner) ? corner : 0);
    return this;
  }

  circle(x: number, y: number, radius: number): this {
    const context = this.#shape();
    context.moveTo(x + radius, y);
    context.arc(x, y, Math.max(0, radius), 0, Math.PI * 2);
    return this;
  }

  ellipse(x: number, y: number, radiusX: number, radiusY: number): this {
    const context = this.#shape();
    context.moveTo(x + radiusX, y);
    context.ellipse(x, y, Math.max(0, radiusX), Math.max(0, radiusY), 0, 0, Math.PI * 2);
    return this;
  }

  poly(points: number[], close = true): this {
    const context = this.#shape();
    for (let index = 0; index + 1 < points.length; index += 2) {
      const x = points[index] ?? 0;
      const y = points[index + 1] ?? 0;
      if (index === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    }
    if (close) context.closePath();
    return this;
  }

  moveTo(x: number, y: number): this {
    this.#shape().moveTo(x, y);
    return this;
  }

  lineTo(x: number, y: number): this {
    this.#shape().lineTo(x, y);
    return this;
  }

  fill(style: PenPaint): this {
    const context = this.#context;
    context.fillStyle = cssHex(style.color);
    context.globalAlpha = style.alpha ?? 1;
    context.fill();
    this.#painted = true;
    return this;
  }

  stroke(style: PenStroke): this {
    const context = this.#context;
    context.strokeStyle = cssHex(style.color);
    context.globalAlpha = style.alpha ?? 1;
    context.lineWidth = style.width;
    context.lineCap = style.cap ?? "butt";
    context.lineJoin = "miter";
    context.stroke();
    this.#painted = true;
    return this;
  }
}

/**
 * Where an image paints a kind's name above it, or null when it paints none: a frame's band,
 * which also puts the frame under everything else. A block header that gives no `picture` (a
 * note, a diagram) is the board's alone, so an image paints such a block as it did before it had
 * one.
 */
function paintedName(kind: string): { readonly band: number; readonly inset: number } | null {
  const label = drawingOf(kind).nameLabel;
  if (label === null) return null;
  if (label.icon === undefined) return { band: label.band, inset: label.inset };
  return label.picture ?? null;
}

/**
 * Whether a kind's name is a frame's band in an image.
 */
function namedByBand(kind: string): boolean {
  return paintedName(kind) !== null;
}

/**
 * The order an image paints blocks in: frames under everything, then the rest, each band in its
 * stacking order, the stacking keys compared as plain text.
 */
export function paintOrder(blocks: readonly SceneBlock[]): SceneBlock[] {
  const band = (block: SceneBlock) => namedByBand(block.kind) ? 0 : 1;
  return [...blocks].sort((first, second) => {
    const bands = band(first) - band(second);
    if (bands !== 0) return bands;
    return first.z < second.z ? -1 : first.z > second.z ? 1 : 0;
  });
}

/**
 * Moves the origin to a block's top left corner, turning about its middle when it is turned
 * (ADR-0104), as the screen draws it.
 */
export function placeBlock(context: ImageContext, block: SceneBlock): void {
  const degrees = block.rotation;
  if (!turns(degrees)) {
    context.translate(block.x, block.y);
    return;
  }
  context.translate(block.x + block.w / 2, block.y + block.h / 2);
  context.rotate((degrees * Math.PI) / 180);
  context.translate(-block.w / 2, -block.h / 2);
}

/**
 * Paints one block, its top left corner at the origin: its shape, its frame's name over it, its
 * title and the lines of its body, clipped to its box. A note given as its card reads it (`note`)
 * is painted as the card draws it (#1227), and a block given a picture (`picture`) has it drawn
 * where its kind places its picture (#1263).
 */
export function paintBlock(
  context: PaintingContext,
  block: SceneBlock,
  theme: SceneTheme,
  note: PaintedNote | null = null,
  picture: PaintedPicture | null = null,
): void {
  if (!(block.w > 0 && block.h > 0)) return;
  const drawing = drawingOf(block.kind);
  context.save();
  // A collapsed card is painted as it is expanded, its table's grid with it (#1507): an image,
  // like every export, keeps it whole.
  const whole = block.collapsed ? { ...block, collapsed: false } : block;
  // Paper casts its lift under it, as the board draws it (fiveStars 54).
  const lift = drawing.lift?.(whole, theme) ?? null;
  if (lift !== null) paintLiftShadows(context, lift, { x: 0, y: 0, w: block.w, h: block.h });
  drawing.drawShape(new CanvasPen(context), whole, block.h, theme, false);
  const label = drawing.nameLabel;
  const place = paintedName(block.kind);
  if (label !== null && place !== null) {
    // A frame's name sits in its band above it, at the size the band is on screen at 100%.
    const name = label.text(block);
    context.globalAlpha = name.placeholder ? 0.6 : 1;
    context.fillStyle = cssHex(theme.frameLabel);
    context.font = `${Math.round(place.band * 0.55)}px ${theme.fontSans}`;
    context.textAlign = "left";
    context.textBaseline = "bottom";
    context.fillText(name.text, place.inset, -place.band * 0.25);
  }
  context.beginPath();
  context.rect(0, 0, block.w, block.h);
  context.clip();
  const textTop = paintPictures(context, block, theme, picture);
  if (note !== null && block.kind === NOTE.kind) paintNote(context, block, note, theme);
  else paintTextBelow(context, block, theme, textTop);
  paintChips(context, block, theme);
  context.restore();
}

/**
 * Paints the pictures a block shows (#1263, #1881): a board link's preview, a link card's kept
 * picture at its top, or a picture where its kind places one. Answers how far down the block its
 * text then starts: under a link card's picture, else 0.
 */
function paintPictures(
  context: PaintingContext,
  block: SceneBlock,
  theme: SceneTheme,
  picture: PaintedPicture | null,
): number {
  paintBoardLinkPreview(context, block, theme);
  if (picture === null) return 0;
  if (block.kind === LINK_CARD.kind) return paintLinkCardPicture(context, block, picture, theme);
  paintPicture(context, block, picture, theme);
  return 0;
}

/**
 * Paints a block's text as its kind lays it out in what is left of the block `top` units down:
 * the whole block for 0, or the room under a link card's picture, as the close card sets it.
 */
function paintTextBelow(
  context: ImageContext,
  block: SceneBlock,
  theme: SceneTheme,
  top: number,
): void {
  if (!(top > 0)) {
    paintText(context, block, theme);
    return;
  }
  context.save();
  context.translate(0, top);
  paintText(context, { ...block, h: Math.max(0, block.h - top) }, theme);
  context.restore();
}

/**
 * Draws `picture` where the block's kind places the copy of its picture the canvas draws (fitted
 * and centered for a diagram), at the picture's own resolution; nothing when the kind places none,
 * the block shows no picture yet, or the context cannot draw images.
 */
function paintPicture(
  context: PaintingContext,
  block: SceneBlock,
  picture: PaintedPicture,
  theme: SceneTheme,
): void {
  const place = drawingOf(block.kind).picture?.(block, block.h, theme) ?? null;
  if (place === null || !(picture.width > 0 && picture.height > 0)) return;
  if (context.drawImage === undefined) return;
  context.save();
  context.globalAlpha = place.alpha;
  // An image's corners, a circle crop's too, cut the picture as the canvas masks it (#1896).
  const radius = place.bitmap === undefined ? 0 : place.radius ?? 0;
  if (Number.isFinite(radius) && radius > 0) {
    context.beginPath();
    context.roundRect(place.x, place.y, place.w, place.h, radius);
    context.clip();
  }
  mirrorPlace(context, place);
  // The part of the picture an image's crop keeps, drawn into the whole place, as the canvas does.
  const part = partOf(place);
  if (part === undefined) {
    context.drawImage(picture.image, place.x, place.y, place.w, place.h);
  } else {
    const kept = keptFrame(part, picture.width, picture.height);
    context.drawImage(
      picture.image,
      kept.x,
      kept.y,
      kept.w,
      kept.h,
      place.x,
      place.y,
      place.w,
      place.h,
    );
  }
  context.restore();
}

/**
 * Mirrors the context about the middle of `place` for a flipped picture (ADR-0218), so what is
 * drawn there next is turned left to right, top to bottom or both.
 */
function mirrorPlace(
  context: PaintingContext,
  place: { x: number; y: number; w: number; h: number; flipX?: boolean; flipY?: boolean },
): void {
  if (place.flipX !== true && place.flipY !== true) return;
  const middleX = place.x + place.w / 2;
  const middleY = place.y + place.h / 2;
  context.translate(middleX, middleY);
  context.scale(place.flipX === true ? -1 : 1, place.flipY === true ? -1 : 1);
  context.translate(-middleX, -middleY);
}

/**
 * A block's tags as chips along its bottom edge (ADR-0123), each a pill in its palette color with
 * the name in the color's ink, as the kit's card draws them.
 */
function paintChips(context: ImageContext, block: SceneBlock, theme: SceneTheme): void {
  // The row sits right under the box the kind places its text in, so above a sticky's author line
  // when it shows one (ADR-0185).
  const box = drawingOf(block.kind).textLook(block, theme).box;
  const below = box === undefined ? CHIP_ROW : block.h - box.y - box.h;
  const size = { w: block.w, h: block.h - below + CHIP_ROW };
  const row = chipRow(block.chips, size, CHIP_INSET, fontWidths(theme.fontSans));
  if (row.length === 0) return;
  context.globalAlpha = 1;
  context.font = `${CHIP_FONT_SIZE}px ${theme.fontSans}`;
  context.textAlign = "left";
  context.textBaseline = "middle";
  for (const placed of row) {
    const color = theme.palette.get(placed.chip.color) ?? theme.palette.get("gray");
    context.fillStyle = cssHex(color?.fill ?? theme.border);
    context.beginPath();
    context.roundRect(placed.x, placed.y, placed.w, CHIP_HEIGHT, CHIP_HEIGHT / 2);
    context.fill();
    context.fillStyle = cssHex(color?.ink ?? 0x000000);
    context.fillText(placed.text, placed.x + CHIP_PADDING, placed.y + CHIP_HEIGHT / 2);
  }
}

/**
 * A block's title and the lines of its body, laid out as the GPU lays them out.
 */
function paintText(context: ImageContext, block: SceneBlock, theme: SceneTheme): void {
  // A collapsed card is painted as it is expanded: an image, like every export, keeps it whole.
  const look = drawingOf(block.kind).textLook({ ...block, collapsed: false }, theme);
  context.textBaseline = "top";
  const title = look.title;
  if (title !== null && title.text !== "") {
    context.globalAlpha = title.alpha;
    context.fillStyle = cssHex(title.fill);
    context.font = `${title.fontSize}px ${title.fontFamily}`;
    context.textAlign = title.align;
    const top = exportedTitleTop(context, title);
    context.fillText(title.text, alignedX(title.align, title.x, block.w), top);
  }
  const body = look.body;
  if (body === null) return;
  const layout = lineLayout(block, [], look, body, theme);
  context.fillStyle = cssHex(body.color);
  context.font = `${body.fontSize}px ${body.fontFamily}`;
  context.textAlign = body.align;
  // A sticky's and a shape's glyphs sit in the middle of each line, as their cards set them
  // (#1419): measured from the top of the em box, where "top" draws from.
  const drop = layout.halfLeading === true
    ? glyphDrop(layout.lineHeight, body.fontSize, fontBoxOf(context.measureText("M")))
    : 0;
  for (let index = 0; index < layout.lines.count; index++) {
    const line = layout.lines.line(index);
    if (line === undefined || (line.text === "" && !drawsRich(layout.rich, line.from, 0))) continue;
    context.globalAlpha = index >= layout.fadeFrom ? body.alpha * CLIPPED_LINE_ALPHA : body.alpha;
    const x = layout.left + alignedX(body.align, layout.inset, layout.width);
    const y = layout.top + index * layout.lineHeight + drop;
    // A line a mark reaches into, or a list line, is painted run by run (#170).
    if (
      layout.rich !== undefined && line.from !== undefined &&
      drawsRich(layout.rich, line.from, line.text.length)
    ) {
      paintRichLine(context, layout.rich, { text: line.text, from: line.from, x, y }, {
        body,
        theme,
        hex: cssHex,
      });
      context.fillStyle = cssHex(body.color);
      continue;
    }
    context.fillText(line.text, x, y);
  }
}

/**
 * Paints an image of blocks a slice at a time: the background first, the frames, the connectors
 * once the frames are painted, then the rest of the blocks.
 */
export class SelectionPainter {
  readonly #context: PaintingContext;
  readonly #size: ImageSize;
  readonly #source: ImageSource;
  readonly #order: readonly SceneBlock[];
  readonly #frames: number;
  /**
   * The part of each block inside the clipping frames around it among those painted (#134), for
   * the blocks that cross an edge; a block missing from it shows whole.
   */
  readonly #clips: ReadonlyMap<string, Rect | null>;
  readonly #background: BackgroundBands;
  #next = 0;
  #started = false;
  #linesPainted = false;
  #lines: LinePainter | null = null;
  #pinsPainted = false;

  constructor(context: PaintingContext, source: ImageSource, size: ImageSize) {
    this.#context = context;
    this.#source = source;
    this.#size = size;
    this.#order = paintOrder(source.blocks);
    this.#frames = this.#order.filter((block) => namedByBand(block.kind)).length;
    this.#clips = imageClips(source.blocks);
    const color = source.transparent === true ? null : cssHex(source.theme.canvas);
    this.#background = new BackgroundBands(context, color, size.width, size.height);
  }

  /**
   * Whether every block is painted.
   */
  get done(): boolean {
    return this.#next >= this.#order.length && this.#linesPainted && this.#pinsPainted;
  }

  /**
   * Paints until `budget` milliseconds have passed by `now` or everything is painted; answers
   * whether everything is.
   */
  paint(budget = PAINT_SLICE_MS, now: () => number = () => performance.now()): boolean {
    const started = now();
    const context = this.#context;
    if (!this.#started) {
      if (!this.#background.fill(() => now() - started >= budget)) return false;
      this.#begin();
    }
    while (!this.done) {
      if (this.#next === this.#frames && !this.#linesPainted) {
        if (!this.#paintLines(() => now() - started >= budget)) break;
        continue;
      }
      // The comment pins go over everything, once every block is painted (#208).
      if (this.#next >= this.#order.length) {
        this.#paintPins();
        continue;
      }
      const block = this.#order[this.#next++];
      const clip = block === undefined ? undefined : this.#clips.get(block.id);
      // A block a clipping frame cuts off wholly is not painted; one crossing its edge is cut.
      if (block !== undefined && clip !== null) {
        context.save();
        if (clip !== undefined) {
          context.beginPath();
          context.rect(clip.x, clip.y, clip.w, clip.h);
          context.clip();
        }
        placeBlock(context, block);
        paintBlock(
          context,
          block,
          this.#source.theme,
          this.#source.notes?.(block) ?? null,
          this.#source.pictures?.(block) ?? null,
        );
        context.restore();
      }
      if (now() - started >= budget) break;
    }
    return this.done;
  }

  /**
   * The board's units mapped onto the pixels, once the background is filled.
   */
  #begin(): void {
    const { scale, area } = this.#size;
    this.#context.globalAlpha = 1;
    this.#context.scale(scale, scale);
    this.#context.translate(-area.x, -area.y);
    this.#started = true;
  }

  /**
   * The comment pins inside the picture, each its own size in pixels whatever the scale.
   */
  #paintPins(): void {
    this.#pinsPainted = true;
    const { area, scale } = this.#size;
    for (const pin of this.#source.pins ?? []) {
      const inside = pin.x >= area.x && pin.x <= area.x + area.w && pin.y >= area.y &&
        pin.y <= area.y + area.h;
      if (inside) paintPin(this.#context, pin, this.#source.theme, scale);
    }
  }

  /**
   * The connectors, each look's lines then its caps, in chunks, worked out again at
   * each line's own width: the screen may have drawn a thin line wider to keep it a pixel wide.
   */
  #paintLines(over: () => boolean): boolean {
    const { paths, theme } = this.#source;
    // No connectors: nothing to draw, and no label either, as before the painter was chunked.
    if (paths.length === 0) {
      this.#linesPainted = true;
      return true;
    }
    this.#lines ??= new LinePainter(paths, this.#context, theme, cssHex(theme.canvas));
    if (!this.#lines.step(over)) return false;
    this.#linesPainted = true;
    for (const label of this.#source.labels ?? []) paintLabel(this.#context, label, theme);
    return true;
  }
}

/**
 * Paints one comment pin (#208) as the board draws it: a bubble in the selection blue, its
 * pointed corner on the point it marks, holding its writer's initials in white, PIN_PIXELS
 * across in the picture whatever `scale` (pixels a board unit) it is painted at.
 */
export function paintPin(
  context: ImageContext,
  pin: PaintedPin,
  theme: SceneTheme,
  scale: number,
): void {
  if (![pin.x, pin.y, scale].every(Number.isFinite) || scale <= 0) return;
  const side = PIN_PIXELS / scale;
  const round = side / 2;
  context.save();
  context.translate(pin.x, pin.y - side);
  context.fillStyle = cssHex(theme.selection);
  context.beginPath();
  // Rounded on three corners; the bottom left is the point on the board.
  context.roundRect(0, 0, side, side, [round, round, round, 0]);
  context.fill();
  context.fillStyle = "#ffffff";
  context.font = `600 ${side * 0.42}px ${theme.fontSans}`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(pin.text.slice(0, 2), side / 2, side / 2, side * 0.8);
  context.restore();
}

/**
 * The size a label's text is painted at and the height of each of its lines, in board units:
 * the kit's caption type at 100%.
 */
const LABEL_TYPE = Object.freeze({ size: 13, line: 20, padX: 4, padY: 2, radius: 4 });

/**
 * Paints one connector label (#67) as the board draws it: its lines centered on a chip in the
 * board's color, at its point, turned with it, at its size and in its color (#108).
 */
export function paintLabel(context: ImageContext, label: PlacedLabel, theme: SceneTheme): void {
  const lines = label.text.split("\n");
  const scale = labelScale(label.size);
  const size = LABEL_TYPE.size * scale;
  const line = LABEL_TYPE.line * scale;
  context.save();
  context.font = `${size}px ${theme.fontSans}`;
  // Measured as the board's text is (fontWidths.ts), so the chip fits it as on the board.
  const measure = fontWidths(theme.fontSans);
  const widthOf = (text: string) =>
    Array.from(text).reduce((sum, character) => sum + measure(character, false, size), 0) * size;
  const widest = Math.max(...lines.map(widthOf));
  const width = Math.min(LABEL_WIDTH * scale, widest + 2 * LABEL_TYPE.padX);
  const height = lines.length * line + 2 * LABEL_TYPE.padY;
  context.translate(label.x, label.y);
  if (label.angle !== 0) context.rotate(label.angle * Math.PI / 180);
  context.fillStyle = cssHex(theme.canvas);
  context.beginPath();
  context.roundRect(-width / 2, -height / 2, width, height, LABEL_TYPE.radius);
  context.fill();
  // Each line on its own row, centered, never wider than the chip.
  context.fillStyle = label.color === "auto"
    ? cssHex(theme.cardForeground)
    : labelTextColor(label.color, theme);
  context.textAlign = "center";
  context.textBaseline = "middle";
  const first = -height / 2 + LABEL_TYPE.padY + line / 2;
  lines.forEach((text, at) => {
    context.fillText(text, 0, first + at * line, width - 2 * LABEL_TYPE.padX);
  });
  context.restore();
}

/**
 * The room the clipping frames around each of `blocks` leave it (#1102): a function from a block's
 * id to the rectangle they keep, an empty one when they keep none, or null for a block no
 * clipping frame among `blocks` holds. What a line's cut in a picture is read from.
 */
export function imageFrameClips(blocks: readonly SceneBlock[]): (id: string) => Rect | null {
  const byId = new Map(blocks.map((block) => [block.id, block]));
  return (id) => {
    let clip: Rect | null = null;
    const seen = new Set([id]);
    for (let at = byId.get(id)?.parent ?? null; at !== null && !seen.has(at);) {
      seen.add(at);
      const frame = byId.get(at);
      if (frame === undefined) break;
      if (frame.clip === true) {
        const area = { x: frame.x, y: frame.y, w: frame.w, h: frame.h };
        clip = clip === null ? area : intersection(clip, area) ?? NO_ROOM;
      }
      at = frame.parent;
    }
    return clip;
  };
}

/**
 * The part of each block the clipping frames around it among `blocks` leave (#134): a rectangle
 * for a block crossing an edge, null for one cut off wholly; a block that shows whole is left out.
 * A loop in the frames is walked once.
 */
export function imageClips(blocks: readonly SceneBlock[]): Map<string, Rect | null> {
  const byId = new Map(blocks.map((block) => [block.id, block]));
  const clips = new Map<string, Rect | null>();
  for (const block of blocks) {
    // Up through the frames around the block, cutting the clip down at each that clips.
    let clip: Rect | null | undefined;
    const seen = new Set([block.id]);
    for (let at = block.parent; at !== null && !seen.has(at);) {
      seen.add(at);
      const frame = byId.get(at);
      if (frame === undefined) break;
      if (frame.clip === true) {
        const area = { x: frame.x, y: frame.y, w: frame.w, h: frame.h };
        clip = clip === undefined ? area : clip === null ? null : intersection(clip, area);
      }
      at = frame.parent;
    }
    // Listed only when the clipping frames cut part or all of it off.
    if (clip === undefined) continue;
    if (clip === null) {
      clips.set(block.id, null);
      continue;
    }
    const box = turnedBounds(block, block.rotation);
    const shown = intersection(box, clip);
    if (shown === null) clips.set(block.id, null);
    else if (!encloses(clip, box)) clips.set(block.id, shown);
  }
  return clips;
}

/**
 * Where an image is painted and how it is encoded: an off-screen canvas of a size, and the PNG
 * it holds once painted.
 */
export interface ImageCanvas {
  readonly context: PaintingContext;
  png(): Promise<Blob>;
  /**
   * The canvas as a JPEG (#1735); left out where the canvas makes none.
   */
  jpg?(): Promise<Blob>;
}

/**
 * An off-screen canvas of `width` by `height` pixels, or null where the page has none.
 */
export function offscreenCanvas(width: number, height: number): ImageCanvas | null {
  if (typeof OffscreenCanvas === "undefined") return null;
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  if (context === null) return null;
  return {
    context,
    png: () => canvas.convertToBlob({ type: "image/png" }),
    jpg: () => canvas.convertToBlob({ type: "image/jpeg", quality: JPEG_QUALITY }),
  };
}

/**
 * The typefaces an image's blocks are painted in, each with the text it paints in them, so the
 * faces covering that text are loaded before the first stroke (#125).
 */
export function fontUses(
  source: ImageSource,
): { readonly family: string; readonly text: string }[] {
  const uses: { readonly family: string; readonly text: string }[] = [];
  for (const block of source.blocks) {
    const look = drawingOf(block.kind).textLook({ ...block, collapsed: false }, source.theme);
    if (look.title !== null) uses.push({ family: look.title.fontFamily, text: look.title.text });
    if (look.body !== null) uses.push({ family: look.body.fontFamily, text: block.text });
    // A note's card writes its prose in the sans (#1227).
    if (source.notes !== undefined && look.body !== null && block.kind === NOTE.kind) {
      uses.push({ family: look.body.titleFontFamily, text: block.text });
    }
  }
  return uses;
}

/**
 * Text with a character past Latin-1, whose face may still be a file to read: the canvas face's
 * extensions, the block faces' Cyrillic, a script face or a CJK face (ADR-0415).
 */
const BEYOND_LATIN = /[Ā-\u{10ffff}]/u;

/**
 * Starts loading the faces of the blocks whose text goes beyond Latin, as the board's blocks
 * arrive and before the scene draws them, so Cyrillic or CJK text is not drawn once in the
 * fallback first (#125). Blocks with Latin text only cost one pattern test each.
 */
export function warmBlockFonts(
  blocks: readonly SceneBlock[],
  theme: () => ImageSource["theme"],
): void {
  const beyond = blocks.filter((block) =>
    BEYOND_LATIN.test(block.text) || BEYOND_LATIN.test(block.title)
  );
  if (beyond.length === 0) return;
  // The theme is read only when some block needs it: a patch of Latin text reads nothing.
  warmFontsForText(fontUses({ blocks: beyond, paths: [], theme: theme() }));
}

/**
 * A PNG of `source` at `scale`, painted a slice a frame (`nextFrame` waits for the next), with its
 * size; null for no blocks, or where the page has no off-screen canvas.
 */
export async function selectionPng(
  source: ImageSource,
  options: {
    readonly scale?: number;
    /**
     * Only this part of the board, in board units, with no room round it; null or left out for the
     * blocks' own bounds.
     */
    readonly area?: Rect | null;
    /**
     * Aborted when the person cancels an export: the painting stops and answers null.
     */
    readonly signal?: AbortSignal | null;
    readonly nextFrame: () => Promise<void>;
    readonly canvas?: (width: number, height: number) => ImageCanvas | null;
  },
): Promise<{ readonly png: Blob; readonly size: ImageSize } | null> {
  const bounds = blocksBounds(source.blocks);
  if (bounds === null) return null;
  // A part of the board, a tile of a large page (#236), is painted exactly, with no room round it.
  const size = options.area === undefined || options.area === null
    ? imageSize(bounds, options.scale)
    : imageSize(options.area, options.scale, 0);
  const canvas = (options.canvas ?? offscreenCanvas)(size.width, size.height);
  if (canvas === null) return null;
  await loadFontsForText(fontUses(source));
  const painter = new SelectionPainter(canvas.context, source, size);
  // A canceled export stops at the slice it is in, or before the first.
  while (options.signal?.aborted !== true && !painter.paint()) await options.nextFrame();
  if (options.signal?.aborted === true) return null;
  return { png: await canvas.png(), size };
}
