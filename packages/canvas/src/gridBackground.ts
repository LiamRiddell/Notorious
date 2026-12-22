/**
 * @module
 * The board's grid (#149, #183): dots, lines or none, drawn as the canvas host's CSS background so
 * it costs no per-frame JavaScript beyond writing a few values when the camera moves, is never
 * hit-tested, and is never part of an export.
 *
 * The grid adapts to the zoom with levels 20, 100, 500, 2,500 and 12,500 board units apart, each
 * five times the last, as the reference whiteboard's does. Two levels are drawn: the finest whose
 * spacing on screen is at least 12 pixels, and the next coarser one. The finer fades in from
 * nothing at 12 pixels to full at 24, so zooming never pops: a level is invisible at the moment it
 * is swapped for the next. Dots are 1.5 pixels on screen whatever the zoom; lines are 1 pixel, the
 * coarser level at 1.5 times the finer's strength. Snapping uses the finest level drawn
 * (`gridSpacing`), so what a block snaps to is what the person sees. Nothing here touches the DOM,
 * so every rule is tested with plain numbers.
 */
import type { Camera } from "./camera.ts";

/**
 * How the grid is drawn: a dot at each crossing, a 1 pixel line along each, or nothing.
 */
export type GridStyle = "dots" | "lines" | "none";

/**
 * The grid's styles, the default first.
 */
export const GRID_STYLES: readonly GridStyle[] = Object.freeze(["dots", "lines", "none"]);

/**
 * The grid's levels in board units, finest first; the finest is the grid's step (settled
 * 2026-10-06, as in the reference whiteboard).
 */
export const GRID_LEVELS: readonly number[] = Object.freeze([20, 100, 500, 2_500, 12_500]);

/**
 * The spacing on screen, in pixels, below which a level is not drawn.
 */
export const GRID_FADE_START = 12;

/**
 * The spacing on screen, in pixels, from which a level is drawn at full strength.
 */
export const GRID_FADE_FULL = 24;

/**
 * Whether a value is one of the grid's styles.
 */
export function isGridStyle(value: unknown): value is GridStyle {
  return value === "dots" || value === "lines" || value === "none";
}

/**
 * One level of the grid as drawn: its step in board units, its spacing on screen in pixels and
 * its strength, from 0 (not drawn) to 1.
 */
export interface GridLevel {
  readonly step: number;
  readonly spacing: number;
  readonly alpha: number;
}

/**
 * The two levels drawn at a zoom: the finer, fading in from 12 to 24 pixels, and the next coarser
 * at full strength (null when the finer is the coarsest level). Null for a zoom that is not a
 * finite number above zero.
 */
export function gridLevels(
  zoom: number,
): { readonly fine: GridLevel; readonly coarse: GridLevel | null } | null {
  if (!Number.isFinite(zoom) || zoom <= 0) return null;
  const last = GRID_LEVELS.length - 1;
  let index = GRID_LEVELS.findIndex((step) => step * zoom >= GRID_FADE_START);
  if (index < 0) index = last;
  const level = (at: number, alpha: number): GridLevel => {
    const step = GRID_LEVELS[at] ?? GRID_LEVELS[last] ?? 20;
    return { step, spacing: step * zoom, alpha };
  };
  const spacing = (GRID_LEVELS[index] ?? 0) * zoom;
  const fade = (spacing - GRID_FADE_START) / (GRID_FADE_FULL - GRID_FADE_START);
  return {
    fine: level(index, Math.min(1, Math.max(0, fade))),
    coarse: index < last ? level(index + 1, 1) : null,
  };
}

/**
 * The step blocks snap to at a zoom: the finest level drawn, in board units. A zoom that cannot
 * be read snaps to the finest level.
 */
export function gridSpacing(zoom: number): number {
  return gridLevels(zoom)?.fine.step ?? GRID_LEVELS[0] ?? 20;
}

/**
 * The CSS background that draws a grid: the image, the size of one cell and the place of the
 * first, each a CSS value for every layer of the image.
 */
export interface GridBackground {
  readonly image: string;
  readonly size: string;
  readonly position: string;
}

/**
 * The background that draws no grid.
 */
const NO_GRID: GridBackground = Object.freeze({
  image: "none",
  size: "auto",
  position: "0px 0px",
});

/**
 * The color the grid is drawn in: the theme's grid token, the stepped up edge color when more
 * contrast is asked for (#230, #2964: 4.6:1 in light and 4.4:1 in dark on the canvas, from 1.45:1
 * and 1.34:1), or the system's gray text in forced colors, where the theme's colors are not used.
 */
export function gridColor(forcedColors: boolean, moreContrast = false): string {
  if (forcedColors) return "GrayText";
  return moreContrast ? "var(--border-more)" : "var(--canvas-dot)";
}

/**
 * The strength the lines of the finer level are drawn at, so the coarser, at full strength, is
 * 1.5 times as strong.
 */
const FINE_LINE_STRENGTH = 2 / 3;

/**
 * A color at a strength, as CSS mixes it with transparency; the color itself at full strength.
 */
function atStrength(color: string, alpha: number): string {
  if (alpha >= 1) return color;
  const percent = Math.round(alpha * 1000) / 10;
  return `color-mix(in srgb, ${color} ${percent}%, transparent)`;
}

/**
 * One layer of a level, with the cell's size and its place on screen: a dot of 1.5 pixels at the
 * middle of a cell placed half a cell back, so the dot sits on the crossing; or a line along a
 * cell's left or top edge.
 */
function levelLayers(
  style: "dots" | "lines",
  level: GridLevel,
  camera: Camera,
  color: string,
): { image: string; size: string; position: string }[] {
  const cell = level.spacing;
  const shift = style === "dots" ? cell / 2 : 0;
  // The first cell's place is kept within one cell of the corner, worked out in double
  // precision, so a camera far from the origin never hands the page a huge offset that jitters.
  const place = (value: number) => {
    const offset = -value * camera.zoom - shift;
    return `${offset - Math.floor(offset / cell) * cell}px`;
  };
  const size = `${cell}px ${cell}px`;
  const position = `${place(camera.x)} ${place(camera.y)}`;
  if (style === "dots") {
    const ink = atStrength(color, level.alpha);
    const image = `radial-gradient(circle at center, ${ink} 0.75px, transparent 1.25px)`;
    return [{ image, size, position }];
  }
  return ["to right", "to bottom"].map((direction) => ({
    image: `linear-gradient(${direction}, ${atStrength(color, level.alpha)} 1px, transparent 1px)`,
    size,
    position,
  }));
}

/**
 * The background for the grid seen through `camera`: its two levels, the coarser on top, a level
 * at no strength left out. A camera that is not finite, a zoom that is not above zero, or a
 * style that is not one of the three draws no grid rather than a broken one.
 */
export function gridBackground(
  style: GridStyle,
  camera: Camera,
  color: string = gridColor(false),
): GridBackground {
  const levels = gridLevels(camera.zoom);
  const usable = isGridStyle(style) && levels !== null &&
    Number.isFinite(camera.x) && Number.isFinite(camera.y);
  if (!usable || levels === null || style === "none") return NO_GRID;
  const fine = style === "lines"
    ? { ...levels.fine, alpha: levels.fine.alpha * FINE_LINE_STRENGTH }
    : levels.fine;
  const drawn = [levels.coarse, fine].filter((level): level is GridLevel =>
    level !== null && level.alpha > 0
  );
  const layers = drawn.flatMap((level) => levelLayers(style, level, camera, color));
  if (layers.length === 0) return NO_GRID;
  return {
    image: layers.map((layer) => layer.image).join(", "),
    size: layers.map((layer) => layer.size).join(", "),
    position: layers.map((layer) => layer.position).join(", "),
  };
}
