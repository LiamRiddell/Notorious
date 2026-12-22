/**
 * @module
 * Colors in the three models the custom color picker shows (#219): a hex code, red, green and
 * blue from 0 to 255, and hue, saturation and lightness (hue in degrees, the rest in percent);
 * and hue, saturation and brightness, which the picker's spectrum and hue slider are drawn in.
 * Pure, so the picker draws them and the tests check every way round without drawing. Every
 * color goes back to a block as one form, lower-case `#rrggbb`.
 *
 * ```mermaid
 * flowchart LR
 *   HEX["#rrggbb"] <--> RGB["red, green, blue: 0 to 255"]
 *   RGB <--> HSB["hue, saturation, brightness: the spectrum and hue"]
 *   RGB <--> HSL["hue, saturation, lightness: the HSL fields"]
 * ```
 */
import { clamp } from "@notorious/common";
import { isCustomColor } from "./colorChoice.ts";

/**
 * Red, green and blue, each a whole number from 0 to 255.
 */
export interface Rgb {
  readonly red: number;
  readonly green: number;
  readonly blue: number;
}

/**
 * Hue in degrees from 0 to 360, saturation and brightness from 0 to 1: where the spectrum and the
 * hue slider sit.
 */
export interface Hsb {
  readonly hue: number;
  readonly saturation: number;
  readonly brightness: number;
}

/**
 * Hue in degrees from 0 to 359, saturation and lightness from 0 to 100, each whole, as the HSL
 * fields show them.
 */
export interface Hsl {
  readonly hue: number;
  readonly saturation: number;
  readonly lightness: number;
}

/**
 * A channel as a whole number from 0 to 255.
 */
function channel(value: number): number {
  return Math.round(clamp(value, 0, 255));
}

/**
 * A hue taken round the circle into [0, 360); 0 for one that is not a finite number.
 */
function aroundCircle(hue: number): number {
  return Number.isFinite(hue) ? ((hue % 360) + 360) % 360 : 0;
}

/**
 * A stored color's channels, or null for anything that is not `#rrggbb`.
 */
export function hexToRgb(hex: unknown): Rgb | null {
  if (!isCustomColor(hex)) return null;
  return {
    red: Number.parseInt(hex.slice(1, 3), 16),
    green: Number.parseInt(hex.slice(3, 5), 16),
    blue: Number.parseInt(hex.slice(5, 7), 16),
  };
}

/**
 * Channels as a stored color, each held to 0 to 255 and rounded first.
 */
export function rgbToHex(rgb: Rgb): string {
  const two = (value: number) => channel(value).toString(16).padStart(2, "0");
  return `#${two(rgb.red)}${two(rgb.green)}${two(rgb.blue)}`;
}

/**
 * Channels from 0 to 1, with the largest and the spread between the largest and the smallest.
 */
interface Unit {
  readonly red: number;
  readonly green: number;
  readonly blue: number;
  readonly largest: number;
  readonly spread: number;
}

/**
 * Channels read from 0 to 1.
 */
function unitOf(rgb: Rgb): Unit {
  const red = channel(rgb.red) / 255;
  const green = channel(rgb.green) / 255;
  const blue = channel(rgb.blue) / 255;
  const largest = Math.max(red, green, blue);
  return { red, green, blue, largest, spread: largest - Math.min(red, green, blue) };
}

/**
 * The hue of channels from 0 to 1, in degrees from 0 to 360; 0 for a gray.
 */
function hueOf(unit: Unit): number {
  const { red, green, blue, largest, spread } = unit;
  if (spread === 0) return 0;
  let sixths: number;
  if (largest === red) sixths = ((green - blue) / spread) % 6;
  else if (largest === green) sixths = (blue - red) / spread + 2;
  else sixths = (red - green) / spread + 4;
  return aroundCircle(sixths * 60);
}

/**
 * Channels as hue, saturation and brightness; a gray has hue 0.
 */
export function rgbToHsb(rgb: Rgb): Hsb {
  const unit = unitOf(rgb);
  return {
    hue: hueOf(unit),
    saturation: unit.largest === 0 ? 0 : unit.spread / unit.largest,
    brightness: unit.largest,
  };
}

/**
 * Channels from a hue (any number of degrees, taken round the circle), saturation and brightness
 * (each held to 0 to 1).
 */
export function hsbToRgb(hsb: Hsb): Rgb {
  const saturation = clamp(hsb.saturation, 0, 1);
  const brightness = clamp(hsb.brightness, 0, 1);
  const chroma = brightness * saturation;
  return fromChroma(aroundCircle(hsb.hue), chroma, brightness - chroma);
}

/**
 * Channels from a hue in [0, 360), a chroma and the amount added to every channel, each 0 to 1.
 */
function fromChroma(hue: number, chroma: number, added: number): Rgb {
  const second = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const sector = Math.floor(hue / 60);
  const sectors: readonly (readonly [number, number, number])[] = [
    [chroma, second, 0],
    [second, chroma, 0],
    [0, chroma, second],
    [0, second, chroma],
    [second, 0, chroma],
    [chroma, 0, second],
  ];
  const [red, green, blue] = sectors[sector] ?? [0, 0, 0];
  return {
    red: channel((red + added) * 255),
    green: channel((green + added) * 255),
    blue: channel((blue + added) * 255),
  };
}

/**
 * Channels as hue, saturation and lightness, each whole; a gray has hue and saturation 0.
 */
export function rgbToHsl(rgb: Rgb): Hsl {
  const unit = unitOf(rgb);
  const lightness = unit.largest - unit.spread / 2;
  const saturation = unit.spread === 0 ? 0 : unit.spread / (1 - Math.abs(2 * lightness - 1));
  return {
    hue: Math.round(hueOf(unit)) % 360,
    saturation: Math.round(saturation * 100),
    lightness: Math.round(lightness * 100),
  };
}

/**
 * Channels from a hue (taken round the circle), saturation and lightness (each held to 0 to 100).
 */
export function hslToRgb(hsl: Hsl): Rgb {
  const saturation = clamp(hsl.saturation, 0, 100) / 100;
  const lightness = clamp(hsl.lightness, 0, 100) / 100;
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  return fromChroma(aroundCircle(hsl.hue), chroma, lightness - chroma / 2);
}

/**
 * A field of the RGB or HSL model as typed: a whole number from 0 to `max`, spaces around it
 * allowed, or null for anything else (a sign, a fraction, an exponent, letters, a full-width
 * digit), which the field shows as invalid.
 */
export function parseChannel(typed: unknown, max: number): number | null {
  if (typeof typed !== "string" || typed.length > 8) return null;
  const digits = /^\s*(\d{1,3})\s*$/.exec(typed)?.[1];
  if (digits === undefined) return null;
  const value = Number.parseInt(digits, 10);
  return value <= max ? value : null;
}
