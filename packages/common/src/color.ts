/**
 * @module
 * Color helpers every package shares: a color as a number and as `#rrggbb`, and the WCAG 2
 * contrast of two colors. The canvas draws with numbers and the page and the vault keep text, so
 * each turns into the other here, the same way everywhere.
 */

/**
 * A stored color: `#` and six hex digits, either case.
 */
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/**
 * A color number (`0xrrggbb`) as `#rrggbb`, lower-case.
 *
 * @param color The number; one past either end is held to black or white and a fraction rounded,
 *   and one that is not a finite number is black.
 * @returns Seven characters, `#` and six hex digits.
 */
export function colorToHex(color: number): string {
  const value = Number.isFinite(color) ? Math.min(0xffffff, Math.max(0, Math.round(color))) : 0;
  return `#${value.toString(16).padStart(6, "0")}`;
}

/**
 * A `#rrggbb` color as a number (`0xrrggbb`).
 *
 * @param hex The color; anything that is not `#` and six hex digits is black.
 * @returns A whole number from 0 to `0xffffff`.
 */
export function hexToColor(hex: string): number {
  return HEX_COLOR.test(hex) ? Number.parseInt(hex.slice(1), 16) : 0;
}

/**
 * One sRGB channel from 0 to 255 made linear, as WCAG 2 does before weighting it.
 */
function linearChannel(channel: number): number {
  const share = channel / 255;
  return share <= 0.03928 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
}

/**
 * The relative luminance of a `#rrggbb` color, as WCAG 2 defines it.
 *
 * @param color The color, either case; anything else, a value of another type included, is not one.
 * @returns From 0 for black to 1 for white, or NaN for anything that is not a color.
 */
export function relativeLuminance(color: unknown): number {
  if (typeof color !== "string" || !HEX_COLOR.test(color)) return Number.NaN;
  const value = Number.parseInt(color.slice(1), 16);
  return 0.2126 * linearChannel((value >> 16) & 255) + 0.7152 * linearChannel((value >> 8) & 255) +
    0.0722 * linearChannel(value & 255);
}

/**
 * The WCAG 2 contrast ratio of two `#rrggbb` colors, the same whichever is given first.
 *
 * @param one A color.
 * @param other Another.
 * @returns From 1 for two equal colors to 21 for black on white, or NaN when either is not a color.
 */
export function contrastRatio(one: unknown, other: unknown): number {
  const first = relativeLuminance(one);
  const second = relativeLuminance(other);
  if (Number.isNaN(first) || Number.isNaN(second)) return Number.NaN;
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

/**
 * The share of an ink kept when it is muted toward the ground it is written on: a caption under a
 * sticky's text, which stays a solid color (no opacity) that reads at 4.5 to 1 or better on each of
 * the sixteen papers in both themes (a test holds it).
 */
export const INK_MUTED_SHARE = 0.84;

/**
 * Two colors mixed: `shareOfOne` of `one` and the rest of `other`, channel by channel in sRGB.
 *
 * @param one A color number (`0xrrggbb`).
 * @param other Another.
 * @param shareOfOne From 0 to 1; one past either end is held to it, and one that is no number is 1.
 * @returns A whole color number.
 */
export function mixColors(one: number, other: number, shareOfOne: number): number {
  const share = Number.isFinite(shareOfOne) ? Math.min(1, Math.max(0, shareOfOne)) : 1;
  const first = Number.isFinite(one) ? Math.min(0xffffff, Math.max(0, Math.round(one))) : 0;
  const second = Number.isFinite(other) ? Math.min(0xffffff, Math.max(0, Math.round(other))) : 0;
  let mixed = 0;
  for (const shift of [16, 8, 0]) {
    const channel = Math.round(
      ((first >> shift) & 255) * share + ((second >> shift) & 255) * (1 - share),
    );
    mixed |= channel << shift;
  }
  return mixed;
}

/**
 * An ink muted toward the ground it is written on, `INK_MUTED_SHARE` of it kept.
 *
 * @param ink The ink, a color number.
 * @param ground The paper under it, a color number.
 * @returns A color number.
 */
export function mutedInk(ink: number, ground: number): number {
  return mixColors(ink, ground, INK_MUTED_SHARE);
}
