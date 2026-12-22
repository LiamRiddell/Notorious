/**
 * @module
 * Smart drawing planned against a board (#168, ADR-0255): `board.stroke.recognize` reads the
 * points of one pen stroke with `recognizeStroke` and, when it is clearly something, makes that
 * instead of a drawing, as one change and one undo step. Nothing is added for the stroke itself:
 * a stroke that is not recognized changes nothing, and the caller (the pen) keeps it as a drawing.
 *
 * - **A shape** (rectangle, circle, triangle or rhombus) is added at the stroke's own bounding
 *   box, no smaller than the shape's minimum, in the frame that holds its middle, with the style
 *   the caller passes (the person's remembered style) and the outline chosen. A triangle drawn
 *   point down is a triangle flipped top to bottom.
 * - **A line** becomes a connector from the block under its first point to the block under its
 *   last (or tip), each end within `LINE_END_REACH` board units of the block, the innermost block
 *   taken where several are under it, with automatic anchors. An end on no block is a free end
 *   at the stroke's own point, and a line with neither end on a block stays a stroke. A line that
 *   starts and ends on the same block stays a stroke. A line without a head has no cap at its
 *   end; a line with one keeps the arrow cap.
 * - **A scribble** removes every block, other than a frame, that its box covers by at least half
 *   of the block's area. Nothing covered is not a scribble. A covered block locked in place is
 *   refused with `locked_block`, and more than `MAX_SCRIBBLE_REMOVALS` blocks are refused
 *   `too_large`, so a stray scribble across a crowded board never clears it.
 *
 * ```mermaid
 * flowchart LR
 *   POINTS["points"] --> READ["recognizeStroke"]
 *   READ -->|"shape"| ADD["add the shape"]
 *   READ -->|"line, one end on a block"| CONNECT["connect"]
 *   READ -->|"scribble over blocks"| REMOVE["remove them"]
 *   READ -->|"anything else"| NOTHING["no edit: stays a stroke"]
 * ```
 *
 * A stroke already on the board is turned the same way with `replaces` (#1899, the drawing's Turn
 * into shape row): its points are the ones passed, and when they are recognized the drawing is
 * removed in the same change, so the one undo step brings it back.
 */
// The page imports the commands, so values come from the CRDT-free entry points.
import type { Board } from "@notorious/model";
import { newCopyId } from "@notorious/model/fragment";
import {
  blockDefinition,
  type Recognition,
  type RecognizedPoint,
  recognizeStroke,
  strokePointsOf,
} from "@notorious/model/blocks";
import type { BlockStyle, BoardOperation, ConnectorStyle } from "@notorious/protocol";
import { CommandError } from "./registry.ts";

/**
 * The kind a closed stroke becomes: the shapes plugin's (#1544), named by its kind, its smallest
 * size read from its definition where the process holds one.
 */
const SHAPE_KIND = "shape";

/**
 * How far from a block, in board units, a line's end may be and still be on it.
 */
export const LINE_END_REACH = 16;

/**
 * The share of a block's area a scribble's box must cover to remove it.
 */
export const SCRIBBLE_COVER = 0.5;

/**
 * The most blocks one scribble removes.
 */
export const MAX_SCRIBBLE_REMOVALS = 50;

/**
 * What `board.stroke.recognize` reads, after its schema.
 */
export interface RecognizeInput {
  /**
   * The stroke's points: x, y and pressure for each, in board units.
   */
  readonly points: readonly number[];
  /**
   * The style a shape made takes besides its outline.
   */
  readonly style?: BlockStyle;
  /**
   * The style a connector made takes besides its end cap.
   */
  readonly line?: ConnectorStyle;
  /**
   * The drawing on the board this replaces when recognized, removed in the same change; left out
   * for a stroke the pen has just drawn, which is no block yet.
   */
  readonly replaces?: string;
}

/**
 * A block as recognition reads it.
 */
export interface RecognitionBlock {
  readonly id: string;
  readonly kind: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly parent: string | null;
  readonly locked: boolean;
}

/**
 * A board as recognition reads it.
 */
export interface RecognitionSource {
  /**
   * Every block, in the board's order.
   */
  blocks(): Iterable<RecognitionBlock>;
  /**
   * Whether a block `id` is on the board, so a new one takes another id.
   */
  hasBlock(id: string): boolean;
  /**
   * Whether a connector `id` is on the board, so a new one takes another id.
   */
  hasConnector(id: string): boolean;
}

/**
 * `board` as recognition reads it.
 */
export function boardRecognitionSource(board: Board): RecognitionSource {
  return {
    blocks: () => board.blocks().values(),
    hasBlock: (id) => board.hasBlock(id),
    hasConnector: (id) => board.hasConnector(id),
  };
}

/**
 * Whether blocks of the kind hold other blocks, as a frame does; its definition says.
 */
function holdsBlocks(kind: string): boolean {
  return blockDefinition(kind)?.canContain === true;
}

/**
 * Whether blocks of the kind are drawn from points, as a drawing is; its definition says.
 */
function isDrawn(kind: string): boolean {
  return blockDefinition(kind)?.fields.points === true;
}

/**
 * The innermost block, other than a frame or a drawing, that a point lies on or within
 * `LINE_END_REACH` of; the first in the board's order among equals.
 */
function blockAt(blocks: readonly RecognitionBlock[], point: RecognizedPoint): string | null {
  let found: RecognitionBlock | undefined;
  for (const block of blocks) {
    if (holdsBlocks(block.kind) || isDrawn(block.kind)) continue;
    const inside = point.x >= block.x - LINE_END_REACH &&
      point.x <= block.x + block.w + LINE_END_REACH &&
      point.y >= block.y - LINE_END_REACH && point.y <= block.y + block.h + LINE_END_REACH;
    if (inside && (found === undefined || block.w * block.h < found.w * found.h)) found = block;
  }
  return found?.id ?? null;
}

/**
 * The fraction of `block`'s area that the box covers.
 */
function covered(
  block: RecognitionBlock,
  box: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
): number {
  const width = Math.min(block.x + block.w, box.x + box.w) - Math.max(block.x, box.x);
  const height = Math.min(block.y + block.h, box.y + box.h) - Math.max(block.y, box.y);
  const area = block.w * block.h;
  return width > 0 && height > 0 && area > 0 ? width * height / area : 0;
}

/**
 * The innermost frame that holds the middle of a box, or undefined.
 */
function frameAround(
  blocks: readonly RecognitionBlock[],
  middle: RecognizedPoint,
): RecognitionBlock | undefined {
  let found: RecognitionBlock | undefined;
  for (const block of blocks) {
    if (!holdsBlocks(block.kind)) continue;
    const holds = middle.x >= block.x && middle.x <= block.x + block.w && middle.y >= block.y &&
      middle.y <= block.y + block.h;
    if (holds && (found === undefined || block.w * block.h < found.w * found.h)) found = block;
  }
  return found;
}

/**
 * Ids no block or connector on the board, or made by this plan, already has.
 */
function idMaker(source: RecognitionSource): (prefix: "b" | "c") => string {
  const made = new Set<string>();
  return (prefix) => {
    const id = newCopyId(
      prefix,
      (one) => made.has(one) || source.hasBlock(one) || source.hasConnector(one),
    );
    made.add(id);
    return id;
  };
}

/**
 * The edit that adds the shape a stroke was drawn as.
 */
function shapeEdit(
  source: RecognitionSource,
  found: Extract<Recognition, { type: "outline" }>,
  input: RecognizeInput,
): BoardOperation[] {
  const minimum = blockDefinition(SHAPE_KIND)?.minimumSize ?? { w: 1, h: 1 };
  const w = Math.max(minimum.w, Math.round(found.box.w));
  const h = Math.max(minimum.h, Math.round(found.box.h));
  const x = Math.round(found.box.x);
  const y = Math.round(found.box.y);
  const frame = frameAround([...source.blocks()], { x: x + w / 2, y: y + h / 2 });
  return [{
    action: "add",
    block: {
      id: idMaker(source)("b"),
      kind: SHAPE_KIND,
      x,
      y,
      w,
      h,
      style: { ...input.style, shape: found.shape },
      ...(found.flipY ? { flipY: true } : {}),
      ...(frame === undefined ? {} : { parent: frame.id }),
    },
  }];
}

/**
 * The edit that connects a line's two ends, or nothing when neither end is on a block or both are
 * on the same one.
 */
function lineEdit(
  source: RecognitionSource,
  found: Extract<Recognition, { type: "line" }>,
  input: RecognizeInput,
): BoardOperation[] {
  const blocks = [...source.blocks()];
  const from = blockAt(blocks, found.from);
  const to = blockAt(blocks, found.to);
  if ((from === null && to === null) || from === to) return [];
  const free = (point: RecognizedPoint) => ({ x: Math.round(point.x), y: Math.round(point.y) });
  return [{
    action: "connect",
    id: idMaker(source)("c"),
    from: from ?? free(found.from),
    to: to ?? free(found.to),
    style: { ...input.line, endCap: found.arrow ? "stealth" : "none" },
  }];
}

/**
 * The edits that remove the blocks a scribble covers, refused when one is locked or there are too
 * many; none when it covers nothing.
 */
function scribbleEdits(
  source: RecognitionSource,
  found: Extract<Recognition, { type: "scribble" }>,
): BoardOperation[] {
  const hit: RecognitionBlock[] = [];
  for (const block of source.blocks()) {
    if (!holdsBlocks(block.kind) && covered(block, found.box) >= SCRIBBLE_COVER) hit.push(block);
  }
  const locked = hit.find((block) => block.locked);
  if (locked !== undefined) {
    throw new CommandError("locked_block", `block ${locked.id} is locked, so it is not erased`);
  }
  if (hit.length > MAX_SCRIBBLE_REMOVALS) {
    throw new CommandError(
      "too_large",
      `the scribble covers ${hit.length} blocks, more than ${MAX_SCRIBBLE_REMOVALS}`,
    );
  }
  return hit.map((block): BoardOperation => ({ action: "remove", id: block.id }));
}

/**
 * The edits that turn the stroke through `input.points` into what it is meant to be, as the module
 * describes; none for a stroke that is not recognized.
 */
export function planStrokeRecognition(
  source: RecognitionSource,
  input: RecognizeInput,
): BoardOperation[] {
  const found = recognizeStroke(strokePointsOf(input.points));
  switch (found.type) {
    case "outline":
      return withReplaced(source, input, shapeEdit(source, found, input));
    case "line":
      return withReplaced(source, input, lineEdit(source, found, input));
    case "scribble":
      return withReplaced(source, input, scribbleEdits(source, found));
    case "none":
      return [];
  }
}

/**
 * `edits` with the removal of the drawing the input replaces, when there are edits: refused as
 * `missing` for a block that is not a drawing here and `locked_block` for one locked in place.
 */
function withReplaced(
  source: RecognitionSource,
  input: RecognizeInput,
  edits: BoardOperation[],
): BoardOperation[] {
  if (input.replaces === undefined || edits.length === 0) return edits;
  const drawing = [...source.blocks()].find((block) => block.id === input.replaces);
  if (drawing === undefined || blockDefinition(drawing.kind)?.fields.points !== true) {
    throw new CommandError("missing", `there is no drawing ${input.replaces} to turn into a shape`);
  }
  if (drawing.locked) {
    throw new CommandError("locked_block", `drawing ${drawing.id} is locked, so it is not turned`);
  }
  const removed = edits.some((edit) => edit.action === "remove" && edit.id === drawing.id);
  return removed ? edits : [...edits, { action: "remove", id: drawing.id }];
}
