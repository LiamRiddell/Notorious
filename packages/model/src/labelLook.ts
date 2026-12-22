/**
 * @module
 * What a connector label's size and color may be (#108, ADR-0211), with no CRDT behind it, so the
 * page's import reads a file's labels without loading the board's document library.
 */
import { isHexColor, LABEL_SIZE_LIMITS, normalizeColor } from "@notorious/protocol";
import { isBoardColor } from "./palette.ts";

/**
 * A label's type size as stored, or undefined for one that is not a whole number of board units
 * within LABEL_SIZE_LIMITS (#108).
 */
export function labelSize(value: unknown): number | undefined {
  const { min, max } = LABEL_SIZE_LIMITS;
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max
    ? value
    : undefined;
}

/**
 * A label's text color in its stored form (`#rrggbb` lower case, or a palette name), `auto` for
 * the theme's own, or undefined for one the board does not take: `none`, which would hide the
 * text, a name that is no palette color's, or anything that is not a color (#108).
 */
export function labelColor(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const color = normalizeColor(value);
  return color === "auto" || isBoardColor(color) || isHexColor(color) ? color : undefined;
}
