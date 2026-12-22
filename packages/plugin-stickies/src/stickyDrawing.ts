/**
 * @module
 * How the canvas draws a sticky: paper, as the reference whiteboard draws it (ADR-0442), in its
 * color's paper with no edge, square corners, a light wash over its lower half and one soft lift
 * under it, which the sprite casts from a shared texture; a plain tile in the paper far out, with
 * no wash or lift. Its text is centered in the paper's ink (#213, #214); a sticky with no color of
 * its own is on light yellow paper, and each line's glyphs sit in the middle of
 * its line height, as the card's `line-height` sets them (lineBox.ts), on the canvas and in an
 * exported picture alike. A sticky keeps its stored
 * width and height, and its text is fitted inside it (#106): with font size Auto, the largest
 * size on the ladder that fits (textFit.ts); with a size set, that size, clipped with a fade. The
 * kit's card above 35% fits with `stickyFit` too, so both levels draw the same size. A click on a
 * selected sticky edits it, and its original size is a new sticky's. With Show author on (#206) the
 * last line of its room holds who last changed its text, bottom left in 11 unit regular type, and
 * the text is fitted above it, on the page, the canvas and an exported image alike.
 * A sticky with tags keeps a row above that foot for their chips (ADR-0123), which the kit's card
 * draws; the canvas, below 35%, leaves the row empty, as the reference whiteboard hides tags far
 * out. The tags are the board's data, read with the stickies plugin on or off; the row's room is
 * the canvas's (`CHIP_ROW`), which the copied image places the chips in too. The stickies plugin
 * hands this drawing to the page (`stickiesPage.ts`, #1544).
 */
import { hexToColor, mutedInk } from "@notorious/common";
import {
  authorLabel,
  type AuthorWords,
  customInk,
  DEFAULT_STICKY_COLOR,
  ENGLISH_AUTHOR_WORDS,
  isHexColor,
  isStickyColor,
  resolveStyle,
} from "@notorious/model/blocks";
import {
  type BlockDrawing,
  cardMapLook,
  type CharacterWidth,
  CHIP_ROW,
  drawCardShape,
  FALLBACK_STICKY_PAPER,
  type FitRange,
  fitText,
  fontOf,
  fontWidths,
  type MapLook,
  type OwnLook,
  type PaperLift,
  type SceneBlock,
  type SceneTheme,
  type ShapeLook,
  shapeLook,
  type ShapePen,
  type StickyPaper,
  styleFor,
  TEXT_LEADING,
  textAtSize,
  type TextFit,
  type TextLook,
  textStyle,
  type ThemeFonts,
} from "@notorious/canvas/plugin";
import { STICKY } from "./stickyDefinition.ts";

/**
 * The room round a sticky's text, in board units: `sticky-padding`, the reference whiteboard's
 * measured 24 on each side (ADR-0442).
 */
export const STICKY_PADDING = 24;

/**
 * The width of the kit Sticky's border, in board units: none, as paper has no edge (ADR-0442).
 */
export const STICKY_BORDER = 0;

/**
 * The room round a sticky's text, in board units: the kit Sticky's padding inside its border, so
 * the text is fitted to the width the page wraps it at (#694). Fitted to the padding alone, a
 * word 2 units wider than the room was fitted at a size the page could not show whole.
 */
export const STICKY_INSET = STICKY_PADDING + STICKY_BORDER;

/**
 * The room a sticky's row of tags takes at its bottom, in board units (ADR-0123): a chip 20 high
 * and the gap above it. Its text is fitted in what is left, on the page and on the canvas alike.
 */
export const STICKY_TAG_ROW = CHIP_ROW;

/**
 * The room kept at the bottom of a sticky for its tags: a row when it shows any, none otherwise.
 */
export function stickyTagRoom(block: Pick<SceneBlock, "chips">): number {
  return block.chips !== undefined && block.chips.length > 0 ? STICKY_TAG_ROW : 0;
}

/**
 * A sticky's line height as a share of its type size, on the page and on the canvas alike: the
 * reference whiteboard's measured 1.375 (64 on 88, 40 on 55, 12 on 17, ADR-0442).
 */
export const STICKY_LEADING = 1.375;

/**
 * The sizes a sticky's text is fitted over with font size Auto: every whole size from 6 to 64, as
 * the reference whiteboard fits a sticky, 64 for one short word and on down to 6 for a long text
 * (ADR-0442).
 */
export const STICKY_FIT_SIZES: FitRange = Object.freeze({ smallest: 6, largest: 64 });

/**
 * The size of a sticky's author line, in board units: 13, the kit's `text-caption`, which reads at
 * 100% where the 11 the reference whiteboard prints did not (#1820).
 */
export const STICKY_AUTHOR_SIZE = 13;

/**
 * The room a sticky's author line takes at its foot while it shows one, in board units: its line
 * (the type size at the sticky's leading, rounded up) and a gap of 4 above it. The text is fitted
 * in the room above this.
 */
export const STICKY_AUTHOR_ROOM = Math.ceil(STICKY_AUTHOR_SIZE * TEXT_LEADING) + 4;

/**
 * Whether a sticky with this style shows its author.
 */
export function stickyShowsAuthor(style: SceneBlock["style"]): boolean {
  return resolveStyle(STICKY, styleFor(STICKY, style)).showAuthor === true;
}

/**
 * The room below a sticky's text its author line takes: STICKY_AUTHOR_ROOM while it shows its
 * author, none otherwise. The page and the canvas both fit and place the text above it.
 */
export function stickyAuthorRoom(style: SceneBlock["style"]): number {
  return stickyShowsAuthor(style) ? STICKY_AUTHOR_ROOM : 0;
}

/**
 * A sticky's text fitted inside it, with the text the lines index into and where its bold title
 * ends in it.
 */
export type StickyFit = TextFit & { readonly text: string; readonly titleEnd: number };

/**
 * The paper the theme draws stickies on (ADR-0442), the light theme's when it carries none.
 */
function paperOf(theme: Pick<SceneTheme, "stickyPaper">): StickyPaper {
  return theme.stickyPaper ?? FALLBACK_STICKY_PAPER;
}

/**
 * The paper a sticky with this style is drawn on and the ink written on it, as 0xRRGGBB
 * (ADR-0442): its sticky color's paper, light yellow's for none or for a name a sticky does not
 * take, and a custom color as stored with black or white ink, whichever reads better (#1800).
 */
export function stickyPaperColor(
  style: unknown,
  theme: Pick<SceneTheme, "stickyPaper">,
): { readonly fill: number; readonly ink: number } {
  const fill = styleFor(STICKY, style).fill;
  if (typeof fill === "string" && isHexColor(fill)) {
    return { fill: hexToColor(fill), ink: hexToColor(customInk(fill)) };
  }
  const name = isStickyColor(fill) ? fill : DEFAULT_STICKY_COLOR;
  const papers = paperOf(theme).colors;
  return papers.get(name) ?? FALLBACK_PAPER;
}

/**
 * The default paper as the model holds it, for a theme whose papers lack it.
 */
const FALLBACK_PAPER = FALLBACK_STICKY_PAPER.colors.get(DEFAULT_STICKY_COLOR) ??
  { fill: 0xfff79e, ink: 0x1a1a1a };

/**
 * The sticky's own look in a theme (ADR-0442): its paper with no edge, the theme's square corners,
 * the paper's ink for its text, its lines in the sans at 14.
 */
function ownLook(theme: SceneTheme, style: unknown): OwnLook {
  const paper = stickyPaperColor(style, theme);
  return {
    fill: paper.fill,
    border: paper.fill,
    borderWidth: 0,
    radius: paperOf(theme).radius,
    foreground: paper.ink,
    font: "sans",
    textSize: 14,
  };
}

/**
 * A sticky's shape as drawn: its paper, never the board palette's value of its color's name, with
 * no edge whatever its style says, except the theme's in forced colors.
 */
export function stickyShapeLook(style: unknown, theme: SceneTheme): ShapeLook {
  const own = ownLook(theme, style);
  const edge = paperOf(theme).edge;
  return {
    ...shapeLook(STICKY, style, theme, own),
    fill: own.fill,
    border: edge,
    borderAlpha: 1,
    borderWidth: edge === null ? 0 : 1,
  };
}

/**
 * A sticky's text as drawn: in its paper's ink unless it names a text color of its own.
 */
export function stickyTextStyle(style: unknown, theme: SceneTheme): ReturnType<typeof textStyle> {
  const own = ownLook(theme, style);
  const drawn = textStyle(STICKY, style, theme, own);
  return styleFor(STICKY, style).textColor === undefined
    ? { ...drawn, color: own.foreground }
    : drawn;
}

/**
 * How many bands the wash over a sticky's lower half is drawn in on the canvas: each a solid
 * fill a little stronger toward the foot, so the GPU draws it with no gradient or texture.
 */
export const WASH_BANDS = 6;

/**
 * Draws the wash over a sticky's lower half (ADR-0442): WASH_BANDS bands from the middle to the
 * foot, each over the last, so the foot reaches the wash's own opacity, `sticky-wash`.
 */
export function drawWash(card: ShapePen, w: number, h: number, theme: SceneTheme): void {
  const wash = paperOf(theme).wash;
  if (!(wash.alpha > 0) || !(w > 0) || !(h > 0)) return;
  // Each band's opacity, so the bands over the foot add up to the wash's.
  const alpha = 1 - (1 - Math.min(1, wash.alpha)) ** (1 / WASH_BANDS);
  const half = h / 2;
  for (let band = 0; band < WASH_BANDS; band++) {
    const top = half + (half * band) / WASH_BANDS;
    card.rect(0, top, w, h - top).fill({ color: wash.color, alpha });
  }
}

/**
 * Each theme's paper lift, made once, so a sticky drawn again hands the sprite the same lift.
 */
const LIFTS = new WeakMap<StickyPaper, PaperLift>();

/**
 * The lift a sticky casts (ADR-0442): the theme's `shadow-sticky` round its square corners.
 */
export function stickyLift(theme: Pick<SceneTheme, "stickyPaper">): PaperLift {
  const paper = paperOf(theme);
  const known = LIFTS.get(paper);
  if (known !== undefined) return known;
  const lift = Object.freeze({ layers: paper.lift, radius: paper.radius });
  LIFTS.set(paper, lift);
  return lift;
}

/**
 * A sticky's text as one: its title, when it has one, as a first line over its text, with where
 * the bold title ends, as the kit's card joins them.
 */
export function stickyText(
  block: Pick<SceneBlock, "title" | "text">,
): { readonly text: string; readonly titleEnd: number } {
  const titled = block.title.trim() !== "";
  const texted = block.text.trim() !== "";
  if (!titled) return { text: texted ? block.text : "", titleEnd: 0 };
  if (!texted) return { text: block.title, titleEnd: block.title.length };
  return { text: `${block.title}\n${block.text}`, titleEnd: block.title.length };
}

/**
 * A sticky's text fitted inside it (#106): in its stored width and height less the padding, at
 * the largest size on the ladder that fits with font size Auto, or at the size its style sets,
 * wrapped and clipped. The kit's card and the canvas both draw from this, so they agree at every
 * zoom. `measure` gives a typeface's character widths.
 */
export function stickyFit(
  block: Pick<SceneBlock, "w" | "h" | "title" | "text" | "style" | "chips">,
  theme: ThemeFonts,
  measure: (family: string) => CharacterWidth = fontWidths,
): StickyFit {
  const resolved = resolveStyle(STICKY, styleFor(STICKY, block.style));
  const { text, titleEnd } = stickyText(block);
  // The author line, when shown, takes the foot of the room (#206), and the tags the row above it.
  const box = {
    w: block.w - STICKY_INSET * 2,
    h: block.h - STICKY_INSET * 2 - stickyAuthorRoom(block.style) - stickyTagRoom(block),
  };
  const style = { leading: STICKY_LEADING, titleEnd };
  // Measured in the face the text is drawn in (parity_20): the canvas face, Noto Sans, when the
  // sticky names none (ADR-0415), never the "sans" id older boards stored, which is another face.
  const named = styleFor(STICKY, block.style).fontFamily;
  const widths = measure(named === undefined ? theme.fontCanvas : fontOf(named, theme));
  const size = resolved.fontSize;
  const fit = typeof size === "number"
    ? textAtSize(text, box, style, size, widths)
    : fitText(text, box, style, widths, STICKY_FIT_SIZES);
  return { ...fit, text, titleEnd };
}

/**
 * The words the canvas puts round an author's name: the catalog's once the page joins them
 * (`joinStickyAuthorWords`), English until then (a test, a picture painted off the page).
 */
let authorWords: AuthorWords = ENGLISH_AUTHOR_WORDS;

/**
 * Hands the canvas the catalog's author words (#1891), as the page's composition does, so the
 * middle form, the card and an exported picture print the same label.
 */
export function joinStickyAuthorWords(words: AuthorWords): void {
  authorWords = words;
}

/**
 * A sticky's author line as the title slot draws it: the label cut with an ellipsis to the width
 * of the room, in the text's ink muted toward the paper (a solid color, no opacity, 4.5 to 1 or
 * better on every paper), regular, bottom left inside the padding.
 */
function authorLine(
  block: SceneBlock,
  style: ReturnType<typeof textStyle>,
  theme: SceneTheme,
): NonNullable<TextLook["title"]> {
  const room = Math.max(0, block.w - STICKY_INSET * 2);
  const widths = fontWidths(style.titleFontFamily);
  return {
    text: cutToWidth(authorLabel(block.author, authorWords), room, STICKY_AUTHOR_SIZE, widths),
    x: STICKY_INSET,
    y: block.h - STICKY_INSET - Math.ceil(STICKY_AUTHOR_SIZE * TEXT_LEADING),
    fill: mutedInk(style.color, stickyPaperColor(block.style, theme).fill),
    alpha: style.alpha,
    fontFamily: style.titleFontFamily,
    fontSize: STICKY_AUTHOR_SIZE,
    align: "left",
    fontWeight: "400",
  };
}

/**
 * `text` cut so it is no wider than `room` at `size`, ending in an ellipsis when it was cut, never
 * between the two halves of a character. A room too small for one character gives the ellipsis.
 */
export function cutToWidth(
  text: string,
  room: number,
  size: number,
  measure: CharacterWidth,
): string {
  const characters = Array.from(text);
  const width = (parts: readonly string[]) =>
    parts.reduce((sum, character) => sum + measure(character, false, size), 0);
  if (width(characters) <= room) return text;
  const ellipsis = measure("…", false, size);
  const kept: string[] = [];
  let used = ellipsis;
  for (const character of characters) {
    used += measure(character, false, size);
    if (used > room) break;
    kept.push(character);
  }
  return `${kept.join("")}…`;
}

/**
 * The sticky's drawing.
 */
export const STICKY_DRAWING: BlockDrawing = Object.freeze({
  kind: "sticky",
  // Its selection line sits outside its edge, as the reference whiteboard draws it (ADR-0418).
  selectionOffset: "outset",
  // Its corners are square, as the reference whiteboard's paper is (ADR-0442).
  selectionRadius: 0,
  grip: null,
  nameLabel: null,
  clickEdits: true,
  drawShape(
    card: ShapePen,
    block: SceneBlock,
    height: number,
    theme: SceneTheme,
    far: boolean,
  ): void {
    drawCardShape(card, block, height, stickyShapeLook(block.style, theme), far);
    // The wash is a few pixels far out, so a far tile stays one fill.
    if (!far) drawWash(card, block.w, height, theme);
  },
  // Paper casts its lift; a sticky with no area casts none.
  lift: (block: SceneBlock, theme: SceneTheme): PaperLift | null =>
    block.w > 0 && block.h > 0 ? stickyLift(theme) : null,
  mapLook: (block: Pick<SceneBlock, "style">, theme: SceneTheme): MapLook =>
    cardMapLook(stickyShapeLook(block.style, theme), theme),
  textLook(block: SceneBlock, theme: SceneTheme): TextLook {
    const fit = stickyFit(block, theme);
    const style = stickyTextStyle(block.style, theme);
    const author = stickyAuthorRoom(block.style);
    const room = author + stickyTagRoom(block);
    const look: TextLook = {
      title: null,
      body: { ...style, fontSize: fit.fontSize },
      fitted: { fit, inset: STICKY_INSET },
    };
    if (room === 0) return look;
    // Shown, the author is the title slot's one line at the foot, the tags' row is above it, and
    // the text is placed above both.
    return {
      ...look,
      ...(author === 0 ? {} : { title: authorLine(block, style, theme) }),
      box: { x: 0, y: 0, w: block.w, h: block.h - room },
    };
  },
  // The model's answer, the S of the shape it is nearest (#1891), so the menu, the drawing and
  // the model agree on Scale to original size.
  originalSize: (block: SceneBlock) => STICKY.originalSize(block),
});
