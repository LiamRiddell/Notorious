/**
 * @module
 * The words the picture report uses for what differs, and for a picture that is inside the share
 * and has a tile over the limit (#3054, ADR-0701). One changed word, icon or badge is such a picture.
 * It is named with its worst tile and counted in one line at the end. The tile fails nothing by
 * itself until the baselines have been retaken; `--fail-on-tiles` counts it as a difference.
 */
import { type ComparisonResult, DEFAULT_TOLERANCE, TILE_SIZE } from "./imageComparison.ts";

/**
 * A picture's comparison as a report holds it: "unreadable" for a baseline that is not a PNG, and
 * undefined for a picture with no baseline.
 */
type Compared = ComparisonResult | "unreadable" | undefined;

/**
 * Whether a picture matches by its share and still has a tile over the limit.
 */
export function tileOverLimit(comparison: Compared): boolean {
  return typeof comparison === "object" && comparison.matches &&
    comparison.changedTile !== undefined;
}

/**
 * What differs between two pictures of one size: the pixels, their share of the picture, and the
 * worst tile when one is over the limit.
 */
export function differenceWords(comparison: ComparisonResult): string {
  const share = (comparison.differentShare * 100).toFixed(2);
  const words = `${comparison.differentPixels} pixels (${share}%)`;
  const tile = comparison.changedTile;
  if (tile === undefined) return words;
  return `${words}, ${tile.pixels} of them in the ${TILE_SIZE} by ${TILE_SIZE} tile at ` +
    `${tile.left}, ${tile.top}`;
}

/**
 * The line at the end of a run that counts the pictures tileOverLimit names, or undefined when
 * there are none. It says nothing of whether they fail the run: one whose entry in the list of
 * known differences is stale does, and so does one whose story failed.
 */
export function tileLine(
  reports: readonly { readonly comparison: Compared }[],
): string | undefined {
  const count = reports.filter((report) => tileOverLimit(report.comparison)).length;
  if (count === 0) return undefined;
  return "pictures inside the share with a tile over the limit of " +
    `${DEFAULT_TOLERANCE.maxTilePixels} pixels, as a changed word gives: ${count} ` +
    "(named above; the tile fails nothing by itself, and --fail-on-tiles counts it as a difference)";
}
