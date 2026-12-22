/**
 * @module
 * The ink a palette colored stroke is drawn in (#3404, ADR-0611): the palette color's own hue in both
 * themes, never the dark or washed tint a rule that only compares the fill and the ink gives. A
 * chromatic color is its fill when that stands out from the board, else the fill with its lightness
 * moved, its hue and saturation kept, by the least step that does; a neutral one (white, the grays,
 * black) adapts to the theme as the pen's black does, taking whichever of its fill and ink stands out
 * more. The canvas below the 35% swap, the kit's card above it and the pen's swatches all take their
 * color from here, so a stroke is the same color everywhere.
 */
import { colorToHex, contrastRatio, hexToColor, relativeLuminance } from "./color.ts";

/**
 * The contrast with the board an opaque stroke keeps at least (the WCAG 2 minimum for a graphic).
 */
export const PEN_INK_CONTRAST = 3;

/**
 * How little a color's channels may differ, as a share of the full range, for it to count as a
 * neutral: white, a gray or black, whose ink is all of the pen's adapting. A near black such as the
 * dark theme's card is a neutral however its few lit channels compare.
 */
const NEUTRAL_CHROMA = 0.06;

/**
 * The steps the lightness is searched in: a hundredth of the range each.
 */
const LIGHTNESS_STEPS = 100;

/**
 * The most distinct inks the cache keeps before it is emptied: a board of thousands of strokes in the
 * 23 palette colors asks for a few hundred distinct answers, so the bound is never met in use.
 */
const CACHE_LIMIT = 4096;

/**
 * The answers already worked out, by fill, ink, board and opacity.
 */
const answers = new Map<string, string>();

/**
 * The lowest opacity a wash is asked for less contrast at.
 */
const WASH_FLOOR = 0.25;

/**
 * The span from that opacity to full opacity.
 */
const WASH_SPAN = 1 - WASH_FLOOR;

/**
 * Below this relative luminance a board is dark.
 */
const DARK_BOARD_LUMINANCE = 0.18;

/**
 * A color's channels, each 0 to 255.
 */
function channelsOf(hex: string): readonly [number, number, number] {
  const value = hexToColor(hex);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/**
 * How far a color's channels differ, as a share of the full range: 0 for a gray, 1 for a pure
 * hue as bright as can be; 0 for a non-color.
 */
function chromaOf(hex: string): number {
  const channels = channelsOf(hex);
  return (Math.max(...channels) - Math.min(...channels)) / 255;
}

/**
 * The contrast with the board a stroke of `opacity` is asked for: a pen's 3 to 1, and on a light
 * board less for a wash, in step with how far the opacity is under 1.
 */
function wantedContrast(opacity: number, board: string): number {
  if (relativeLuminance(board) < DARK_BOARD_LUMINANCE) return PEN_INK_CONTRAST;
  const kept = Number.isFinite(opacity) ? Math.min(1, Math.max(WASH_FLOOR, opacity)) : 1;
  return 1 + (PEN_INK_CONTRAST - 1) * ((kept - WASH_FLOOR) / WASH_SPAN);
}

/**
 * A color as hue (0 to 6), saturation and lightness (each 0 to 1).
 */
function toHsl(hex: string): readonly [number, number, number] {
  const [red = 0, green = 0, blue = 0] = channelsOf(hex).map((channel) => channel / 255);
  const high = Math.max(red, green, blue);
  const low = Math.min(red, green, blue);
  const lightness = (high + low) / 2;
  const span = high - low;
  if (span === 0) return [0, 0, lightness];
  const saturation = span / (1 - Math.abs(2 * lightness - 1));
  let hue: number;
  if (high === red) hue = ((green - blue) / span + 6) % 6;
  else if (high === green) hue = (blue - red) / span + 2;
  else hue = (red - green) / span + 4;
  return [hue, saturation, lightness];
}

/**
 * A color from hue (0 to 6), saturation and lightness, as `#rrggbb`.
 */
function fromHsl(hue: number, saturation: number, lightness: number): string {
  const amount = saturation * (1 - Math.abs(2 * lightness - 1));
  const channel = (offset: number): number => {
    const point = (hue + offset) % 6;
    const level = amount * Math.max(0, Math.min(1, Math.abs(point - 3) - 1));
    return Math.round((lightness - amount / 2 + level) * 255);
  };
  return colorToHex((channel(0) << 16) | (channel(4) << 8) | channel(2));
}

/**
 * The fill with its lightness moved away from the board's until it has `wanted` contrast, its hue and
 * saturation kept; undefined when no lightness does.
 */
function fillMovedToStandOut(fill: string, board: string, wanted: number): string | undefined {
  const [hue, saturation, lightness] = toHsl(fill);
  const darker = relativeLuminance(board) > relativeLuminance(fill);
  for (let step = 0; step <= LIGHTNESS_STEPS; step++) {
    const moved = lightness + (darker ? -step : step) / LIGHTNESS_STEPS;
    if (moved < 0 || moved > 1) break;
    const color = step === 0 ? fill : fromHsl(hue, saturation, moved);
    if (contrastRatio(color, board) >= wanted) return color;
  }
  return undefined;
}

/**
 * A palette color's stroke ink as `#rrggbb`.
 *
 * @param fill The color's fill on this theme, `#rrggbb`.
 * @param ink The ink drawn on that fill, `#rrggbb`.
 * @param board The board's background, `#rrggbb`.
 * @param opacity The stroke's opacity, 0 to 1. A wash such as the highlighter is asked for less
 *   contrast on a light board, down to 1 to 1 at a quarter, so a yellow highlighter stays the bright
 *   yellow it was chosen as; on a dark board its fill is deep and it is asked for as much as a pen.
 * @returns The color to draw. Anything that cannot be compared draws the fill as given.
 */
export function penInkColor(fill: string, ink: string, board: string, opacity = 1): string {
  // Strokes ask once each at draw time, so a repeat of the same four values is answered from memory.
  const key = `${fill}|${ink}|${board}|${opacity}`;
  const known = answers.get(key);
  if (known !== undefined) return known;
  const color = workedOut(fill, ink, board, opacity);
  if (answers.size >= CACHE_LIMIT) answers.clear();
  answers.set(key, color);
  return color;
}

/**
 * `penInkColor` without the memory.
 */
function workedOut(fill: string, ink: string, board: string, opacity: number): string {
  const fillContrast = contrastRatio(fill, board);
  const inkContrast = contrastRatio(ink, board);
  if (Number.isNaN(fillContrast) || Number.isNaN(inkContrast)) return fill;
  const standsOut = inkContrast > fillContrast ? ink : fill;
  if (Math.max(chromaOf(fill), chromaOf(ink)) < NEUTRAL_CHROMA) return standsOut;
  return fillMovedToStandOut(fill, board, wantedContrast(opacity, board)) ?? standsOut;
}
