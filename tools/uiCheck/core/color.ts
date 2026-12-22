/**
 * @module
 * Colors as the browser computes them (`rgb(10, 10, 10)`, `rgba(0, 0, 0, 0.5)`, `transparent`, a
 * hex in a token sheet), and the arithmetic the checks need: laying a translucent color over the
 * one under it, the WCAG relative luminance and contrast ratio, and a distance between two colors
 * so a finding can name the nearest token.
 */

/**
 * A color with channels from 0 to 255 and an alpha from 0 to 1.
 */
export interface RgbaColor {
  readonly red: number;
  readonly green: number;
  readonly blue: number;
  readonly alpha: number;
}

/**
 * The fully transparent color.
 */
export const TRANSPARENT: RgbaColor = Object.freeze({ red: 0, green: 0, blue: 0, alpha: 0 });

const FUNCTION_FORM = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/;
const HEX_FORM = /^#([0-9a-f]{3,8})$/;

/**
 * Reads an alpha written as a number or a percentage.
 */
function alphaOf(written: string | undefined): number {
  if (written === undefined) return 1;
  if (written.endsWith("%")) return Number(written.slice(0, -1)) / 100;
  return Number(written);
}

/**
 * Reads a hex color of 3, 4, 6 or 8 digits, or answers null.
 */
function parseHex(digits: string): RgbaColor | null {
  const full = digits.length <= 4 ? [...digits].map((digit) => digit + digit).join("") : digits;
  if (full.length !== 6 && full.length !== 8) return null;
  const channel = (index: number) => parseInt(full.slice(index, index + 2), 16);
  const alpha = full.length === 8 ? channel(6) / 255 : 1;
  return { red: channel(0), green: channel(2), blue: channel(4), alpha };
}

/**
 * Reads a computed CSS color (`rgb()`, `rgba()`, a hex or `transparent`), or answers null for any
 * other form (a gradient, `currentcolor` that was not resolved, a color function the checks do
 * not read).
 */
export function parseColor(written: string): RgbaColor | null {
  const value = written.trim().toLowerCase();
  if (value === "transparent") return TRANSPARENT;
  const hex = HEX_FORM.exec(value);
  if (hex !== null) return parseHex(hex[1] ?? "");
  const match = FUNCTION_FORM.exec(value);
  if (match === null) return null;
  const color = {
    red: Number(match[1]),
    green: Number(match[2]),
    blue: Number(match[3]),
    alpha: alphaOf(match[4]),
  };
  const finite = [color.red, color.green, color.blue, color.alpha].every(Number.isFinite);
  return finite ? color : null;
}

/**
 * The color seen when `top` is drawn over `bottom` (source over).
 */
export function composite(top: RgbaColor, bottom: RgbaColor): RgbaColor {
  const alpha = top.alpha + bottom.alpha * (1 - top.alpha);
  if (alpha === 0) return TRANSPARENT;
  const mix = (over: number, under: number) =>
    (over * top.alpha + under * bottom.alpha * (1 - top.alpha)) / alpha;
  return {
    red: mix(top.red, bottom.red),
    green: mix(top.green, bottom.green),
    blue: mix(top.blue, bottom.blue),
    alpha,
  };
}

/**
 * The WCAG 2 relative luminance of an opaque color.
 */
export function relativeLuminance(color: RgbaColor): number {
  const linear = (channel: number) => {
    const share = channel / 255;
    return share <= 0.04045 ? share / 12.92 : Math.pow((share + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * linear(color.red) + 0.7152 * linear(color.green) + 0.0722 * linear(color.blue);
}

/**
 * The WCAG 2 contrast ratio of a foreground over a background, from 1 to 21. A translucent
 * foreground is laid over the background first.
 */
export function contrastRatio(foreground: RgbaColor, background: RgbaColor): number {
  const seen = composite(foreground, { ...background, alpha: 1 });
  const lighter = Math.max(relativeLuminance(seen), relativeLuminance(background));
  const darker = Math.min(relativeLuminance(seen), relativeLuminance(background));
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * A distance between two colors: the largest channel difference, with alpha scaled to 255, so
 * one step of rounding reads 1.
 */
export function colorDistance(left: RgbaColor, right: RgbaColor): number {
  return Math.max(
    Math.abs(left.red - right.red),
    Math.abs(left.green - right.green),
    Math.abs(left.blue - right.blue),
    Math.abs(left.alpha - right.alpha) * 255,
  );
}

/**
 * A color written the way the browser computes it, for a finding.
 */
export function describeColor(color: RgbaColor): string {
  const round = (value: number) => Math.round(value);
  if (color.alpha >= 1) {
    return `rgb(${round(color.red)}, ${round(color.green)}, ${round(color.blue)})`;
  }
  const shownAlpha = Math.round(color.alpha * 1000) / 1000;
  return `rgba(${round(color.red)}, ${round(color.green)}, ${round(color.blue)}, ${shownAlpha})`;
}
