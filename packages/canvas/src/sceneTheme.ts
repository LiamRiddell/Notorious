/**
 * @module
 * The colors and fonts the scene draws with, read from the page's design tokens (CSS
 * variables), so the canvas follows the kit and the light or dark theme like the chrome. The
 * board palette (ADR-0055) is read the same way, each named color's fill and ink from its
 * `board-color-<name>` tokens, so a block's stored color name is drawn in the theme's value. The
 * kit's tones' borders are read too, from their `tone-<name>-border` tokens, so a sticky is
 * edged in its color's tone as the page's card edges it (#1318). A note's own colors, the kit's
 * syntax colors and the parts of its card a picture paints (#1227), are read from the tokens the
 * kit's Note draws with.
 */
import { COLOR_TONES, type ColorTone } from "@notorious/model/blocks";
import {
  FALLBACK_NOTE_COLORS,
  FALLBACK_OVERLAY,
  FALLBACK_PALETTE,
  FALLBACK_STICKY_PAPER,
  FALLBACK_THEME,
} from "./sceneThemeFallback.ts";
import { readShadow, type ShadowLayer } from "./paperLift.ts";
import { type LineTokens, readLineTokens } from "./lineTokens.ts";
import { type LinkTokens, readLinkTokens } from "./linkTokens.ts";
// The link kinds reach their tokens through the theme, the one file a kind's drawing may import.
export {
  FALLBACK_LINK_TOKENS,
  linkGap,
  type LinkTokens,
  linkTokensOf,
  plainTextInset,
  siteRowHeight,
} from "./linkTokens.ts";

/**
 * A sticky's paper as the scene draws it (ADR-0442): each sticky color's paper and ink, from the
 * `board-sticky-<name>` tokens, the lift it casts, `shadow-sticky` read into layers, the radius of
 * its corners, `radius-sticky`, in board units, and the wash over its lower half, `sticky-wash`.
 */
export interface StickyPaper {
  /**
   * Each sticky color's paper, by name. A `Map`, so a stored name such as `__proto__` finds
   * nothing.
   */
  readonly colors: ReadonlyMap<string, PaletteColor>;
  readonly lift: readonly ShadowLayer[];
  readonly radius: number;
  readonly wash: Translucent;
  /**
   * The edge a sticky is drawn with, or null for none: paper has no edge, and only forced colors,
   * where the paper is the page's Canvas and casts no lift, edge it in CanvasText.
   */
  readonly edge: number | null;
}

/**
 * One palette color as the scene draws it: its fill and the ink drawn on it, as 0xRRGGBB.
 */
export interface PaletteColor {
  readonly fill: number;
  readonly ink: number;
}

/**
 * The kit's syntax categories, each colored by its `hl-<category>` token, as the kit's Note colors
 * an expression's parts (ADR-0164).
 */
export const SYNTAX_CATEGORIES = Object.freeze(
  [
    "number",
    "unit",
    "keyword",
    "operator",
    "variable",
    "string",
    "function",
    "label",
    "comment",
    "error",
  ] as const,
);

/**
 * The colors a note's card is drawn in beyond its card and text, which a picture of the board
 * paints it with (#1227): the kit's syntax colors by category, a Solve note's icon, the quiet
 * words (an empty title's placeholder, a heading's mark) and the Total strip's fill.
 */
export interface NoteColors {
  /**
   * Each of SYNTAX_CATEGORIES' colors. A `Map`, so a category such as `__proto__` finds nothing.
   */
  readonly syntax: ReadonlyMap<string, number>;
  /**
   * A Solve note's icon, in the signal tone.
   */
  readonly icon: number;
  /**
   * The quiet words, `subtle-foreground`.
   */
  readonly subtle: number;
  /**
   * The Total strip's fill, `muted`.
   */
  readonly strip: number;
}

/**
 * Everything the scene draws with. Colors are 0xRRGGBB numbers, as Pixi takes them.
 */
export interface SceneTheme {
  readonly card: number;
  readonly cardForeground: number;
  readonly border: number;
  readonly sticky: number;
  /**
   * The ink of a sticky with no color of its own, `foreground`, as the kit's Sticky writes its
   * text (#1419), never the amber tone's ink.
   */
  readonly stickyForeground: number;
  readonly frameBorder: number;
  /**
   * The inside of a frame, the kit Frame's region color, so a frame the scene draws (between
   * 30% and 35%, far out, or while its name is edited) looks like the kit's card.
   */
  readonly frameFill: number;
  readonly frameLabel: number;
  readonly selection: number;
  /**
   * The outline of the find bar's matches (#210): an amber, never the selection blue, so a match
   * never looks selected. The selection's color when absent.
   */
  readonly find?: number;
  /**
   * An agent's color on the board (#1809): its holds and selections, never a session's color,
   * `assistant`. The selection's color when absent.
   */
  readonly assistant?: number;
  /**
   * The alignment guides drawn while blocks snap to each other.
   */
  readonly guide: number;
  readonly connector: number;
  readonly muted: number;
  readonly result: number;
  readonly error: number;
  readonly fontSans: string;
  readonly fontMono: string;
  /**
   * The serif typeface a block's style may name.
   */
  readonly fontSerif: string;
  /**
   * The typeface canvas text takes where a block names none (`--font-canvas`, ADR-0415): Noto
   * Sans and the bundled script faces, with no face of the system before the generic family.
   */
  readonly fontCanvas: string;
  /**
   * The typeface Solve lines and code take where a block names none (`--font-canvas-mono`): Noto
   * Sans Mono.
   */
  readonly fontCanvasMono: string;
  /**
   * Colors for other people's and agents' cursors and locks, picked by session.
   */
  readonly peers: readonly number[];
  /**
   * The board palette in this theme, by color name. A `Map`, so a stored name such as
   * `__proto__` finds nothing.
   */
  readonly palette: ReadonlyMap<string, PaletteColor>;
  /**
   * Each kit tone's border in this theme, by tone (#1318): the edge a sticky of a color in that
   * tone is drawn with, the token the page's card edges it with.
   */
  readonly toneBorders: ReadonlyMap<ColorTone, number>;
  /**
   * A note's own colors (#1227); the light theme's when absent.
   */
  readonly note?: NoteColors;
  /**
   * The bars of a skeleton, `skeleton`, where a pointed block's content is not drawn yet
   * (ADR-0434); the border's color when absent.
   */
  readonly skeleton?: number;
  /**
   * The canvas's own color, drawn as a one pixel halo inside the selection line so it shows
   * over any fill, the selection blue included.
   */
  readonly canvas: number;
  /**
   * The ink of what is drawn straight on the board with no fill of its own (a text block's words,
   * a pen stroke's default color) when the board has a background of its own (#222, ADR-0254):
   * black or white, whichever reads better on that ground. The card foreground when absent, which
   * is the ink the theme's own ground takes.
   */
  readonly groundInk?: number;
  /**
   * The fill of the selection's handles and of a padlock's disc (#230): white and the card's
   * color unless a contrast theme says otherwise.
   */
  readonly handle?: number;
  readonly lock?: number;
  /**
   * The width of the selection's outlines in pixels: 1, or 2 when the system asks for more
   * contrast (#230).
   */
  readonly selectionWidth?: number;
  /**
   * The overlay's marks from their tokens (#1724): the handles, the translucent fills of the
   * marquee and of targets, and the opacity of a preview; the light theme's when absent.
   */
  readonly overlay?: OverlayTokens;
  /**
   * A sticky's papers, lift, corners and wash from their tokens (ADR-0442); the light theme's
   * when absent.
   */
  readonly stickyPaper?: StickyPaper;
  /**
   * What the link card and the board link draw with (0.31.0 S1), from their tokens.
   */
  readonly link?: LinkTokens;
  /**
   * What a line's marks, label and flow are drawn with (#1831), from their tokens; the light
   * theme's when absent.
   */
  readonly line?: LineTokens;
}

/**
 * A color with its own opacity, as a token such as `selection-fill` holds it.
 */
export interface Translucent {
  readonly color: number;
  /**
   * From 0 (clear) to 1 (solid).
   */
  readonly alpha: number;
}

/**
 * The overlay's marks, read from their tokens (design specification 4.13 to 4.15).
 */
export interface OverlayTokens {
  /**
   * A handle's fill, `selection-handle`.
   */
  readonly handle: number;
  /**
   * A handle's 1 pixel edge at rest, `handle-stroke`; a hovered handle's edge is the selection's.
   */
  readonly handleStroke: number;
  /**
   * The drop under a handle, `handle-shadow`.
   */
  readonly handleShadow: Translucent;
  /**
   * The marquee's, the lasso's and a drop target's fill, `selection-fill`.
   */
  readonly selectionFill: Translucent;
  /**
   * The fill of blocks a dragged connector crosses and of copies, `selection-fill-strong`.
   */
  readonly selectionFillStrong: Translucent;
  /**
   * The halo of blocks the chat highlights (agent chat 5.27), `assistant-soft`.
   */
  readonly assistantSoft: Translucent;
  /**
   * How far outside a block's edge the chat's halo reaches, in pixels, `selection-halo-width`.
   */
  readonly selectionHaloWidth: number;
  /**
   * The `selection-soft` token, read for the theme; the overlay draws no pressed handle, so nothing fills a handle with it (#3327).
   */
  readonly selectionSoft: number;
  /**
   * The ink on a pill of the selection's color, `selection-foreground`.
   */
  readonly selectionForeground: number;
  /**
   * A status chip's ground and its word (#1898), `warning-soft` and `warning`.
   */
  readonly warningSoft: number;
  readonly warning: number;
  /**
   * What a Code Mode preview's difference is outlined in (#3560): `success` for a block it would add,
   * `warning` (above) for one it would change and `danger` for one it would remove.
   */
  readonly success: number;
  readonly danger: number;
  /**
   * A handle's diameter on screen at rest and under the pointer, in pixels, `handle-size` and
   * `handle-size-hover`.
   */
  readonly handleSize: number;
  readonly handleSizeHover: number;
  /**
   * A connection dot's diameter on screen at rest and under the pointer, `connection-dot-size`
   * and `connection-dot-hover-size` (#1726).
   */
  readonly dotSize: number;
  readonly dotSizeHover: number;
  /**
   * How far outside its edge a kind's selection line sits on screen (ADR-0418), in pixels: on a
   * card's edge, `selection-offset-inset`, and outside a sticky, a shape, a picture or a drawing,
   * `selection-offset-outset`.
   */
  readonly selectionOffsetInset: number;
  readonly selectionOffsetOutset: number;
  /**
   * The rotate handle's disc on screen and its distance from the line's bottom start corner, in
   * pixels, `rotate-handle-size` and `rotate-handle-offset`.
   */
  readonly rotateHandleSize: number;
  readonly rotateHandleOffset: number;
  /**
   * A find match's ring (#1809): its width, the current match's, and its gap outside the block,
   * in pixels, `find-ring-width`, `find-ring-width-current` and `find-ring-gap`.
   */
  readonly findRingWidth: number;
  readonly findRingWidthCurrent: number;
  readonly findRingGap: number;
  /**
   * How far each person's or agent's outline steps out, in pixels, `peer-ring-gap`.
   */
  readonly peerRingGap: number;
  /**
   * The opacity of what a find does not match and of what the eraser marks, `dim-unmatched`.
   */
  readonly dimUnmatched: number;
  /**
   * How long an agent's outline takes to breathe out and back while it works, in milliseconds,
   * `duration-breath`.
   */
  readonly breathMs: number;
  /**
   * How opaque a preview is drawn (a quick create's ghost, a sticky about to be placed),
   * `opacity-dimmed`.
   */
  readonly dimmed: number;
}

/**
 * The custom property a palette color's fill is read from, without its leading `--`:
 * `board-color-light-yellow` for `light_yellow`, as `@notorious/ui` declares it.
 */
export function paletteToken(name: string): string {
  return `board-color-${name.replaceAll("_", "-")}`;
}

/**
 * The custom property a kit tone's border is read from, without its leading `--`:
 * `tone-pink-border` for `pink`, as the kit declares it.
 */
export function toneBorderToken(tone: ColorTone): string {
  return `tone-${tone}-border`;
}

/**
 * Turns a CSS color (`#rgb`, `#rrggbb`, `rgb(r, g, b)`) into a number, or undefined.
 */
export function cssColorToNumber(value: string): number | undefined {
  const text = value.trim();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(text);
  if (short !== null) {
    return Number.parseInt(
      `${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`,
      16,
    );
  }
  const long = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(text);
  const digits = long?.[1];
  if (digits !== undefined) return Number.parseInt(digits, 16);
  const rgb = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/i.exec(text);
  if (rgb === null) return undefined;
  const [red = 0, green = 0, blue = 0] = [rgb[1], rgb[2], rgb[3]].map((part) =>
    Math.min(255, Number(part))
  );
  return (red << 16) | (green << 8) | blue;
}

/**
 * Reads the theme from the tokens on `element` (the page's root), with the fallback for any
 * token that is missing or unreadable.
 */
export function readSceneTheme(read: (token: string) => string): SceneTheme {
  const colorOf = (token: string, fallback: number) => cssColorToNumber(read(token)) ?? fallback;
  const fontOf = (token: string, fallback: string) => read(token).trim() || fallback;
  const fallback = FALLBACK_THEME;
  return {
    card: colorOf("--card", fallback.card),
    cardForeground: colorOf("--card-foreground", fallback.cardForeground),
    border: colorOf("--border", fallback.border),
    // Stickies, frames and the selection take the kit's tones; a sticky's text is in the
    // page's foreground, as the kit's Sticky writes it (#1419).
    sticky: colorOf("--tone-amber-bg", fallback.sticky),
    stickyForeground: colorOf("--foreground", fallback.stickyForeground),
    frameBorder: colorOf("--border-strong", fallback.frameBorder),
    frameFill: colorOf("--canvas-frame", fallback.frameFill),
    frameLabel: colorOf("--muted-foreground", fallback.frameLabel),
    // The selection is the blue people know from a design tool and the reference whiteboard, never
    // the signal color, which reads as an error.
    selection: colorOf("--selection", fallback.selection),
    find: colorOf("--find-match", fallback.find ?? fallback.selection),
    assistant: colorOf("--assistant", fallback.assistant ?? fallback.selection),
    guide: colorOf("--guide", fallback.guide),
    connector: colorOf("--connector", fallback.connector),
    muted: colorOf("--muted-foreground", fallback.muted),
    result: colorOf("--result", fallback.result),
    error: colorOf("--destructive", fallback.error),
    fontSans: fontOf("--font-sans", fallback.fontSans),
    fontMono: fontOf("--font-mono", fallback.fontMono),
    fontSerif: fontOf("--font-serif", fallback.fontSerif),
    fontCanvas: fontOf("--font-canvas", fallback.fontCanvas),
    fontCanvasMono: fontOf("--font-canvas-mono", fallback.fontCanvasMono),
    peers: PEER_TOKENS
      // Each token has its fallback at the same place; the selection blue covers a token
      // added without one.
      .map((token, index) => colorOf(token, fallback.peers[index] ?? fallback.selection)),
    palette: readPalette(colorOf),
    toneBorders: new Map(COLOR_TONES.map((tone) => [
      tone,
      colorOf(`--${toneBorderToken(tone)}`, fallback.toneBorders.get(tone) ?? fallback.border),
    ])),
    note: readNoteColors(colorOf),
    skeleton: colorOf("--skeleton", fallback.border),
    canvas: colorOf("--canvas", fallback.canvas),
    overlay: readOverlayTokens(read),
    stickyPaper: readStickyPaper(read),
    link: readLinkTokens(read),
    line: readLineTokens(read),
  };
}

/**
 * The custom property a sticky color's paper is read from, without its leading `--`:
 * `board-sticky-light-yellow` for `light_yellow`, as `@notorious/ui` declares it.
 */
export function stickyPaperToken(name: string): string {
  return `board-sticky-${name.replaceAll("_", "-")}`;
}

/**
 * A sticky's paper from its tokens, each part falling back to its light value when its token is
 * missing or unreadable: the papers, the lift's layers, the radius (0 included) and the wash.
 */
export function readStickyPaper(read: (token: string) => string): StickyPaper {
  const fallback = FALLBACK_STICKY_PAPER;
  const colorOf = (token: string, other: number) => cssColorToNumber(read(token)) ?? other;
  const colors = new Map<string, PaletteColor>();
  for (const [name, paper] of fallback.colors) {
    const token = `--${stickyPaperToken(name)}`;
    colors.set(
      name,
      Object.freeze({ fill: colorOf(token, paper.fill), ink: colorOf(`${token}-ink`, paper.ink) }),
    );
  }
  const lift = readShadow(read("--shadow-sticky"));
  const radius = /^\s*0(px)?\s*$/.test(read("--radius-sticky"))
    ? 0
    : cssPixels(read("--radius-sticky"), fallback.radius);
  return Object.freeze({
    colors,
    lift: lift.length === 0 ? fallback.lift : lift,
    radius,
    wash: cssTranslucent(read("--sticky-wash")) ?? fallback.wash,
    edge: null,
  });
}

/**
 * Turns a CSS color with an opacity (`rgba(r, g, b, a)`, `#rrggbbaa`, or a solid color, which is
 * fully opaque) into a color and its alpha, or undefined.
 */
export function cssTranslucent(value: string): Translucent | undefined {
  const color = cssColorToNumber(value);
  if (color === undefined) return undefined;
  const text = value.trim();
  const rgba = /^rgba?\([^)]*[\s,/]\s*([0-9.]+)(%?)\s*\)$/i.exec(text);
  const parts = text.match(/[0-9.]+%?/g) ?? [];
  if (rgba !== null && parts.length === 4) {
    const amount = Number(rgba[1]) / (rgba[2] === "%" ? 100 : 1);
    return Number.isFinite(amount) ? { color, alpha: Math.min(1, Math.max(0, amount)) } : undefined;
  }
  const hex = /^#[0-9a-f]{6}([0-9a-f]{2})$/i.exec(text)?.[1];
  return { color, alpha: hex === undefined ? 1 : Number.parseInt(hex, 16) / 255 };
}

/**
 * A length token in CSS pixels (`8px`, or a bare number), or `fallback` for anything else or a
 * length that is not positive.
 */
export function cssPixels(value: string, fallback: number): number {
  const match = /^\s*([0-9.]+)(px)?\s*$/.exec(value);
  const pixels = match === null ? Number.NaN : Number(match[1]);
  return Number.isFinite(pixels) && pixels > 0 ? pixels : fallback;
}

/**
 * A token that is a number from 0 to 1, such as an opacity; `fallback` for anything else.
 */
export function unitOf(value: string, fallback: number): number {
  const text = value.trim();
  const number = text === "" ? Number.NaN : Number(text);
  return number >= 0 && number <= 1 ? number : fallback;
}

/**
 * The overlay's marks from their tokens, each falling back to its light value.
 */
function readOverlayTokens(read: (token: string) => string): OverlayTokens {
  const fallback = FALLBACK_OVERLAY;
  const colorOf = (token: string, other: number) => cssColorToNumber(read(token)) ?? other;
  const translucentOf = (token: string, other: Translucent) => cssTranslucent(read(token)) ?? other;
  const opacity = Number(read("--opacity-dimmed").trim() || Number.NaN);
  // Each token read alone, so one missing token falls back without the others.
  return {
    handle: colorOf("--selection-handle", fallback.handle),
    handleStroke: colorOf("--handle-stroke", fallback.handleStroke),
    handleShadow: translucentOf("--handle-shadow", fallback.handleShadow),
    selectionFill: translucentOf("--selection-fill", fallback.selectionFill),
    selectionFillStrong: translucentOf("--selection-fill-strong", fallback.selectionFillStrong),
    assistantSoft: translucentOf("--assistant-soft", fallback.assistantSoft),
    selectionHaloWidth: cssPixels(read("--selection-halo-width"), fallback.selectionHaloWidth),
    selectionSoft: colorOf("--selection-soft", fallback.selectionSoft),
    selectionForeground: colorOf("--selection-foreground", fallback.selectionForeground),
    warningSoft: colorOf("--warning-soft", fallback.warningSoft),
    warning: colorOf("--warning", fallback.warning),
    success: colorOf("--success", fallback.success),
    danger: colorOf("--danger", fallback.danger),
    handleSize: cssPixels(read("--handle-size"), fallback.handleSize),
    handleSizeHover: cssPixels(read("--handle-size-hover"), fallback.handleSizeHover),
    dotSize: cssPixels(read("--connection-dot-size"), fallback.dotSize),
    dotSizeHover: cssPixels(read("--connection-dot-hover-size"), fallback.dotSizeHover),
    selectionOffsetInset: cssPixels(
      read("--selection-offset-inset"),
      fallback.selectionOffsetInset,
    ),
    selectionOffsetOutset: cssPixels(
      read("--selection-offset-outset"),
      fallback.selectionOffsetOutset,
    ),
    rotateHandleSize: cssPixels(read("--rotate-handle-size"), fallback.rotateHandleSize),
    rotateHandleOffset: cssPixels(read("--rotate-handle-offset"), fallback.rotateHandleOffset),
    findRingWidth: cssPixels(read("--find-ring-width"), fallback.findRingWidth),
    findRingWidthCurrent: cssPixels(
      read("--find-ring-width-current"),
      fallback.findRingWidthCurrent,
    ),
    findRingGap: cssPixels(read("--find-ring-gap"), fallback.findRingGap),
    peerRingGap: cssPixels(read("--peer-ring-gap"), fallback.peerRingGap),
    dimUnmatched: unitOf(read("--dim-unmatched"), fallback.dimUnmatched),
    breathMs: cssPixels(read("--duration-breath").replace("ms", ""), fallback.breathMs),
    dimmed: opacity >= 0 && opacity <= 1 ? opacity : fallback.dimmed,
  };
}

/**
 * A note's colors from their tokens, each falling back to its light value when its token is
 * missing or unreadable.
 */
function readNoteColors(colorOf: (token: string, fallback: number) => number): NoteColors {
  const fallback = FALLBACK_NOTE_COLORS;
  return {
    syntax: new Map(SYNTAX_CATEGORIES.map((category) => [
      category,
      colorOf(`--hl-${category}`, fallback.syntax.get(category) ?? FALLBACK_THEME.cardForeground),
    ])),
    icon: colorOf("--tone-signal-fg", fallback.icon),
    subtle: colorOf("--subtle-foreground", fallback.subtle),
    strip: colorOf("--muted", fallback.strip),
  };
}

/**
 * The palette from its tokens, each fill and ink falling back to its own light value when its
 * token is missing or unreadable.
 */
function readPalette(
  colorOf: (token: string, fallback: number) => number,
): ReadonlyMap<string, PaletteColor> {
  const palette = new Map<string, PaletteColor>();
  for (const [name, fallback] of FALLBACK_PALETTE) {
    const token = `--${paletteToken(name)}`;
    palette.set(
      name,
      Object.freeze({
        fill: colorOf(token, fallback.fill),
        ink: colorOf(`${token}-ink`, fallback.ink),
      }),
    );
  }
  return palette;
}

/**
 * The color for a session's cursor and locks: the same session always gets the same one. The
 * session is hashed with FNV-1a and mixed (#147), so sessions that differ in a letter or two
 * spread over the colors; a plain sum of the letters gives most of them the same one.
 */
export function peerColor(theme: SceneTheme, session: string): number {
  return theme.peers[peerIndex(session, theme.peers.length)] ?? theme.selection;
}

/**
 * The custom properties a peer's color is read from, in the order sessions are spread over them.
 */
export const PEER_TOKENS: readonly string[] = Object.freeze([
  "--tone-blue-fg",
  "--tone-pink-fg",
  "--tone-green-fg",
  "--tone-amber-fg",
  "--tone-violet-fg",
  "--tone-red-fg",
]);

/**
 * Which of `count` colors a session has: its name hashed with FNV-1a and mixed, so the same
 * session always gets the same one (a count under one gives zero).
 */
export function peerIndex(session: string, count: number = PEER_TOKENS.length): number {
  let hash = 0x811c9dc5;
  for (const character of session) {
    hash = Math.imul(hash ^ character.charCodeAt(0), 0x01000193) >>> 0;
  }
  hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b) >>> 0;
  hash = (hash ^ (hash >>> 16)) >>> 0;
  return count >= 1 ? hash % count : 0;
}
