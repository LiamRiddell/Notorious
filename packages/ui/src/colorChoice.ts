/**
 * @module
 * The pure parts of choosing a color (#202): reading what a person types into the hex field,
 * the board's recent custom colors, how the arrow keys move through a grid of swatches, and each
 * swatch's name for assistive technology. The style popover (react/boardStylePopover.tsx)
 * draws them; keeping them here tests them without drawing.
 *
 * ```mermaid
 * flowchart LR
 *   TYPED["Typed: ' ABC '"] --> PARSE["parseHexInput"] --> STORED["#aabbcc, or refused"]
 *   KEY["ArrowRight on the last swatch"] --> MOVE["gridMove"] --> FIRST["The first swatch"]
 *   USED["A custom color used"] --> RECENT["rememberColor: newest first, 8 at most"]
 * ```
 */
import { BOARD_PALETTE_NAMES, type BoardPaletteName } from "./boardPalette.ts";

/**
 * The most characters the hex field reads: anything longer is no color, read or not.
 */
export const MAX_HEX_INPUT = 16;

/**
 * How many recent custom colors a board keeps for the popover's Recent row.
 */
export const MAX_RECENT_COLORS = 8;

/**
 * The most custom colors a person keeps in My colors (#219), as the core keeps them.
 */
export const MAX_MY_COLORS = 50;

/**
 * The swatches in one row of the popover's grids.
 */
export const SWATCHES_PER_ROW = 4;

/**
 * A hex color as typed, in the one form a block stores it: spaces around it and a leading `#`
 * are optional, three or six hex digits in either case, written as lower-case `#rrggbb`. Anything
 * else (a name, an alpha channel, `rgb(`, markup, a full-width number sign, look-alike letters)
 * is null, which the field shows as invalid.
 */
export function parseHexInput(typed: unknown): string | null {
  if (typeof typed !== "string" || typed.length > MAX_HEX_INPUT) return null;
  const match = /^\s*#?([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})\s*$/.exec(typed);
  const digits = match?.[1];
  if (digits === undefined) return null;
  const full = digits.length === 3 ? [...digits].map((digit) => digit + digit).join("") : digits;
  return `#${full.toLowerCase()}`;
}

/**
 * Whether a value is a stored custom color, `#rrggbb` in lower case.
 */
export function isCustomColor(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/.test(value);
}

/**
 * The recent custom colors after `color` was used: it first, no color twice, at most
 * MAX_RECENT_COLORS. A value that is not a custom color changes nothing.
 */
export function rememberColor(recent: readonly string[], color: unknown): readonly string[] {
  if (!isCustomColor(color)) return recent;
  return [color, ...recent.filter((kept) => kept !== color && isCustomColor(kept))]
    .slice(0, MAX_RECENT_COLORS);
}

/**
 * Where a key moves the focus in a grid of `count` swatches, `columns` to a row, from `index`:
 * Left and Right one swatch, Up and Down one row, each wrapping round the grid's ends, Home and
 * End to its first and last. Null for any other key, or a grid with nothing in it.
 */
export function gridMove(
  index: number,
  count: number,
  key: string,
  columns: number = SWATCHES_PER_ROW,
): number | null {
  if (!Number.isInteger(count) || count <= 0) return null;
  const at = Number.isInteger(index) && index >= 0 && index < count ? index : 0;
  const width = Number.isInteger(columns) && columns > 0 ? columns : SWATCHES_PER_ROW;
  const wrap = (next: number) => ((next % count) + count) % count;
  switch (key) {
    case "ArrowRight":
      return wrap(at + 1);
    case "ArrowLeft":
      return wrap(at - 1);
    case "ArrowDown":
      return wrap(at + width);
    case "ArrowUp":
      return wrap(at - width);
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

/**
 * The palette names, for names from outside.
 */
const NAMES: ReadonlySet<string> = new Set(BOARD_PALETTE_NAMES);

/**
 * Whether a value is one of the board palette's names.
 */
export function isPaletteName(value: unknown): value is BoardPaletteName {
  return typeof value === "string" && NAMES.has(value);
}

/**
 * A swatch's name as a person reads it: "Light yellow" for a palette color, "Custom #1a2b3c"
 * for a custom one, "No color" for none.
 */
export function swatchLabel(value: string): string {
  if (value === "none") return "No color";
  if (/^#[0-9a-f]{6}$/.test(value)) return `Custom ${value}`;
  const words = value.replaceAll("_", " ");
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}
