/**
 * @module
 * Contrast checks for the style popover (#130): an explicit text color is read against the fill
 * of every selected block it sits on, and a border against the board, in the light theme and in
 * the dark, and the popover says when either falls under what reads, 4.5:1 for text and 3:1 for
 * a border (WCAG 2's AA). It only says so: the color is still set. A palette name is read in each
 * theme's own value, a custom color as it is, and a fill at an opacity over the board. The board is
 * the ground of its background (#222, ADR-0254) in each theme when it has one, else the theme's.
 *
 * ```mermaid
 * flowchart LR
 *   COLOR["The color chosen"] --> EACH["In light, in dark"]
 *   FILLS["Each selected block's fill over the board"] --> EACH
 *   EACH --> LOWEST["The lowest ratio in each theme"] --> WARN{"Under 4.5:1, or 3:1 for a border?"}
 *   WARN -->|"yes"| SAY["The popover's warning, both ratios"]
 * ```
 */
import { contrastRatio } from "@notorious/common";
import type { SceneBlock } from "@notorious/canvas";
import {
  blockDefinition,
  isBoardColor,
  isHexColor,
  readStyle,
  resolveStyle,
} from "@notorious/model/blocks";
import { BOARD_PALETTE, boardGround, color, type ThemeName } from "@notorious/ui";
import { translate } from "./language.ts";

/**
 * The ratio text must reach on what it sits on.
 */
export const TEXT_CONTRAST = 4.5;

/**
 * The ratio a border must reach on the board.
 */
export const BORDER_CONTRAST = 3;

/**
 * A ratio in each theme.
 */
export interface ThemeRatios {
  readonly light: number;
  readonly dark: number;
}

/**
 * The themes, light first.
 */
const THEME_NAMES: readonly ThemeName[] = Object.freeze(["light", "dark"]);

/**
 * A stored color as a theme draws it, `#rrggbb`: a palette name in the theme's value, a custom
 * color as it is; undefined for `none`, `auto`, mixed or anything else.
 */
export function drawnColor(stored: unknown, theme: ThemeName): string | undefined {
  if (isBoardColor(stored)) return BOARD_PALETTE[theme][stored].fill;
  return typeof stored === "string" && isHexColor(stored) ? stored : undefined;
}

/**
 * The ground of the board in a theme as `#rrggbb`: the board's background when it has one (a name
 * this build does not know is none), else the theme's own canvas.
 */
export function groundOf(background: unknown, theme: ThemeName): string {
  return boardGround(background, theme)?.ground ?? color("canvas", theme);
}

/**
 * `top` at `alpha` laid over `under`, both `#rrggbb`.
 */
function over(top: string, alpha: number, under: string): string {
  const share = Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 1;
  const channel = (at: number) => {
    const mixed = Number.parseInt(top.slice(at, at + 2), 16) * share +
      Number.parseInt(under.slice(at, at + 2), 16) * (1 - share);
    return Math.round(mixed).toString(16).padStart(2, "0");
  };
  return `#${channel(1)}${channel(3)}${channel(5)}`;
}

/**
 * What a block's text sits on in a theme: its fill (its own or its kind's) at its opacity over
 * the board, or the board for a block with no fill.
 */
export function backgroundOf(
  block: SceneBlock,
  theme: ThemeName,
  background: unknown = null,
): string {
  const board = groundOf(background, theme);
  const definition = blockDefinition(block.kind);
  if (definition === undefined) return board;
  const style = resolveStyle(definition, readStyle(definition, block.style));
  const fill = drawnColor(style.fill, theme);
  return fill === undefined ? board : over(fill, style.fillOpacity ?? 1, board);
}

/**
 * The lowest ratio, in each theme, of text in `stored` on the selected blocks; null for a color
 * that is no explicit one (`auto`, mixed, none) or no blocks.
 */
export function textContrast(
  blocks: readonly SceneBlock[],
  stored: unknown,
  background: unknown = null,
): ThemeRatios | null {
  if (blocks.length === 0 || drawnColor(stored, "light") === undefined) return null;
  const lowest = (theme: ThemeName) =>
    Math.min(
      ...blocks.map((block) =>
        contrastRatio(drawnColor(stored, theme), backgroundOf(block, theme, background))
      ),
    );
  return { light: lowest("light"), dark: lowest("dark") };
}

/**
 * The ratio, in each theme, of a border in `stored` on the board; null for a color that is no
 * explicit one.
 */
export function borderContrast(stored: unknown, background: unknown = null): ThemeRatios | null {
  if (drawnColor(stored, "light") === undefined) return null;
  const on = (theme: ThemeName) =>
    contrastRatio(drawnColor(stored, theme), groundOf(background, theme));
  return { light: on("light"), dark: on("dark") };
}

/**
 * A ratio as the warning writes it, cut to a tenth so it never reads higher than it is.
 */
function ratioWords(ratio: number): string {
  return `${(Math.floor(ratio * 10) / 10).toFixed(1)}:1`;
}

/**
 * The warning for `ratios` under `needed` in either theme, or null.
 */
function warningFor(
  ratios: ThemeRatios | null,
  needed: number,
  what: "text" | "border",
): string | null {
  if (ratios === null || THEME_NAMES.every((theme) => ratios[theme] >= needed)) return null;
  return translate("con.warning", {
    light: ratioWords(ratios.light),
    dark: ratioWords(ratios.dark),
    what,
    needed,
  });
}

/**
 * The style popover's warning for the color now of a text color or a border item: text under
 * 4.5:1 on any selected block in either theme, a border under 3:1 on the board; null otherwise.
 */
export function contrastWarning(
  field: string | null,
  value: unknown,
  blocks: readonly SceneBlock[],
  background: unknown = null,
): string | null {
  if (field === "textColor") {
    return warningFor(textContrast(blocks, value, background), TEXT_CONTRAST, "text");
  }
  if (field === "border") {
    return warningFor(borderContrast(value, background), BORDER_CONTRAST, "border");
  }
  return null;
}
