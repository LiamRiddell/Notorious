/**
 * @module
 * How `board.frame.reorder` and `board.frame.organize` plan against a board (#139, ADR-0205). A
 * frame's place in the order of frames is a stacking key in its `frameOrder`; frames with one come
 * first, by key, and the rest after them in reading order (`inFrameOrder`). Frames are ordered
 * among the frames of their own level: those on the board, or those right inside one frame.
 *
 * Moving frames before or after another gives the moved frames keys in the gap, and gives keys to
 * the frames without one that they pass, so they keep their places; a gap too narrow takes in its
 * neighbors (`placeRun`). Organizing takes every key away, so the frames read in reading order.
 * Both commands are the frames plugin's (#1544, ADR-0387); the key a frame stores and the field
 * `board.block.add` takes it in are the core's (`frameOrderField.ts` in `@notorious/commands`).
 *
 * ```mermaid
 * flowchart LR
 *   MOVE["Frames moved beside a frame"] --> LEVEL["Its level, in order, without them"]
 *   LEVEL --> GAP{"Is the gap among keyed frames?"}
 *   GAP -->|"yes"| RUN["Keys for the moved frames"]
 *   GAP -->|"no"| PASS["Keys for the unkeyed frames passed, then the moved"]
 *   RUN & PASS --> EDITS["frameOrder edits, one change"]
 * ```
 */
import { CommandError, type PlanBoard as Board } from "@notorious/commands";
import {
  type Block,
  blockDefinition,
  inFrameOrder,
  type KeyedItem,
  placeRun,
} from "@notorious/model/blocks";
import type { BoardOperation } from "@notorious/protocol";

/**
 * The most frames one reorder moves: a selection of a large board's frames.
 */
export const MAX_REORDERED_FRAMES = 10_000;

/**
 * Which side of the frame named the moved frames go.
 */
export const REORDER_PLACES = ["before", "after"] as const;

/**
 * A reorder's input: the frames moved, in the order they go, and the frame they go beside.
 */
export interface ReorderInput {
  readonly ids: readonly string[];
  readonly frame: string;
  readonly place: (typeof REORDER_PLACES)[number];
}

/**
 * Whether `block` is a kind that frames.
 */
function frames(block: Block): boolean {
  return blockDefinition(block.kind)?.fields.framing === true;
}

/**
 * The frame `id`, or a refusal: `missing` for no such block, `bad_block` for one that is not a
 * frame.
 */
function frameOf(board: Board, id: string, field: string): Block {
  const block = board.block(id);
  if (block === undefined) throw new CommandError("missing", `${field}: no block ${id}`);
  if (!frames(block)) {
    const noun = blockDefinition(block.kind)?.noun.indefinite ?? "this block";
    throw new CommandError("bad_block", `${field}: ${noun} has no place in the order of frames`);
  }
  return block;
}

/**
 * The level a frame is ordered on: the frame right around it, or null for the board. A frame
 * inside a group or anything else that does not frame is on the board's level, as the Frames
 * panel lists it.
 */
function levelOf(board: Board, frame: Block): string | null {
  if (frame.parent === null) return null;
  const parent = board.block(frame.parent);
  return parent !== undefined && frames(parent) ? parent.id : null;
}

/**
 * The frames of one level, in the order of frames.
 */
function framesOnLevel(board: Board, level: string | null): Block[] {
  const onLevel = [...board.blocks().values()].filter((block) =>
    frames(block) && levelOf(board, block) === level
  );
  return inFrameOrder(onLevel);
}

/**
 * The `frameOrder` edits that move `ids` before or after `frame`, in the order given, as one
 * change. Every frame moved must be on the level of the frame it goes beside, and must not be that
 * frame. Refused with `missing` for a block that is not there, `bad_block` for one that is not a
 * frame, and `invalid` for a frame on another level or the frame itself. A reorder that leaves
 * the order as it is changes nothing.
 */
export function planReorder(board: Board, input: ReorderInput): BoardOperation[] {
  const beside = frameOf(board, input.frame, "frame");
  const level = levelOf(board, beside);
  const moved = input.ids.map((id, at) => {
    const frame = frameOf(board, id, `ids[${at}]`);
    if (frame.id === beside.id) {
      throw new CommandError("invalid", `ids[${at}]: a frame cannot go beside itself`);
    }
    if (levelOf(board, frame) !== level) {
      throw new CommandError(
        "invalid",
        `ids[${at}]: frame ${id} is not on the level of frame ${beside.id}; frames are ordered ` +
          "among the frames beside them",
      );
    }
    return frame;
  });
  const movedIds = new Set(input.ids);
  const before = framesOnLevel(board, level);
  const rest = before.filter((frame) => !movedIds.has(frame.id));
  const at = rest.findIndex((frame) => frame.id === beside.id);
  const gap = input.place === "before" ? at : at + 1;
  const after = [...rest.slice(0, gap), ...moved, ...rest.slice(gap)];
  if (after.every((frame, index) => before[index]?.id === frame.id)) return [];
  const keyed = rest.filter((frame) => frame.frameOrder !== undefined);
  // The unkeyed frames before the gap come with the run, so they keep their places ahead of it.
  const passed = gap > keyed.length ? rest.slice(keyed.length, gap) : [];
  const run = [...passed, ...moved];
  const entries: KeyedItem[] = keyed.map((frame) => ({
    id: frame.id,
    item: "block",
    z: frame.frameOrder ?? "",
  }));
  const placement = placeRun(entries, Math.min(gap, keyed.length), run.length);
  if (placement.placed.length !== run.length) {
    throw new CommandError("invalid", "the frames' order has no room left; organize the frames");
  }
  const keys = new Map<string, string>();
  run.forEach((frame, index) => keys.set(frame.id, placement.placed[index] ?? ""));
  for (const { entry, z } of placement.neighbors) keys.set(entry.id, z);
  return [...keys].flatMap(([id, key]): BoardOperation[] =>
    board.block(id)?.frameOrder === key ? [] : [{ action: "frameOrder", id, frameOrder: key }]
  );
}

/**
 * The `frameOrder` edits that take every frame's place away, so the frames read in reading order
 * (Organize frames in the reference whiteboard), as one change. A board whose frames have no place
 * changes nothing.
 */
export function planOrganize(board: Board): BoardOperation[] {
  return [...board.blocks().values()].flatMap((block): BoardOperation[] =>
    frames(block) && block.frameOrder !== undefined
      ? [{ action: "frameOrder", id: block.id, frameOrder: null }]
      : []
  );
}
