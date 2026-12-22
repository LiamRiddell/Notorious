/**
 * @module
 * The shape a new line takes on a board (ADR-0504, #1829), read without loading the model or Loro.
 * The page loads this package, and the page's Content Security Policy refuses WebAssembly, so a
 * runtime import of the model's main entry here stopped the packaged page before it drew
 * anything (ADR-0507). The board a plan is handed carries its document, which hands back the one
 * `meta` value this reads; a plain view of a board with no document, as the page holds, says
 * nothing, which is a board that draws the shape its makers always did.
 */
import { LINE_SHAPES, type LineShape } from "@notorious/protocol";

/**
 * The key of the board's line shape in its `meta` map (ADR-0504).
 */
const LINE_SHAPE_KEY = "lineShape";

/**
 * The shape a board that stores none draws new lines in.
 */
export const OLD_BOARD_LINE_SHAPE: LineShape = "elbowed";

/**
 * What a board hands a reader of its line shape: a document with one `meta` value to ask for.
 */
export interface LineShapeBoard {
  readonly document?: { metaValue?(key: string): unknown } | undefined;
}

/**
 * The shape a new line takes on `board` when nothing taught it one: the board's own, else
 * elbowed. A stored value that is none of the three shapes, a board with no document and one whose
 * document cannot say all read as none.
 */
export function newLineShape(board: LineShapeBoard): LineShape {
  const document = board.document;
  const stored = typeof document?.metaValue === "function"
    ? document.metaValue(LINE_SHAPE_KEY)
    : undefined;
  return LINE_SHAPES.find((shape) => shape === stored) ?? OLD_BOARD_LINE_SHAPE;
}
