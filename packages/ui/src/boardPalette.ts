/**
 * @module
 * The board palette's tokens (ADR-0055): each of the board's 23 named colors as a fill and the
 * ink drawn on it, with a light and a dark value. A block stores a color by its name
 * (`@notorious/model`'s `BOARD_COLORS`), so the same board reads in both themes: dark keeps each
 * color's hue and changes its lightness, a pale fill becoming a deep one with a light ink. They
 * are Notorious's own until the design kit carries them, as the selection blue is (ADR-0049):
 * `boardPaletteCss()` declares `--board-color-<name>` and `--board-color-<name>-ink` beside the
 * kit's tokens in both themes, the name written with hyphens (`light_yellow` is
 * `--board-color-light-yellow`).
 */
import { ArgumentError } from "@notorious/validation/errors";
import { type ThemeName, THEMES } from "./theme.ts";
import {
  STICKY_EDGE,
  STICKY_PAPER,
  stickyPaperEdgeToken,
  stickyPaperInkToken,
  stickyPaperToken,
} from "./stickyPaper.ts";

/**
 * The board colors' names, in the palette's grid order. The same list as `@notorious/model`'s
 * `BOARD_COLORS`, which the interface cannot import; a test holds the two equal.
 */
export const BOARD_PALETTE_NAMES = Object.freeze(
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
export type BoardPaletteName = (typeof BOARD_PALETTE_NAMES)[number];

/**
 * The sticky colors, in the reference whiteboard's order, two rows of eight: the same list as
 * `@notorious/model`'s
 * `STICKY_COLORS`, which a test holds equal. A sticky takes only these (#214).
 */
export const STICKY_PALETTE_NAMES = Object.freeze(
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
  ] as const satisfies readonly BoardPaletteName[],
);

/**
 * One sticky color's name.
 */
export type StickyPaletteName = (typeof STICKY_PALETTE_NAMES)[number];

/**
 * The colors a text highlight offers (#211): the palette's pale colors and yellow, in the
 * palette's order. The same list as `@notorious/model`'s `HIGHLIGHT_COLORS`, which a test holds
 * equal.
 */
export const HIGHLIGHT_PALETTE_NAMES = Object.freeze(
  [
    "light_yellow",
    "yellow",
    "light_orange",
    "light_pink",
    "light_violet",
    "light_blue",
    "light_cyan",
    "light_green",
  ] as const satisfies readonly BoardPaletteName[],
);

/**
 * One color in one theme: its fill and the ink drawn on it, as `#rrggbb`.
 */
export interface PaletteSwatch {
  readonly fill: string;
  readonly ink: string;
}

/**
 * The palette in one theme.
 */
type PaletteValues = Readonly<Record<BoardPaletteName, PaletteSwatch>>;

/**
 * One swatch, frozen.
 */
function swatch(fill: string, ink: string): PaletteSwatch {
  return Object.freeze({ fill, ink });
}

/**
 * The palette's values in each theme. `white` is the kit's `card` and `light_gray` its
 * `canvas-frame`, and `light_yellow` its amber tone, so a note, a frame and a sticky with no
 * color of their own look as they always have. Every ink is 4.5:1 or better on its fill.
 */
export const BOARD_PALETTE: Readonly<Record<ThemeName, PaletteValues>> = Object.freeze({
  light: Object.freeze({
    white: swatch("#ffffff", "#0a0a0a"),
    light_gray: swatch("#f3f2ef", "#4a4844"),
    gray: swatch("#e1dfdb", "#3a3935"),
    dark_gray: swatch("#6b6a67", "#ffffff"),
    black: swatch("#1c1c1e", "#ffffff"),
    light_yellow: swatch("#fef5d6", "#8a5a00"),
    yellow: swatch("#ffdc5c", "#4a3800"),
    orange: swatch("#ffb26b", "#5a2d00"),
    light_orange: swatch("#ffead6", "#8a4300"),
    red: swatch("#f78a82", "#4a0d08"),
    light_red: swatch("#fde8e6", "#b42318"),
    light_pink: swatch("#fde8f1", "#b4235e"),
    pink: swatch("#f7a8cb", "#520b2a"),
    violet: swatch("#bfaaf7", "#24135c"),
    light_violet: swatch("#efeafd", "#5b3cc4"),
    light_blue: swatch("#e6f0fd", "#1f5fbf"),
    blue: swatch("#78aff7", "#0a1f40"),
    dark_blue: swatch("#2a4d9e", "#ffffff"),
    cyan: swatch("#94e2e8", "#063c40"),
    light_cyan: swatch("#e0f7f8", "#0b5c61"),
    light_green: swatch("#e4f6ea", "#1e7a45"),
    green: swatch("#8fd6a4", "#0b3a1c"),
    dark_green: swatch("#1f6b3d", "#ffffff"),
  }),
  dark: Object.freeze({
    white: swatch("#151517", "#f4f4f1"),
    light_gray: swatch("#18181b", "#c9c7c2"),
    gray: swatch("#2b2b30", "#e4e3df"),
    dark_gray: swatch("#a8a7a3", "#0a0a0b"),
    black: swatch("#e4e3df", "#0a0a0b"),
    light_yellow: swatch("#2a2210", "#f2c46b"),
    yellow: swatch("#574414", "#ffe7a3"),
    orange: swatch("#5e3110", "#ffcfa3"),
    light_orange: swatch("#30200f", "#ffbd85"),
    red: swatch("#6b1f1a", "#ffcac6"),
    light_red: swatch("#2e1311", "#ff8f84"),
    light_pink: swatch("#2c1220", "#f59ac1"),
    pink: swatch("#5e1a3a", "#ffc6df"),
    violet: swatch("#3d2a7a", "#ddd2ff"),
    light_violet: swatch("#1d1830", "#c3b1ff"),
    light_blue: swatch("#111f33", "#8db8f5"),
    blue: swatch("#1d3f73", "#c7defc"),
    dark_blue: swatch("#9cbaf3", "#0a1530"),
    cyan: swatch("#0f4a4f", "#b8f1f5"),
    light_cyan: swatch("#0c2628", "#8fe0e6"),
    light_green: swatch("#12261a", "#7fd89a"),
    green: swatch("#1f5a33", "#c2f0cf"),
    dark_green: swatch("#86d29e", "#08200f"),
  }),
});

/**
 * The custom property a color's fill is declared as, without its leading `--`:
 * `board-color-light-yellow` for `light_yellow`.
 */
export function boardColorToken(name: BoardPaletteName): string {
  return `board-color-${name.replaceAll("_", "-")}`;
}

/**
 * The custom property the ink on a color is declared as, without its leading `--`:
 * `board-color-light-yellow-ink`.
 */
export function boardInkToken(name: BoardPaletteName): string {
  return `${boardColorToken(name)}-ink`;
}

/**
 * Options for `boardPaletteCss()`.
 */
export interface BoardPaletteCssOptions {
  /**
   * Also apply the dark values when the system is dark and the page has not chosen light with
   * `data-theme`, as `tokensCss({ followSystem: true })` does for the kit's colors.
   */
  readonly followSystem?: boolean;
}

/**
 * The declarations of one theme, one per line: each color's fill, then its ink, then each sticky
 * paper and its ink (ADR-0442).
 */
function declarations(theme: ThemeName, indent: string): string {
  const colors = BOARD_PALETTE_NAMES.flatMap((name) => {
    const value = BOARD_PALETTE[theme][name];
    return [
      `${indent}--${boardColorToken(name)}: ${value.fill};`,
      `${indent}--${boardInkToken(name)}: ${value.ink};`,
    ];
  });
  const papers = STICKY_PALETTE_NAMES.flatMap((name) => {
    const value = STICKY_PAPER[theme][name];
    return [
      `${indent}--${stickyPaperToken(name)}: ${value.fill};`,
      `${indent}--${stickyPaperInkToken(name)}: ${value.ink};`,
      `${indent}--${stickyPaperEdgeToken(name)}: ${STICKY_EDGE[theme][name]};`,
    ];
  });
  return [...colors, ...papers].join("\n");
}

/**
 * The palette's tokens as CSS, for the page's style after `tokensCss()`: light on `:root` and
 * `[data-theme="light"]`, dark on `[data-theme="dark"]` (and under a dark system with
 * `followSystem`).
 */
export function boardPaletteCss(options: BoardPaletteCssOptions = {}): string {
  if (typeof options !== "object" || options === null) {
    throw new ArgumentError({ message: "boardPaletteCss takes an options object" });
  }
  const [light, dark] = THEMES;
  const system = options.followSystem === true
    ? `@media (prefers-color-scheme: dark) {\n  :root:not([data-theme="light"]) {\n${
      declarations(dark, "    ")
    }\n  }\n}\n`
    : "";
  return `:root, [data-theme="light"] {\n${declarations(light, "  ")}\n}\n` +
    `[data-theme="dark"] {\n${declarations(dark, "  ")}\n}\n` + system;
}
