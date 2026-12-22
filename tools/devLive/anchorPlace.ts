/**
 * @module
 * The place an anchored element is written as (docs/architecture/dev-feedback.md, Element
 * anchoring): the attribute's name and the rule that turns esbuild's source place into its value.
 * It holds no import, so the build's tests and the overlay's tests read it without React.
 */

/**
 * The attribute the place is written to.
 */
export const ANCHOR_ATTRIBUTE = "data-nv-src";

import { isSourceFile, isSourceNumber } from "../devFeedback/sourcePlace.ts";

/**
 * Where a JSX element was written, as esbuild reports it.
 */
interface Place {
  readonly fileName?: unknown;
  readonly lineNumber?: unknown;
  readonly columnNumber?: unknown;
}

/**
 * The attribute value for a place, or null when the place is not one of the repository's files:
 * the path with forward slashes, then the line and the column.
 */
export function anchorOf(place: unknown): string | null {
  if (typeof place !== "object" || place === null) return null;
  const { fileName, lineNumber, columnNumber }: Place = place;
  if (typeof fileName !== "string") return null;
  const file = fileName.replaceAll("\\", "/").replace(/^\.\//, "");
  // The one rule of the place (ADR-0644): the same the store and the prompt apply.
  if (!isSourceFile(file) || !isSourceNumber(lineNumber)) return null;
  const column = columnNumber === undefined ? 0 : columnNumber;
  if (!isSourceNumber(column)) return null;
  return `${file}:${lineNumber}:${column}`;
}
