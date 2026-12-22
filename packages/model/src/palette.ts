/**
 * @module
 * The board's colors, by name (ADR-0055). One palette of 23 colors serves fills, borders, lines
 * and text, in the reference whiteboard's grid order, and stickies take 16 of them, the reference
 * whiteboard's sticky colors, chosen for readability. A block stores a palette color by its name,
 * and each theme draws the name in its own value, so a board reads in light and in dark; a custom
 * color is stored as `#rrggbb` and drawn as it is. The values per theme are design tokens in
 * `@notorious/ui` (`board-color-<name>` and `board-color-<name>-ink`); the model holds only the
 * names and the light values exports write, and imports nothing from the interface.
 *
 * Names from outside are looked up in a `Set`, never read as properties, so `__proto__`,
 * `constructor`, an upper-case name or one spelled with a Cyrillic look-alike letter is no color.
 */
import { contrastRatio, relativeLuminance } from "@notorious/common";

/**
 * Every board color, in the order the palette's grid shows them, eight to a row after "No color".
 */
export const BOARD_COLORS = Object.freeze(
  [
    "white",
    "light_gray",
    "gray",
    "dark_gray",
    "black",
    "light_yellow",
    "yellow",
    "orange",
    "light_orange",
    "red",
    "light_red",
    "light_pink",
    "pink",
    "violet",
    "light_violet",
    "light_blue",
    "blue",
    "dark_blue",
    "cyan",
    "light_cyan",
    "light_green",
    "green",
    "dark_green",
  ] as const,
);

/**
 * One board color's name.
 */
export type BoardColor = (typeof BOARD_COLORS)[number];

/**
 * The sticky colors, in the reference whiteboard's order (its Sticky Note API lists the same 16
 * names), two rows of eight. Each is also a board color; a sticky draws its name in its own paper
 * (blocks/stickyPaper.ts, ADR-0442), and every other block in the board palette's value.
 */
export const STICKY_COLORS = Object.freeze(
  [
    "gray",
    "light_yellow",
    "yellow",
    "orange",
    "light_green",
    "green",
    "dark_green",
    "cyan",
    "light_pink",
    "pink",
    "violet",
    "red",
    "light_blue",
    "blue",
    "dark_blue",
    "black",
  ] as const satisfies readonly BoardColor[],
);

/**
 * One sticky color's name.
 */
export type StickyColor = (typeof STICKY_COLORS)[number];

/**
 * The color a new sticky takes, as in the reference whiteboard.
 */
export const DEFAULT_STICKY_COLOR: StickyColor = "light_yellow";

/**
 * The design kit's color tones (`tone-<name>-bg`, `tone-<name>-border`, `tone-<name>-fg`), the
 * families a sticky color belongs to by hue (#1318).
 */
export const COLOR_TONES = Object.freeze(
  ["neutral", "amber", "signal", "green", "blue", "violet", "pink", "red"] as const,
);

/**
 * One of the kit's color tones.
 */
export type ColorTone = (typeof COLOR_TONES)[number];

/**
 * Each sticky color's tone (#1318): the kit tone of its hue, whose border token edges the sticky
 * on the page and on the canvas alike, as the kit's board card edges a sticky in its tone's
 * border. The pale colors are their tone's ground exactly (light yellow is amber's, light green
 * green's, light blue blue's, light pink pink's), so each takes the edge the kit draws round it.
 * Grays and black are neutral, orange is the signal tone and cyan, which the kit has no tone for,
 * is blue.
 */
export const STICKY_COLOR_TONES: Readonly<Record<StickyColor, ColorTone>> = Object.freeze({
  gray: "neutral",
  light_yellow: "amber",
  yellow: "amber",
  orange: "signal",
  light_green: "green",
  green: "green",
  dark_green: "green",
  cyan: "blue",
  light_pink: "pink",
  pink: "pink",
  violet: "violet",
  red: "red",
  light_blue: "blue",
  blue: "blue",
  dark_blue: "blue",
  black: "neutral",
});

/**
 * The sticky colors' tones, for names from outside: a `Map`, so `__proto__` finds nothing.
 */
const STICKY_TONE_MAP: ReadonlyMap<string, ColorTone> = new Map(
  STICKY_COLORS.map((color) => [color, STICKY_COLOR_TONES[color]]),
);

/**
 * The tone a sticky of this color is edged in (#1318): its color's tone, and the default color's,
 * amber, for anything that is no sticky color (unset, a board color stickies do not take, a
 * look-alike name).
 */
export function stickyColorTone(color: unknown): ColorTone {
  const tone = typeof color === "string" ? STICKY_TONE_MAP.get(color) : undefined;
  return tone ?? STICKY_COLOR_TONES[DEFAULT_STICKY_COLOR];
}

/**
 * The board colors, for names from outside.
 */
const BOARD_COLOR_SET: ReadonlySet<string> = new Set(BOARD_COLORS);

/**
 * The sticky colors, for names from outside.
 */
const STICKY_COLOR_SET: ReadonlySet<string> = new Set(STICKY_COLORS);

/**
 * Whether a value names a board color: exactly one of BOARD_COLORS, in lower case.
 */
export function isBoardColor(value: unknown): value is BoardColor {
  return typeof value === "string" && BOARD_COLOR_SET.has(value);
}

/**
 * Whether a value names a sticky color: exactly one of STICKY_COLORS, in lower case.
 */
export function isStickyColor(value: unknown): value is StickyColor {
  return typeof value === "string" && STICKY_COLOR_SET.has(value);
}

/**
 * A color's name as a person reads it: "light_yellow" is "Light yellow".
 */
export function colorLabel(name: BoardColor): string {
  const words = name.replaceAll("_", " ");
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

/**
 * Each board color's light theme fill, as `#rrggbb`: what an export writes for the name, since a
 * file read elsewhere has no theme, and what the canvas draws when its token cannot be read. The
 * same values as the `board-color-<name>` tokens' light values in `@notorious/ui`, which a test
 * holds equal.
 */
export const BOARD_COLOR_LIGHT: Readonly<Record<BoardColor, string>> = Object.freeze({
  white: "#ffffff",
  light_gray: "#f3f2ef",
  gray: "#e1dfdb",
  dark_gray: "#6b6a67",
  black: "#1c1c1e",
  light_yellow: "#fef5d6",
  yellow: "#ffdc5c",
  orange: "#ffb26b",
  light_orange: "#ffead6",
  red: "#f78a82",
  light_red: "#fde8e6",
  light_pink: "#fde8f1",
  pink: "#f7a8cb",
  violet: "#bfaaf7",
  light_violet: "#efeafd",
  light_blue: "#e6f0fd",
  blue: "#78aff7",
  dark_blue: "#2a4d9e",
  cyan: "#94e2e8",
  light_cyan: "#e0f7f8",
  light_green: "#e4f6ea",
  green: "#8fd6a4",
  dark_green: "#1f6b3d",
});

/**
 * Each board color's light theme ink: the text drawn on it, 4.5:1 or better. The same values as
 * the `board-color-<name>-ink` tokens' light values.
 */
export const BOARD_INK_LIGHT: Readonly<Record<BoardColor, string>> = Object.freeze({
  white: "#0a0a0a",
  light_gray: "#4a4844",
  gray: "#3a3935",
  dark_gray: "#ffffff",
  black: "#ffffff",
  light_yellow: "#8a5a00",
  yellow: "#4a3800",
  orange: "#5a2d00",
  light_orange: "#8a4300",
  red: "#4a0d08",
  light_red: "#b42318",
  light_pink: "#b4235e",
  pink: "#520b2a",
  violet: "#24135c",
  light_violet: "#5b3cc4",
  light_blue: "#1f5fbf",
  blue: "#0a1f40",
  dark_blue: "#ffffff",
  cyan: "#063c40",
  light_cyan: "#0b5c61",
  light_green: "#1e7a45",
  green: "#0b3a1c",
  dark_green: "#ffffff",
});

/**
 * The two inks text takes on a custom fill: black and white. Between them one is 4.58:1 or better
 * on any color (the two are equal at a luminance of 0.18); the kit's near black, #0a0a0a, would
 * fall to 4.45:1 there.
 */
export const CUSTOM_INKS = Object.freeze({ dark: "#000000", light: "#ffffff" } as const);

/**
 * The ink drawn on a custom `#rrggbb` fill when the text color is `auto` (#130): of the two inks,
 * the one that contrasts more with it, which is 4.5:1 or better on every color there is. Black
 * for anything that is no color.
 */
export function customInk(fill: unknown): "#000000" | "#ffffff" {
  const dark = contrastRatio(fill, CUSTOM_INKS.dark);
  const light = contrastRatio(fill, CUSTOM_INKS.light);
  return light > dark ? CUSTOM_INKS.light : CUSTOM_INKS.dark;
}

/**
 * The colors a highlight offers (#211, ADR-0121): the palette's pale colors and yellow, the
 * highlighter's own, in the palette's order. The text color each theme draws on a white card
 * reads 4.5:1 or better on every one of them in both themes, which a test holds.
 */
export const HIGHLIGHT_COLORS = Object.freeze(
  [
    "light_yellow",
    "yellow",
    "light_orange",
    "light_pink",
    "light_violet",
    "light_blue",
    "light_cyan",
    "light_green",
  ] as const satisfies readonly BoardColor[],
);

/**
 * One highlight color's name.
 */
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number];

/**
 * The highlight colors, for names from outside.
 */
const HIGHLIGHT_COLOR_SET: ReadonlySet<string> = new Set(HIGHLIGHT_COLORS);

/**
 * Whether a value names a highlight color: exactly one of HIGHLIGHT_COLORS.
 */
export function isHighlightColor(value: unknown): value is HighlightColor {
  return typeof value === "string" && HIGHLIGHT_COLOR_SET.has(value);
}

/**
 * The ink highlighted text is drawn in when no color mark of its own says (#211): the ink a
 * palette color pairs with its fill (`palette`), or black or white on a custom color (`custom`).
 */
export type HighlightInk =
  | { readonly palette: BoardColor }
  | { readonly custom: "#000000" | "#ffffff" };

/**
 * What highlighted text with no color of its own is drawn in, so it reads 4.5:1 or better on its
 * highlight in both themes whatever the block's own ink (a shape's white ink on a dark fill would
 * vanish on a pale highlight): on a highlight color, the ink of `white`, which is the text color
 * the theme draws on a card; on any other palette color, that color's own ink; on a custom color,
 * black or white, whichever contrasts more. Null for a value that is no color.
 */
export function highlightInk(highlight: unknown): HighlightInk | null {
  if (isHighlightColor(highlight)) return { palette: "white" };
  if (isBoardColor(highlight)) return { palette: highlight };
  if (typeof highlight !== "string" || Number.isNaN(relativeLuminance(highlight))) return null;
  return { custom: customInk(highlight) };
}
