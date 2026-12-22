/**
 * @module
 * The board's eleven named backgrounds (#222, ADR-0254): each a ground color and a grid dot
 * color, with a light and a dark value, so a board that names `dark_gray` reads in both themes.
 * A board stores the name only (`@notorious/protocol`'s `BOARD_BACKGROUND_NAMES`, which the
 * interface cannot import; a test holds the two lists equal). Dark keeps each name's meaning and
 * order of lightness: white is the lightest of the dark grounds, black is black, and each pale
 * tint becomes a deep one of the same hue. The ink drawn straight on a ground is not stored here:
 * the app picks black or white by contrast, as it does for a custom fill.
 */
import type { ThemeName } from "./theme.ts";

/**
 * The background names, in the order the board menu offers them after Default.
 */
export const BOARD_BACKGROUND_KEYS = Object.freeze(
  [
    "white",
    "light_gray",
    "gray",
    "dark_gray",
    "black",
    "light_yellow",
    "light_orange",
    "light_pink",
    "light_violet",
    "light_blue",
    "light_green",
  ] as const,
);

/**
 * One background's name.
 */
export type BoardBackgroundKey = (typeof BOARD_BACKGROUND_KEYS)[number];

/**
 * A background in one theme: the ground and the grid dots drawn on it, as `#rrggbb`.
 */
export interface BoardGround {
  readonly ground: string;
  readonly dot: string;
}

/**
 * A background's words for a menu.
 */
export const BOARD_BACKGROUND_LABELS: Readonly<Record<BoardBackgroundKey, string>> = Object
  .freeze({
    white: "White",
    light_gray: "Light gray",
    gray: "Gray",
    dark_gray: "Dark gray",
    black: "Black",
    light_yellow: "Light yellow",
    light_orange: "Light orange",
    light_pink: "Light pink",
    light_violet: "Light violet",
    light_blue: "Light blue",
    light_green: "Light green",
  });

/**
 * One theme's backgrounds.
 */
type ThemeGrounds = Readonly<Record<BoardBackgroundKey, BoardGround>>;

/**
 * Every background in both themes.
 */
export const BOARD_BACKGROUNDS: Readonly<Record<ThemeName, ThemeGrounds>> = Object.freeze({
  light: Object.freeze({
    white: { ground: "#ffffff", dot: "#dcdcda" },
    light_gray: { ground: "#f1f1ef", dot: "#cfcfcb" },
    gray: { ground: "#d4d4d2", dot: "#a9a9a5" },
    dark_gray: { ground: "#52525b", dot: "#7a7a84" },
    black: { ground: "#0a0a0b", dot: "#3a3a40" },
    light_yellow: { ground: "#fdf6d3", dot: "#e0d49a" },
    light_orange: { ground: "#fde6cf", dot: "#e6c29c" },
    light_pink: { ground: "#fbdde8", dot: "#e5b4c8" },
    light_violet: { ground: "#e6dcf7", dot: "#c4b3e3" },
    light_blue: { ground: "#d9eafc", dot: "#a9c8ea" },
    light_green: { ground: "#dcf2dc", dot: "#a8d4a8" },
  }),
  dark: Object.freeze({
    white: { ground: "#26262b", dot: "#3b3b42" },
    light_gray: { ground: "#1f1f23", dot: "#34343a" },
    gray: { ground: "#18181b", dot: "#2c2c32" },
    dark_gray: { ground: "#111113", dot: "#26262b" },
    black: { ground: "#000000", dot: "#1f1f23" },
    light_yellow: { ground: "#3a3418", dot: "#554e2a" },
    light_orange: { ground: "#3d2a17", dot: "#5a4128" },
    light_pink: { ground: "#3d1f2b", dot: "#5a3443" },
    light_violet: { ground: "#2f2644", dot: "#473c63" },
    light_blue: { ground: "#1c2f45", dot: "#31475f" },
    light_green: { ground: "#1d3321", dot: "#31503a" },
  }),
});

/**
 * The names as a set.
 */
const KEYS: ReadonlySet<string> = new Set(BOARD_BACKGROUND_KEYS);

/**
 * Whether a value is the name of a background. A `Set` is read, not an object, so `__proto__` and
 * `constructor` are no names.
 */
export function isBoardBackgroundKey(value: unknown): value is BoardBackgroundKey {
  return typeof value === "string" && KEYS.has(value);
}

/**
 * A background in a theme, or undefined for a name that is none (including `null`, the theme's
 * own ground).
 */
export function boardGround(name: unknown, theme: ThemeName): BoardGround | undefined {
  return isBoardBackgroundKey(name) ? BOARD_BACKGROUNDS[theme][name] : undefined;
}
