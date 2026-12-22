/**
 * @module
 * How the canvas draws an image (#176, ADR-0117). Once the page has decoded its picture
 * (`ScenePicture`), it is that picture filling its box at the middle level of detail, drawn from a
 * copy at most 512 pixels long, and far out a tile in the picture's average color. Until then it
 * is a placeholder of its size: a muted card with a hairline and its alt text, or "Image", muted at
 * its top; a picture not in this vault yet says it is on its way, and one the webview cannot show
 * says so. It has no grip and a click never edits it; Scale to original size sets it back to its
 * picture's size, at most 1,000 board units on its long side. It is never added with a click on
 * the board: pictures come in by a drop, a paste, the file dialog or an agent. The images plugin
 * hands it to the canvas with the image's view (`imagesPage.ts`, ADR-0388).
 */
import {
  imageFailedText,
  imagePlaceholderText as imageWord,
  imageWaitingText,
} from "@notorious/app/plugin";
import { croppedSize, imageSizeWithin, MAX_ORIGINAL_SIDE } from "@notorious/model/blocks";
import { TYPE } from "@notorious/ui";
import {
  type BlockDrawing,
  drawBoxBorder,
  drawCardShape,
  FALLBACK_THEME,
  glyphDrop,
  headerLabel,
  type MapLook,
  type OwnLook,
  type PictureBitmap,
  type PicturePlace,
  pixiFontBox,
  type SceneBlock,
  type SceneTheme,
  type ShapeLook,
  shapeLook,
  type ShapePen,
  type TextLook,
  textStyle,
} from "@notorious/canvas/plugin";
import { IMAGE, imageEdges, isCircle } from "./imageDefinition.ts";
import { fitPlaceholderWords } from "./imagePlaceholderFit.ts";
import {
  PLACEHOLDER_EDGE,
  PLACEHOLDER_ICON_SIZE,
  PLACEHOLDER_LINE_HEIGHT,
  placeholderLayout,
} from "./placeholderLayout.ts";
import { translate } from "./imagesWords.ts";

/**
 * The placeholder's line is `text-caption`, the type of metadata and hints (the size the card's
 * layout, `placeholderLayout.ts`, is worked out for).
 */
const PLACEHOLDER_TEXT_SIZE = TYPE["text-caption"].fontSize;

/**
 * The kit's `muted` ground, which the card's placeholder is filled with: the theme's note colors
 * read it as their strip's fill, and the light value stands in for a theme made without them.
 */
function mutedGround(theme: SceneTheme): number {
  return (theme.note ?? FALLBACK_THEME.note)?.strip ?? theme.border;
}

/**
 * The image's placeholder look in a theme, the kit card's own: `muted` for its fill, a hairline
 * `border`, square, its words and glyph in `muted-foreground`, in the sans.
 */
function ownLook(theme: SceneTheme): OwnLook {
  return {
    fill: mutedGround(theme),
    border: theme.border,
    borderWidth: PLACEHOLDER_EDGE,
    radius: 0,
    foreground: theme.muted,
    font: "sans",
    textSize: PLACEHOLDER_TEXT_SIZE,
  };
}

/**
 * The placeholder's look: its own look.
 */
function placeholderLook(block: Pick<SceneBlock, "style">, theme: SceneTheme): ShapeLook {
  return shapeLook(IMAGE, block.style, theme, ownLook(theme));
}

/**
 * The glyph is laid out on the kit's 960 unit grid, scaled to its box.
 */
const GLYPH_BOX = 960;

/**
 * The glyph's line weight on its grid.
 */
const GLYPH_LINE = 60;

/**
 * The glyph's frame on its grid: its corner, size and corner radius.
 */
const GLYPH_FRAME = Object.freeze({ x: 120, y: 180, w: 720, h: 600, radius: 30 });

/**
 * The glyph's sun on its grid: its middle and radius.
 */
const GLYPH_SUN = Object.freeze({ x: 585, y: 375, radius: 45 });

/**
 * The points of the glyph's two hills on its grid, joined by one line.
 */
const GLYPH_HILLS: readonly (readonly [number, number])[] = Object.freeze([
  [150, 735],
  [345, 540],
  [510, 705],
  [620, 595],
  [810, 785],
]);

/**
 * The kit's `image` glyph drawn with the pen in the box the card puts it in: its frame, its sun and
 * its two hills, in the kit's one icon line weight, `muted-foreground`. A simpler drawing of the
 * same glyph (the kit's is a filled outline), in the same box.
 */
export function drawPlaceholderGlyph(
  card: ShapePen,
  left: number,
  top: number,
  theme: SceneTheme,
): void {
  const unit = PLACEHOLDER_ICON_SIZE / GLYPH_BOX;
  const at = (x: number, y: number): [number, number] => [left + x * unit, top + y * unit];
  const stroke = { color: theme.muted, width: GLYPH_LINE * unit, cap: "round" as const };
  const [frameX, frameY] = at(GLYPH_FRAME.x, GLYPH_FRAME.y);
  card.roundRect(
    frameX,
    frameY,
    GLYPH_FRAME.w * unit,
    GLYPH_FRAME.h * unit,
    GLYPH_FRAME.radius * unit,
  ).stroke(stroke);
  const [sunX, sunY] = at(GLYPH_SUN.x, GLYPH_SUN.y);
  card.circle(sunX, sunY, GLYPH_SUN.radius * unit).fill({ color: theme.muted });
  const [startX, startY] = at(GLYPH_HILLS[0]?.[0] ?? 0, GLYPH_HILLS[0]?.[1] ?? 0);
  card.moveTo(startX, startY);
  for (const [x, y] of GLYPH_HILLS.slice(1)) card.lineTo(...at(x, y));
  card.stroke(stroke);
}

/**
 * The line the placeholder shows: that the picture is on its way or cannot be shown, else its alt
 * text on one line, or the word for an image, each in the language shown from the catalog (#1826),
 * asked when the placeholder draws.
 */
export function imagePlaceholderText(block: Pick<SceneBlock, "text" | "picture">): string {
  if (block.picture?.state === "missing") return imageWaitingText();
  if (block.picture?.state === "failed") return imageFailedText();
  const alt = block.text.replace(/\s+/g, " ").trim();
  return alt === "" ? imageWord() : alt;
}

/**
 * The decoded picture an image shows, or null while it shows its placeholder.
 */
function shownPicture(block: Pick<SceneBlock, "picture">): PictureBitmap | null {
  const picture = block.picture;
  return picture?.state === "ready" && picture.bitmap !== null ? picture.bitmap : null;
}

/**
 * A shown picture's frame in a theme: no fill, the border its style chooses, its corners.
 */
export function pictureFrame(
  block: Pick<SceneBlock, "style" | "w" | "image">,
  height: number,
  theme: SceneTheme,
): ShapeLook {
  const edges = imageEdges(block.style, block.w, height, isCircle(block));
  const look = shapeLook(IMAGE, block.style, theme, ownLook(theme));
  return {
    ...look,
    fill: null,
    border: edges.border > 0 ? look.border : null,
    borderWidth: edges.border,
    radius: edges.radius,
  };
}

/**
 * Where an image's picture goes: its box, inset by its border so the border rings it, with its
 * corners rounded as the image's are, less the border, and mirrored as the image is flipped
 * (ADR-0218); or null while it shows its placeholder.
 */
export function imagePicture(block: SceneBlock, height: number): PicturePlace | null {
  const bitmap = shownPicture(block);
  if (bitmap === null || !(block.w > 0 && height > 0)) return null;
  const crop = block.image?.crop;
  const edges = imageEdges(block.style, block.w, height, isCircle(block));
  const radius = Math.max(0, edges.radius - edges.border);
  return {
    x: edges.border,
    y: edges.border,
    w: Math.max(1, block.w - edges.border * 2),
    h: Math.max(1, height - edges.border * 2),
    alpha: 1,
    bitmap,
    ...(crop === undefined ? {} : { part: crop }),
    ...(radius > 0 ? { radius } : {}),
    ...(block.flipX === true ? { flipX: true } : {}),
    ...(block.flipY === true ? { flipY: true } : {}),
  };
}

/**
 * The image's drawing.
 */
export const IMAGE_DRAWING: BlockDrawing = Object.freeze({
  kind: "image",
  // Its selection line sits outside its edge, as the reference whiteboard draws it (ADR-0418).
  selectionOffset: "outset",
  grip: null,
  // Its header, drawn only while it is selected or hovered: its name, else the alt text.
  nameLabel: headerLabel(IMAGE, (block) => block.title.trim() === "" ? block.text : block.title),
  clickEdits: false,
  // A selected image with no alt text asks for the Alt chip (#1898); any text, even spaces and
  // line breaks only, is read as none.
  statusChip: (block: SceneBlock) => block.text.trim() === "" ? translate("image.altChip") : null,
  drawShape(
    card: ShapePen,
    block: SceneBlock,
    height: number,
    theme: SceneTheme,
    far: boolean,
  ): void {
    const color = block.picture?.color ?? null;
    // Far out, a shown picture is a tile in its own color; close in, the picture covers the box
    // inside its border, which is drawn here, under the picture (ADR-0124).
    if (shownPicture(block) !== null && (!far || color !== null)) {
      if (far) {
        // A far tile keeps a circle's outline (#1896); any other is a plain tile.
        const circle = isCircle(block);
        const radius = circle ? imageEdges(block.style, block.w, height, true).radius : 0;
        card.roundRect(0, 0, block.w, height, radius).fill({ color: color ?? 0 });
      } else {
        drawBoxBorder(card, block.w, height, pictureFrame(block, height, theme), false);
      }
      return;
    }
    drawCardShape(card, block, height, placeholderLook(block, theme), far);
    if (far) return;
    // The kit card's glyph, centered above the words, where the card puts it.
    const icon = placeholderLayout(block.w, height).icon;
    if (icon !== null) drawPlaceholderGlyph(card, icon.x, icon.y, theme);
  },
  mapLook: (block: Pick<SceneBlock, "style">, theme: SceneTheme): MapLook => ({
    color: placeholderLook(block, theme).border ?? theme.border,
    outline: false,
  }),
  textLook(block: SceneBlock, theme: SceneTheme): TextLook {
    if (shownPicture(block) !== null) return { title: null, body: null };
    const style = textStyle(IMAGE, block.style, theme, ownLook(theme));
    const layout = placeholderLayout(block.w, block.h);
    if (layout.line === null) return { title: null, body: null };
    // The line is cut to the room the card leaves it between its padding, so it never runs out of
    // a strip or over its neighbor (#3025), and centered where the card centers it (#3030).
    const words = fitPlaceholderWords(
      imagePlaceholderText(block),
      block.w - PLACEHOLDER_EDGE * 2,
      layout.padding,
      PLACEHOLDER_TEXT_SIZE,
    );
    if (words === "") return { title: null, body: null };
    const box = pixiFontBox(style.titleFontFamily, PLACEHOLDER_TEXT_SIZE);
    return {
      title: {
        text: words,
        x: layout.line.middle,
        // The glyphs sit in the line's box as the page's line height sets them; the texture's top
        // is `box.above` below the font box's top, which the play reads back (bodyPairPlays.ts).
        y: layout.line.top + glyphDrop(PLACEHOLDER_LINE_HEIGHT, PLACEHOLDER_TEXT_SIZE, box),
        fill: style.color,
        alpha: style.alpha,
        fontFamily: style.titleFontFamily,
        fontSize: PLACEHOLDER_TEXT_SIZE,
        fontWeight: "400",
        align: "center",
      },
      body: null,
    };
  },
  originalSize: (block: SceneBlock) =>
    block.image === undefined ? null : imageSizeWithin(croppedSize(block.image), MAX_ORIGINAL_SIDE),
  picture: imagePicture,
});
