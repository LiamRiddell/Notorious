/**
 * @module
 * The theme an image of the board is painted in (#130): the light theme, the dark theme, or the
 * theme on screen. A named theme is read from the interface's own token tables, not the page, so
 * an image in light comes out the same whatever the screen shows; the typefaces are the page's,
 * which the tables do not hold.
 *
 * ```mermaid
 * flowchart LR
 *   CHOICE{"light, dark or current"} -->|"current"| SCREEN["The scene's theme"]
 *   CHOICE -->|"light, dark"| TABLES["Token tables: kit colors, board palette"] --> READ["readSceneTheme"]
 * ```
 */
import { readSceneTheme, type SceneTheme } from "@notorious/canvas";
import { groundLook, sceneWithGround } from "./boardBackground.ts";
import {
  BOARD_PALETTE,
  BOARD_PALETTE_NAMES,
  boardColorToken,
  boardInkToken,
  color,
  isColor,
  type ThemeName,
} from "@notorious/ui";

/**
 * The themes an image may be painted in.
 */
export const IMAGE_THEMES = Object.freeze(["light", "dark", "current"] as const);

/**
 * One of them.
 */
export type ImageTheme = (typeof IMAGE_THEMES)[number];

/**
 * Each board color's tokens in one theme: its fill's and its ink's custom property, without
 * the leading `--`, to their values.
 */
function paletteTokens(theme: ThemeName): ReadonlyMap<string, string> {
  return new Map(BOARD_PALETTE_NAMES.flatMap((name) => [
    [boardColorToken(name), BOARD_PALETTE[theme][name].fill],
    [boardInkToken(name), BOARD_PALETTE[theme][name].ink],
  ]));
}

/**
 * A token's value in a theme, as the page would compute it: a kit color or a board color; empty
 * for anything else, which reads as the scene's fallback.
 */
export function tokenIn(theme: ThemeName, token: string): string {
  const name = token.startsWith("--") ? token.slice(2) : token;
  const board = paletteTokens(theme).get(name);
  if (board !== undefined) return board;
  return isColor(name) ? color(name, theme) : "";
}

/**
 * The scene theme an image is painted in: the one on screen for `current` (which already carries
 * the board's background), else the named theme from the token tables with the screen's typefaces,
 * on the board's background in that theme when it has one (#222, ADR-0254).
 */
export function imageTheme(
  choice: ImageTheme,
  current: SceneTheme,
  background: unknown = null,
): SceneTheme {
  if (choice === "current") return current;
  const read = readSceneTheme((token) => tokenIn(choice, token));
  return sceneWithGround({
    ...read,
    fontSans: current.fontSans,
    fontSerif: current.fontSerif,
    fontMono: current.fontMono,
    fontCanvas: current.fontCanvas,
    fontCanvasMono: current.fontCanvasMono,
  }, groundLook(background, choice));
}
