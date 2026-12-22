/**
 * @module
 * How `board.block.group` and `board.block.ungroup` plan against a board (#188, ADR-0126), moved
 * into the groups plugin with its commands (ADR-0392). Grouping adds a group around blocks that
 * share one parent, makes them its members and puts them in one run of the stacking order where
 * the topmost of them was, the group directly above; ungrouping removes the group, which hands its
 * members to the group's own parent where they are. How a move, a resize or an arrange of a group
 * reaches its members, and the fitting of a group to its members after every change, are the
 * core's (`planMove`, `planResize` and `withMembers` in `@notorious/commands`, `groupFits` in the
 * model), so a stored group behaves the same with the plugin off.
 *
 * ```mermaid
 * flowchart LR
 *   GROUP["board.block.group"] --> CHECK["2+ blocks, one parent, no frame, none locked"]
 *   CHECK --> ADD["add the group"] --> PARENT["parent: each block to it"] --> Z["z: one run"]
 *   UNGROUP["board.block.ungroup"] --> REMOVE["remove: members go up a level"]
 * ```
 */
import { CommandError, type PlanBoard as Board } from "@notorious/commands";
import {
  blockDefinition,
  gatherRun,
  GROUP,
  isGroupKind,
  MAX_GROUP_MEMBERS,
  membersBounds,
} from "@notorious/model/blocks";
import { newCopyId } from "@notorious/model/fragment";
import { type BoardOperation, MAX_SIZE } from "@notorious/protocol";

/**
 * What `board.block.group` takes: the blocks to group and, optionally, the new group's id.
 */
export interface GroupInput {
  readonly blocks: readonly string[];
  readonly id?: string | undefined;
}

/**
 * The parent `ids` share, after refusing blocks that cannot be grouped: one that is missing, a
 * frame, one locked in place, or blocks with different parents (the reference whiteboard's rule).
 */
function sharedParent(board: Board, ids: readonly string[]): string | null {
  let parent: string | null | undefined;
  for (const id of ids) {
    const block = board.block(id);
    if (block === undefined) throw new CommandError("missing", `blocks: no block ${id}`);
    if (blockDefinition(block.kind)?.canContain === true) {
      throw new CommandError("invalid", "blocks: frames can't be grouped");
    }
    if (board.lockOf(id)?.locked === true) {
      throw new CommandError(
        "locked_block",
        `blocks: unlock items before grouping; ${id} is locked`,
      );
    }
    if (parent !== undefined && parent !== block.parent) {
      throw new CommandError("invalid", "blocks: items in different frames can't be grouped");
    }
    parent = block.parent;
  }
  return parent ?? null;
}

/**
 * The edits that group `input.blocks` (#188): the group added around their bounds inside the
 * parent they share, each block made its member, and the members put in one run of the stacking
 * order where the topmost of them was, the group's own key directly above. Refused with `invalid`
 * for fewer than two blocks, a frame, blocks in different frames or spread wider than a block can
 * be; `missing` for a block that is not there; `locked_block` for one locked in place; and
 * `exists` for an id that is taken.
 */
export function planGroup(input: GroupInput, board: Board): BoardOperation[] {
  // Each block once, then every refusal before anything is planned.
  const ids = [...new Set(input.blocks)];
  if (ids.length < 2) throw new CommandError("invalid", "blocks: a group needs two or more blocks");
  if (ids.length > MAX_GROUP_MEMBERS) {
    throw new CommandError("too_large", `blocks: a group holds at most ${MAX_GROUP_MEMBERS}`);
  }
  const parent = sharedParent(board, ids);
  const id = input.id ?? newCopyId("b", (taken) => board.hasBlock(taken));
  if (board.hasBlock(id)) throw new CommandError("exists", `id: block ${id} exists`);
  const box = membersBounds(board, ids);
  if (box === null || box.w >= MAX_SIZE || box.h >= MAX_SIZE) {
    throw new CommandError("invalid", "blocks: these blocks are too far apart to group");
  }
  const run = gatherRun(board.stackSource(), ids, 1);
  const z = run?.added[0];
  if (run === null || z === undefined) {
    throw new CommandError("invalid", "blocks: these blocks cannot be stacked as one group");
  }
  return [
    {
      action: "add",
      block: { id, kind: GROUP.kind, ...box, z, ...(parent === null ? {} : { parent }) },
    },
    ...ids.map((member): BoardOperation => ({ action: "parent", id: member, parent: id })),
    ...run.changes.map((change): BoardOperation => ({
      action: "z",
      item: change.item,
      id: change.id,
      z: change.z,
    })),
  ];
}

/**
 * The edits that ungroup `groups` one level (#188): each group removed, which hands its members
 * to the group's own parent, where they are and as they stack. Refused whole with `missing` for a
 * block that is not there, `bad_block` for one that is no group and `locked_block` for a group
 * locked in place.
 */
export function planUngroup(board: Board, groups: readonly string[]): BoardOperation[] {
  return [...new Set(groups)].map((id): BoardOperation => {
    const kind = board.kindOf(id);
    if (kind === undefined) throw new CommandError("missing", `groups: no block ${id}`);
    if (!isGroupKind(kind)) throw new CommandError("bad_block", `groups: ${id} is not a group`);
    if (board.lockOf(id)?.locked === true) {
      throw new CommandError("locked_block", `groups: ${id} is locked in place`);
    }
    return { action: "remove", id };
  });
}
