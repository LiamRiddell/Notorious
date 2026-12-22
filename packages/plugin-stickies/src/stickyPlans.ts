/**
 * @module
 * How the sticky's own commands plan against a board (ADR-0116). `board.sticky.shape` (#116)
 * gives each sticky named the shape asked for: a `style` edit setting `stickyShape`, and its width
 * made its height times the shape's ratio about its middle, its height and its top kept, so its
 * text stays where it was and only its sides move. A sticky already of that shape and width is
 * left out, so a switch that changes nothing has no seq. Refused whole with `missing` for a block
 * that is not there and `bad_block` for one that is not a sticky; a sticky locked in place, or
 * held by someone else, is refused by the board, by name.
 *
 * `board.sticky.size` (#43) gives each sticky named its S, M or L size for its shape about its
 * middle, and a fixed type size scaled with it, so its text grows with it; a block of another
 * kind is left out, and the whole is refused with `bad_block` when no block named is a sticky.
 *
 * `board.sticky.add_next` (#205) adds the empty sticky that Tab, Shift+Tab or Ctrl+D makes while
 * a sticky is edited: the same color, shape, size and type size, NEXT_STICKY_GAP to its right or
 * below it, further out past any card or shape in the way (`nextStickyPlace`), in the frame
 * under its middle by the capture rule of #110. Refused with `missing` for no block, `bad_block`
 * for a block that is not a sticky, and `invalid` past the edge of the board.
 *
 * ```mermaid
 * flowchart LR
 *   IDS["ids, shape"] --> CHECK{"Each a sticky?"}
 *   CHECK -->|"no"| REFUSE["Refused: missing or bad_block"]
 *   CHECK -->|"yes"| SAME{"Already that shape and width?"}
 *   SAME -->|"yes"| SKIP["Left out"]
 *   SAME -->|"no"| EDITS["style, move, resize: about its middle"]
 * ```
 */
import { roundToHundredths } from "@notorious/common";
import { CommandError, type PlanBoard as Board } from "@notorious/commands";
import {
  type Block,
  blockDefinition,
  declarationOf,
  type NextStickyDirection,
  nextStickyPlace,
  type QuickRect,
  readStyle,
  STICKY_SHAPE_RATIOS,
  type StickyShape,
  stickySize,
  type StickySizeName,
} from "@notorious/model/blocks";
import { newCopyId } from "@notorious/model/fragment";
import { type BoardOperation, MAX_COORDINATE } from "@notorious/protocol";
import { STICKY, stickyShapeOfBlock } from "./stickyDefinition.ts";

/**
 * The sticky `id` on the board, refused with `missing` for no block and `bad_block` for a block
 * of another kind.
 */
export function stickyOf(board: Board, id: string, field = "ids"): Block {
  const block = board.block(id);
  if (block === undefined) throw new CommandError("missing", `${field}: no block ${id}`);
  if (block.kind !== STICKY.kind) {
    const noun = blockDefinition(block.kind)?.noun.indefinite ?? "this block";
    throw new CommandError("bad_block", `${field}: block ${id} is ${noun}, not a sticky`);
  }
  return block;
}

/**
 * The shape a sticky has: the one it stores, or the one its proportions are nearest when it
 * stores none (a sticky from a newer build's shape, or one an import made).
 */
export function stickyShapeOf(block: Block): StickyShape {
  return stickyShapeOfBlock(block);
}

/**
 * The edits that give sticky `block` its `shape` at height `h`, about its middle: its shape when
 * it changes, its place when its left side moves, its size when it changes.
 */
export function reshapeSticky(
  block: Block,
  shape: StickyShape,
  h: number,
): BoardOperation[] {
  const w = roundToHundredths(h * STICKY_SHAPE_RATIOS[shape]);
  const x = roundToHundredths(block.x + (block.w - w) / 2);
  const y = roundToHundredths(block.y + (block.h - h) / 2);
  const edits: BoardOperation[] = [];
  if (readStyle(STICKY, block.style).stickyShape !== shape) {
    edits.push({ action: "style", id: block.id, style: Object.freeze({ stickyShape: shape }) });
  }
  if (x !== block.x || y !== block.y) edits.push({ action: "move", id: block.id, x, y });
  if (w !== block.w || h !== block.h) edits.push({ action: "resize", id: block.id, w, h });
  return edits;
}

/**
 * The edits that give each sticky of `ids` the shape `shape`, its height kept.
 */
export function planStickyShape(
  board: Board,
  ids: readonly string[],
  shape: StickyShape,
): BoardOperation[] {
  return ids.flatMap((id) => {
    const block = stickyOf(board, id);
    return reshapeSticky(block, shape, block.h);
  });
}

/**
 * A sticky's fixed type size scaled by `factor`, to a tenth and within the sizes it takes; none
 * for Auto or no change.
 */
function scaledType(block: Block, factor: number): BoardOperation[] {
  const size = readStyle(STICKY, block.style).fontSize;
  const declared = declarationOf(STICKY.style, "fontSize");
  if (typeof size !== "number" || declared?.type !== "number" || factor === 1) return [];
  const scaled = Math.round(size * factor * 10) / 10;
  const fontSize = Math.min(declared.maximum, Math.max(declared.minimum, scaled));
  if (!Number.isFinite(fontSize) || fontSize === size) return [];
  return [{ action: "style", id: block.id, style: Object.freeze({ fontSize }) }];
}

/**
 * The edits that give each sticky of `ids` the size `name` for its shape about its middle, its
 * fixed type size scaled with it; blocks of other kinds are left out, and the whole is refused
 * when none is a sticky.
 */
export function planStickySize(
  board: Board,
  ids: readonly string[],
  name: StickySizeName,
): BoardOperation[] {
  const edits: BoardOperation[] = [];
  let stickies = 0;
  let other: string | undefined;
  for (const id of ids) {
    const block = board.block(id);
    if (block === undefined) throw new CommandError("missing", `ids: no block ${id}`);
    if (block.kind !== STICKY.kind) {
      other ??= blockDefinition(block.kind)?.noun.indefinite ?? "this block";
      continue;
    }
    stickies++;
    const shape = stickyShapeOf(block);
    const size = stickySize(shape, name);
    edits.push(...reshapeSticky(block, shape, size.h));
    if (block.h > 0) edits.push(...scaledType(block, size.h / block.h));
  }
  if (stickies === 0) {
    throw new CommandError("bad_block", `ids: ${other ?? "this block"} has no sticky size`);
  }
  return edits;
}

/**
 * What `board.sticky.add_next` takes: the sticky edited and where the next one goes.
 */
export interface AddNextStickyInput {
  readonly from: string;
  readonly direction: NextStickyDirection;
}

/**
 * Whether a box lies on the board: every edge within MAX_COORDINATE of the origin.
 */
function onBoard(rect: QuickRect): boolean {
  return [rect.x, rect.y, rect.x + rect.w, rect.y + rect.h].every((value) =>
    Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE
  );
}

/**
 * The edit that adds the next sticky from sticky `input.from` (#205): empty, with its style and
 * size, beside it in `input.direction` on the first spot no card or shape takes, in the frame
 * under its middle.
 */
export function planAddNextSticky(input: AddNextStickyInput, board: Board): BoardOperation[] {
  const source = board.block(input.from);
  if (source === undefined) throw new CommandError("missing", `from: no block ${input.from}`);
  if (source.kind !== STICKY.kind) {
    throw new CommandError("bad_block", "Only sticky notes can add a next sticky");
  }
  // A spot is taken by a card or a shape there; a frame's inside is free board.
  const taken = (rect: QuickRect) =>
    board.blocksOverlapping(rect).some((id) =>
      blockDefinition(board.block(id)?.kind)?.canContain !== true
    );
  const place = nextStickyPlace(source, input.direction, taken);
  if (!onBoard(place)) {
    throw new CommandError("invalid", "the next sticky would land past the edge of the board");
  }
  const id = newCopyId("b", (one) => board.hasBlock(one) || board.hasConnector(one));
  const parent = board.frameAt(place.x + place.w / 2, place.y + place.h / 2);
  return [{
    action: "add",
    block: {
      id,
      kind: STICKY.kind,
      ...place,
      title: STICKY.defaultTitle([]),
      ...(Object.keys(source.style).length === 0 ? {} : { style: { ...source.style } }),
      ...(parent === null ? {} : { parent }),
    },
  }];
}
