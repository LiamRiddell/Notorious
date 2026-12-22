/**
 * @module
 * The sticky papers' tokens (ADR-0442): each of the 16 sticky colors as the paper a sticky is
 * drawn on and the ink written on it, with a light and a dark value. Light is the reference
 * whiteboard's measured pastels; dark keeps each paper a paper, the same hue at 85% of its light
 * value with the same dark ink, so a sticky still reads as a sticky on the dark board rather than
 * as a dark tile, and Black is a dark gray paper with light ink. `boardPaletteCss()` declares them
 * beside the board palette as `--board-sticky-<name>` and `--board-sticky-<name>-ink`. Only a
 * sticky reads them; a shape or a line of the same name keeps the board palette.
 */
import type { PaletteSwatch, StickyPaletteName } from "./boardPalette.ts";
import type { ThemeName } from "./theme.ts";

/**
 * One paper, frozen.
 */
function paper(fill: string, ink: string): PaletteSwatch {
  return Object.freeze({ fill, ink });
}

/**
 * The reference whiteboard's measured ink on every light paper.
 */
const INK = "#1a1a1a";

/**
 * Each sticky color's paper in each theme. Every ink is 4.5:1 or better on its paper (a test holds
 * it), and the light values equal `@notorious/model`'s `STICKY_PAPER_LIGHT`.
 */
export const STICKY_PAPER: Readonly<
  Record<ThemeName, Readonly<Record<StickyPaletteName, PaletteSwatch>>>
> = Object.freeze({
  light: Object.freeze({
    gray: paper("#f3f5f7", INK),
    light_yellow: paper("#fff79e", INK),
    yellow: paper("#ffe86d", INK),
    orange: paper("#ffb575", INK),
    light_green: paper("#d1f09f", INK),
    green: paper("#b3e65f", INK),
    dark_green: paper("#6ae08d", INK),
    cyan: paper("#81e7de", INK),
    light_pink: paper("#ffd2f2", INK),
    pink: paper("#fd9ae7", INK),
    violet: paper("#b8acfb", INK),
    red: paper("#ff9e9e", INK),
    light_blue: paper("#b2d0fe", INK),
    blue: paper("#9ce6ff", INK),
    dark_blue: paper("#86b4f9", INK),
    black: paper("#151515", "#ffffff"),
  }),
  dark: Object.freeze({
    gray: paper("#cfd0d2", INK),
    light_yellow: paper("#d9d286", INK),
    yellow: paper("#d9c55d", INK),
    orange: paper("#d99a63", INK),
    light_green: paper("#b2cc87", INK),
    green: paper("#98c451", INK),
    dark_green: paper("#5abe78", INK),
    cyan: paper("#6ec4bd", INK),
    light_pink: paper("#d9b2ce", INK),
    pink: paper("#d783c4", INK),
    violet: paper("#9c92d5", INK),
    red: paper("#d98686", INK),
    light_blue: paper("#97b1d8", INK),
    blue: paper("#85c4d9", INK),
    dark_blue: paper("#7299d4", INK),
    black: paper("#333336", "#f4f4f1"),
  }),
});

/**
 * The custom property a sticky color's paper is declared as, without its leading `--`:
 * `board-sticky-light-yellow` for `light_yellow`.
 */
export function stickyPaperToken(name: StickyPaletteName): string {
  return `board-sticky-${name.replaceAll("_", "-")}`;
}

/**
 * The custom property the ink on a sticky paper is declared as, without its leading `--`:
 * `board-sticky-light-yellow-ink`.
 */
export function stickyPaperInkToken(name: StickyPaletteName): string {
  return `${stickyPaperToken(name)}-ink`;
}

/**
 * The 1 px edge each sticky paper's flyout swatch is drawn with (ADR-0461): in light, the reference
 * whiteboard's measured edge of each swatch (a darker hue of the paper); in dark, the dark paper at
 * 70%, so each swatch keeps an edge of its own hue on the dark flyout.
 */
export const STICKY_EDGE: Readonly<
  Record<ThemeName, Readonly<Record<StickyPaletteName, string>>>
> = Object.freeze({
  light: Object.freeze({
    gray: "#908e8e",
    light_yellow: "#ba8a12",
    yellow: "#ba8a12",
    orange: "#da792b",
    light_green: "#759f38",
    green: "#759f38",
    dark_green: "#0fa83c",
    cyan: "#11a293",
    light_pink: "#d55ac8",
    pink: "#d55ac8",
    violet: "#8167e5",
    red: "#db4f4f",
    light_blue: "#5688d3",
    blue: "#0e9dcd",
    dark_blue: "#5688d3",
    black: "#1c1c1e",
  }),
  dark: Object.freeze({
    gray: "#919293",
    light_yellow: "#98935e",
    yellow: "#988a41",
    orange: "#986c45",
    light_green: "#7d8f5e",
    green: "#6a8939",
    dark_green: "#3f8554",
    cyan: "#4d8984",
    light_pink: "#987d90",
    pink: "#965c89",
    violet: "#6d6695",
    red: "#985e5e",
    light_blue: "#6a7c97",
    blue: "#5d8998",
    dark_blue: "#506b94",
    black: "#242426",
  }),
});

/**
 * The custom property a sticky paper's swatch edge is declared as, without its leading `--`:
 * `board-sticky-light-yellow-edge`.
 */
export function stickyPaperEdgeToken(name: StickyPaletteName): string {
  return `${stickyPaperToken(name)}-edge`;
}
