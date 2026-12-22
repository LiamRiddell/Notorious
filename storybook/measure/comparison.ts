/**
 * @module
 * Compares what the page measured with a target row, by the tolerances of fiveStars rubric.md:
 * 1 px for lengths, one 60 Hz frame for durations, a delta E of 2 for colors (CIE 1976 in Lab,
 * with alpha within 0.02), and exact words for styles such as a shadow. Each comparison answers
 * Pass or Fail with the measured value in the report's words.
 */
import { PROPERTY_KINDS, type TargetRow } from "./targets.ts";

/**
 * The tolerance for a length, in CSS pixels.
 */
export const LENGTH_TOLERANCE = 1;

/**
 * The tolerance for a duration, in milliseconds: one frame at 60 Hz.
 */
export const DURATION_TOLERANCE = 1000 / 60;

/**
 * The tolerance for how far a part's center sits from its container's, in CSS pixels: half a
 * pixel, the optical center an icon holds in its button (ADR-0420).
 */
export const OFFSET_TOLERANCE = 0.5;

/**
 * The largest color distance that passes, in delta E (CIE 1976).
 */
export const COLOR_TOLERANCE = 2;

/**
 * The largest difference in alpha that passes.
 */
export const ALPHA_TOLERANCE = 0.02;

/**
 * The tolerance for a plain number, such as a font weight or an opacity.
 */
export const NUMBER_TOLERANCE = 0.01;

/**
 * What the page read for one row: nothing when the part is not on the page.
 */
export type Reading = { readonly found: false } | {
  readonly found: true;
  readonly value: string | number;
};

/**
 * One row's verdict in one story, theme and zoom.
 */
export interface Verdict {
  readonly row: string;
  readonly property: string;
  readonly expect: string | number;
  readonly measured: string;
  readonly pass: boolean;
  readonly token: string | null;
  readonly source: string;
}

/**
 * A color as red, green and blue from 0 to 255 and alpha from 0 to 1.
 */
export interface Color {
  readonly red: number;
  readonly green: number;
  readonly blue: number;
  readonly alpha: number;
}

/**
 * Reads a CSS color in hex (6 or 8 digits) or `rgb()` and `rgba()` with commas or spaces, as a
 * browser's computed style writes it; null for anything else.
 */
export function parseColor(value: string): Color | null {
  // Hex first: six digits, or eight with alpha.
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})?$/i.exec(value.trim());
  if (hex !== null) {
    const [, red = "0", green = "0", blue = "0", alpha] = hex;
    return {
      red: parseInt(red, 16),
      green: parseInt(green, 16),
      blue: parseInt(blue, 16),
      alpha: alpha === undefined ? 1 : parseInt(alpha, 16) / 255,
    };
  }
  const functional =
    /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i
      .exec(value.trim());
  if (functional === null) return null;
  const [, red = "0", green = "0", blue = "0", alpha] = functional;
  const parts = [Number(red), Number(green), Number(blue)];
  if (parts.some((part) => !Number.isFinite(part) || part > 255)) return null;
  const opacity = alpha === undefined
    ? 1
    : alpha.endsWith("%")
    ? Number(alpha.slice(0, -1)) / 100
    : Number(alpha);
  if (!Number.isFinite(opacity) || opacity > 1) return null;
  return { red: parts[0] ?? 0, green: parts[1] ?? 0, blue: parts[2] ?? 0, alpha: opacity };
}

/**
 * One sRGB channel from 0 to 255 as linear light.
 */
function linear(channel: number): number {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

/**
 * The Lab transfer function.
 */
function labCurve(value: number): number {
  return value > 216 / 24389 ? Math.cbrt(value) : (24389 / 27 * value + 16) / 116;
}

/**
 * A color in CIE Lab under D65.
 */
export function toLab(color: Color): readonly [number, number, number] {
  const red = linear(color.red);
  const green = linear(color.green);
  const blue = linear(color.blue);
  const x = (0.4124 * red + 0.3576 * green + 0.1805 * blue) / 0.95047;
  const y = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  const z = (0.0193 * red + 0.1192 * green + 0.9505 * blue) / 1.08883;
  const [fx, fy, fz] = [labCurve(x), labCurve(y), labCurve(z)];
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/**
 * The distance between two colors in delta E (CIE 1976).
 */
export function deltaE(first: Color, second: Color): number {
  const [l1, a1, b1] = toLab(first);
  const [l2, a2, b2] = toLab(second);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

/**
 * Reads a CSS duration ("0.2s", "200ms", or the first of a list) in milliseconds, or null.
 */
export function parseDuration(value: string | number): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const first = value.split(",")[0]?.trim() ?? "";
  const match = /^([\d.]+)(ms|s)$/.exec(first);
  if (match === null) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return null;
  return match[2] === "s" ? amount * 1000 : amount;
}

/**
 * Whether two numbers are within `tolerance`.
 */
function near(measured: number, expected: number, tolerance: number): boolean {
  return Math.abs(measured - expected) <= tolerance + 1e-9;
}

/**
 * Whether a measured value matches the row's expected one, by the property's kind.
 */
export function matches(row: TargetRow, value: string | number): boolean {
  const kind = PROPERTY_KINDS[row.property];
  if (kind === "words") return String(value).trim() === String(row.expect).trim();
  if (kind === "color") {
    const measured = parseColor(String(value));
    const expected = parseColor(String(row.expect));
    if (measured === null || expected === null) return false;
    return deltaE(measured, expected) <= COLOR_TOLERANCE &&
      Math.abs(measured.alpha - expected.alpha) <= ALPHA_TOLERANCE;
  }
  if (typeof row.expect !== "number") return false;
  if (kind === "duration") {
    const measured = parseDuration(value);
    return measured !== null && near(measured, row.expect, DURATION_TOLERANCE);
  }
  // Words are read only when they are one plain number, with px at most.
  const plain = typeof value === "string" && /^\s*-?\d+(?:\.\d+)?(?:px)?\s*$/.test(value);
  const measured = typeof value === "number" ? value : plain ? Number.parseFloat(value) : NaN;
  if (!Number.isFinite(measured)) return false;
  if (kind === "offset") return near(measured, row.expect, OFFSET_TOLERANCE);
  return near(measured, row.expect, kind === "length" ? LENGTH_TOLERANCE : NUMBER_TOLERANCE);
}

/**
 * The verdict for one row from what the page read.
 */
export function verdictOf(row: TargetRow, reading: Reading): Verdict {
  const base = {
    row: row.name,
    property: row.property,
    expect: row.expect,
    token: row.token ?? null,
    source: row.source,
  };
  if (!reading.found) return { ...base, measured: "not on the page", pass: false };
  const measured = typeof reading.value === "number"
    ? String(Math.round(reading.value * 100) / 100)
    : reading.value.slice(0, 200);
  return { ...base, measured, pass: matches(row, reading.value) };
}

/**
 * One line of the report for a verdict.
 */
export function verdictLine(verdict: Verdict): string {
  const token = verdict.token === null ? "" : ` (${verdict.token})`;
  const state = verdict.pass ? "Pass" : "Fail";
  return `  ${state}  ${verdict.row}: ${verdict.property} expected ${verdict.expect}${token}, ` +
    `measured ${verdict.measured}. Source: ${verdict.source}`;
}
