/**
 * @module
 * How the copy commands plan against a board (ADR-0066): `board.blocks.copy` answers a fragment
 * made from what a read of the blocks and their contents returned, and `board.blocks.paste` reads
 * a fragment and adds its blocks under new ids, centered on a point or where they were, through
 * the model's one way of making copies (`copyOperations`). The board answers where its blocks are
 * through its spatial index, so the frame a pasted block joins is found without reading every
 * block.
 */
// The page imports the commands, so values come from the CRDT-free fragment entry point:
// the model's main entry point would pull Loro into the page.
import type { Board } from "@notorious/model";
import {
  boundsOfFragment,
  copyOperations,
  type CopyPlacement,
  type CopyShift,
  type DuplicateDirection,
  duplicateShift,
  fragmentOf,
  type FragmentSource,
  joinsFrames,
  newCopyId,
  plainFragmentSource,
  readFragment,
} from "@notorious/model/fragment";
import { type BlocksMessage, type BoardOperation, ITEM_ID_PATTERN } from "@notorious/protocol";
import { CONTENT_ASSET_PATTERN } from "@notorious/protocol/contentPointer";
import { CommandError, type RequestAnswer } from "./registry.ts";
import { list, nullable, object, optional, text } from "./schema.ts";

/**
 * A board as a fragment is made from: its blocks one at a time, what its frames hold, and its
 * connectors among a set of blocks.
 */
export function boardFragmentSource(board: Board): FragmentSource {
  return {
    block: (id) => board.block(id),
    descendantsOf: (ids) => board.descendantsOf(ids),
    connectorsAmong: (ids) => board.connectorsAmong(ids),
  };
}

/**
 * What `board.blocks.copy` answers: the fragment made from the blocks and connectors the read
 * returned, named by the board it was read from.
 */
export function copyAnswer(ids: readonly string[], reply: BlocksMessage): RequestAnswer {
  const blocks = reply.blocks.map(({ points, image, ...block }) => ({
    ...block,
    style: { ...block.style },
    ...(points === undefined ? {} : { points: [...points] }),
    ...(image === undefined ? {} : { image: { ...image } }),
  }));
  const source = plainFragmentSource(blocks, reply.connectors);
  const made = fragmentOf(source, ids, reply.board);
  return made.ok ? { ok: true, value: { fragment: made.fragment } } : made;
}

/**
 * A maker of new ids for one plan: never one the board uses, nor one the plan made already.
 */
function newIds(board: Board): (prefix: "b" | "c") => string {
  const made = new Set<string>();
  return (prefix) => {
    const id = newCopyId(
      prefix,
      (taken) => made.has(taken) || board.hasBlock(taken) || board.hasConnector(taken),
    );
    made.add(id);
    return id;
  };
}

/**
 * Where a copy's blocks go on `board`: moved by `shift`, each top-level block into `parent` when
 * one is given (null for the board), else a card into the innermost frame under its new middle.
 */
export function boardPlacement(
  board: Board,
  shift: CopyShift,
  parent?: string | null,
): CopyPlacement {
  return {
    ...shift,
    frameFor: (block, center) => {
      if (parent !== undefined) return parent;
      return joinsFrames(block) ? board.frameAt(center.x, center.y) : null;
    },
    newId: newIds(board),
    hasLayer: (id) => board.layer(id) !== undefined,
  };
}

/**
 * The new content documents a paste points its pointed blocks at: each pair names a block of the
 * fragment and the asset of the document the core made for it (#1674).
 */
export const PASTE_POINTERS = list(
  object({
    block: text({ max: 64, pattern: ITEM_ID_PATTERN, description: "A block id of the fragment" }),
    asset: text({
      min: 26,
      max: 26,
      pattern: CONTENT_ASSET_PATTERN,
      description: "The new document's asset, by its id",
    }),
  }),
  { max: 64, description: "The new content document each pointed block points at" },
);

/**
 * What a paste adds to where it lands: the frame its top-level blocks go into (null for the
 * board), and the new documents its pointed blocks point at.
 */
export const PASTE_PLACEMENT = {
  parent: optional(
    nullable(text({ max: 64, pattern: ITEM_ID_PATTERN, description: "A block id" })),
  ),
  pointers: optional(PASTE_POINTERS),
};

/**
 * What `board.blocks.paste` takes.
 */
export interface PasteInput {
  readonly fragment: unknown;
  /**
   * The new documents a paste points its pointed blocks at, by the id of the fragment's block
   * (#1674). The core makes them from the source's value; a fragment's own pointer is never kept.
   */
  readonly pointers?: readonly { readonly block: string; readonly asset: string }[] | undefined;
  readonly at?: { readonly x: number; readonly y: number } | undefined;
  readonly parent?: string | null | undefined;
}

/**
 * The edits that paste a fragment: read and checked whole first, then every block added under a
 * new id, centered on `at` (whole board units) or where it was copied, into `parent` or the
 * frame under each top-level block. Throws a CommandError naming what is wrong, `newer_fragment`
 * for a fragment from a later Notorious and `older_fragment` for one from before vault format 3.
 */
export function planPaste(input: PasteInput, board: Board): BoardOperation[] {
  const read = readFragment(input.fragment);
  if (!read.ok) throw new CommandError(read.code, read.message);
  const fragment = read.fragment;
  // The bounds are worked out again from the blocks, or a copy of lines alone from its lines'
  // ends (ADR-0447): a fragment from outside may say anything.
  const bounds = boundsOfFragment(fragment);
  const shift = input.at === undefined ? { dx: 0, dy: 0 } : {
    dx: Math.round(input.at.x - (bounds.x + bounds.w / 2)),
    dy: Math.round(input.at.y - (bounds.y + bounds.h / 2)),
  };
  // A paste never keeps a fragment's pointer: only a document the core made for it is pointed at.
  const pointers = new Map((input.pointers ?? []).map((pair) => [pair.block, pair.asset]));
  const placement = { ...boardPlacement(board, shift, input.parent), pointers };
  const plan = copyOperations(fragment, placement);
  if (!plan.ok) throw new CommandError(plan.code, plan.message);
  return plan.operations;
}

/**
 * What `board.block.duplicate` takes.
 */
export interface DuplicateInput {
  readonly blocks: readonly string[];
  readonly connectors?: readonly string[] | undefined;
  readonly direction?: DuplicateDirection | undefined;
  readonly offset?: { readonly x: number; readonly y: number } | undefined;
}

/**
 * The frames that hold any of `ids` on the board, at any depth: a copy placed beside a block
 * inside a frame overlaps that frame, which does not make the place taken.
 */
function framesAround(board: Board, ids: readonly string[]): Set<string> {
  const around = new Set<string>();
  for (const id of ids) {
    let at = board.parentOf(id);
    // The walk stops at a loop, which a board's parents may hold until they are settled.
    while (at !== null && !around.has(at)) {
      around.add(at);
      at = board.parentOf(at);
    }
  }
  return around;
}

/**
 * The edits that duplicate blocks: the blocks named, what their frames hold and the connectors
 * whose two ends are copied, under new ids, placed by the offset or the direction asked for or,
 * with neither, beside the originals on the first free side (right, left, below, above) the
 * board's spatial index finds. Each top-level copy joins the frame under its new middle. Throws a
 * CommandError naming a block or connector that is not there, or a place past the board's edge.
 */
export function planDuplicate(input: DuplicateInput, board: Board): BoardOperation[] {
  if (input.direction !== undefined && input.offset !== undefined) {
    throw new CommandError("invalid", "give a direction or an offset, not both");
  }
  const missing = (input.connectors ?? []).find((id) => !board.hasConnector(id));
  if (missing !== undefined) throw new CommandError("missing", `no connector ${missing}`);
  const made = fragmentOf(boardFragmentSource(board), input.blocks, null);
  if (!made.ok) throw new CommandError(made.code, made.message);
  const around = framesAround(board, input.blocks);
  const placed = duplicateShift(
    made.fragment,
    input,
    (rect) => board.blocksOverlapping(rect, around).length === 0,
  );
  if (!placed.ok) throw new CommandError(placed.code, placed.message);
  const plan = copyOperations(made.fragment, boardPlacement(board, placed.shift));
  if (!plan.ok) throw new CommandError(plan.code, plan.message);
  return plan.operations;
}
