/**
 * @module
 * The shape a board's line makers use when nothing taught a line its own (ADR-0504, #1829): the
 * line tool with no preset, quick create, connecting many blocks and a connector added without a
 * style. A board made from the release that shipped this stores `curved` in its `meta` map under
 * `lineShape`, written once at creation; a board that says nothing keeps the shape its makers always
 * drew, elbowed, and its stored lines with no shape still read straight. The field is optional and
 * read leniently, so no board is rewritten and an older build ignores it as an unknown meta key.
 *
 * ```mermaid
 * flowchart LR
 *   NEW["A board is made"] -->|"writes once"| META["meta.lineShape = curved"]
 *   OLD["A board made before"] --> NONE["no lineShape"]
 *   META --> ASK["newLineShape(board)"]
 *   NONE --> ASK
 *   ASK -->|"curved"| CURVED["Tool, quick create, connect many, add"]
 *   ASK -->|"elbowed"| ELBOWED["Same makers, as before"]
 * ```
 */
import { LINE_SHAPES, type LineShape } from "@notorious/protocol";
import { type CrdtDocument, loroOf } from "./crdt.ts";

/**
 * The key of the board's line shape in its `meta` map (ADR-0504).
 */
export const LINE_SHAPE_KEY = "lineShape";

/**
 * The shape a board that stores none draws new lines in.
 */
export const OLD_BOARD_LINE_SHAPE: LineShape = "elbowed";

/**
 * Whether a stored value is one of the three line shapes.
 */
function isLineShape(value: unknown): value is LineShape {
  return LINE_SHAPES.some((shape) => shape === value);
}

/**
 * The line shape a board stores, or null when it stores none or something that is not a shape (a
 * word a later build added, a number, an object); the read never rewrites it.
 */
export function storedLineShape(board: { readonly document: CrdtDocument }): LineShape | null {
  const stored = board.document.metaValue(LINE_SHAPE_KEY);
  return isLineShape(stored) ? stored : null;
}

/**
 * Writes the shape a board's new lines take, as one value in its `meta` map, so two set at once
 * settle on one of them everywhere. Anything but one of the three shapes is refused by returning
 * false and writing nothing.
 */
export function writeLineShape(
  board: { readonly document: CrdtDocument },
  shape: unknown,
): boolean {
  if (!isLineShape(shape)) return false;
  loroOf(board.document).getMap("meta").set(LINE_SHAPE_KEY, shape);
  return true;
}
