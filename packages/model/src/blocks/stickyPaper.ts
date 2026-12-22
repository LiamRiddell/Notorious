/**
 * @module
 * The paper a sticky is drawn on, by its color's name (ADR-0442): the reference whiteboard's 16
 * measured sticky pastels, light yellow #fff79e first among them, with near black ink, and white on
 * Black. A sticky stores one of the board's color names (`STICKY_COLORS`), and only a sticky draws
 * the name in its paper; a shape, a pen stroke, a connector or a word of the same name keeps the
 * board palette's value, which reference whiteboard's pastels would make unreadable as a line or as
 * text. The values per theme are design tokens in `@notorious/ui` (`board-sticky-<name>` and
 * `board-sticky-<name>-ink`); the model holds the light values the canvas falls back to and a
 * picture of the board paints.
 */
import type { StickyColor } from "../palette.ts";

/**
 * One sticky paper: its fill and the ink written on it, as `#rrggbb`.
 */
export interface StickyPaperColor {
  readonly fill: string;
  readonly ink: string;
}

/**
 * The ink on every light paper: the reference whiteboard's measured #1a1a1a.
 */
const DARK_INK = "#1a1a1a";

/**
 * One paper, frozen.
 */
function paper(fill: string, ink: string = DARK_INK): StickyPaperColor {
  return Object.freeze({ fill, ink });
}

/**
 * Each sticky color's paper in the light theme, measured from the reference whiteboard's picker on
 * 19 November 2026 (fiveStars `parity/kinds/sticky.md`). Every ink reads 8:1 or better on its
 * paper.
 */
export const STICKY_PAPER_LIGHT: Readonly<Record<StickyColor, StickyPaperColor>> = Object.freeze({
  gray: paper("#f3f5f7"),
  light_yellow: paper("#fff79e"),
  yellow: paper("#ffe86d"),
  orange: paper("#ffb575"),
  light_green: paper("#d1f09f"),
  green: paper("#b3e65f"),
  dark_green: paper("#6ae08d"),
  cyan: paper("#81e7de"),
  light_pink: paper("#ffd2f2"),
  pink: paper("#fd9ae7"),
  violet: paper("#b8acfb"),
  red: paper("#ff9e9e"),
  light_blue: paper("#b2d0fe"),
  blue: paper("#9ce6ff"),
  dark_blue: paper("#86b4f9"),
  black: paper("#151515", "#ffffff"),
});
