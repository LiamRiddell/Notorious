/**
 * @module
 * How moving, resizing and arranging a group reach its members (#188, ADR-0126). A group's box
 * follows its members: the collaboration server fits it after every change, so a move or a resize
 * of the group is planned as the same move or scale of every block in it, and arranging a group
 * arranges its members as one run. These stay the core's whether the groups plugin is on or off,
 * since a stored group's members move with it either way; `board.block.group` and
 * `board.block.ungroup` and their plans are the groups plugin's (ADR-0392).
 *
 * ```mermaid
 * flowchart LR
 *   MOVE["move or resize a group"] --> MEMBERS["the same move or scale of every block in it"]
 *   ARRANGE["arrange a group"] --> RUN["the group and every block in it, one run"]
 * ```
 */
import type { Board } from "@notorious/model";
// The rules come from the blocks entry, which holds no CRDT code, so the page can load them.
import { blockDefinition, isGroupKind } from "@notorious/model/blocks";
import { type BoardOperation, MAX_COORDINATE, MAX_SIZE } from "@notorious/protocol";

/**
 * The blocks a group holds at any depth that are not groups: what draws, and what moves when the
 * group does. Empty for a block that is no group.
 */
function drawnMembers(board: Board, id: string): string[] {
  if (!isGroupKind(board.kindOf(id))) return [];
  return board.descendantsOf([id]).filter((member) => !isGroupKind(board.kindOf(member)));
}

/**
 * The edits that move block `id` so its top left corner is at `x`, `y`: one `move`, or for a
 * group the same move of every block in it, which the server fits the group to (ADR-0126). Only
 * a group is read whole: any other block is one `move` from its kind alone, so a drag of 10,000
 * blocks plans in milliseconds (#1324).
 */
export function planMove(board: Board, id: string, x: number, y: number): BoardOperation[] {
  // A group locked in place is one `move` of its own, which the board refuses by name: moving its
  // unlocked members instead would leave a change its undo, which sets the group's box back,
  // could not make.
  if (!isGroupKind(board.kindOf(id)) || board.isLocked(id)) return [{ action: "move", id, x, y }];
  const group = board.block(id);
  const members = group === undefined ? [] : drawnMembers(board, id);
  if (group === undefined || members.length === 0) return [{ action: "move", id, x, y }];
  const dx = x - group.x;
  const dy = y - group.y;
  return members.flatMap((member): BoardOperation[] => {
    const block = board.block(member);
    if (block === undefined) return [];
    return [{ action: "move", id: member, x: onBoard(block.x + dx), y: onBoard(block.y + dy) }];
  });
}

/**
 * A coordinate kept on the board.
 */
function onBoard(value: number): number {
  return Math.min(MAX_COORDINATE, Math.max(-MAX_COORDINATE, value));
}

/**
 * A side kept between `least` and the largest size.
 */
function sized(value: number, least: number): number {
  return Math.min(MAX_SIZE, Math.max(least, value));
}

/**
 * The edits that set block `id`'s size to `w` by `h`: one `resize`, or for a group every block
 * in it scaled about the group's top left corner, its place and size, each kept to its kind's
 * smallest size (ADR-0126). Text inside is not scaled.
 */
export function planResize(board: Board, id: string, w: number, h: number): BoardOperation[] {
  // Only a group is read whole, as `planMove` reads it (#1324), and one locked in place is not.
  if (!isGroupKind(board.kindOf(id)) || board.isLocked(id)) return [{ action: "resize", id, w, h }];
  const group = board.block(id);
  const members = group === undefined ? [] : drawnMembers(board, id);
  if (group === undefined || members.length === 0) return [{ action: "resize", id, w, h }];
  // Every member's place and size scale about the group's top left corner, as the group's do.
  const scaleX = w / group.w;
  const scaleY = h / group.h;
  return members.flatMap((member): BoardOperation[] => {
    const block = board.block(member);
    const least = blockDefinition(block?.kind)?.minimumSize;
    if (block === undefined || least === undefined) return [];
    return [
      {
        action: "move",
        id: member,
        x: onBoard(group.x + (block.x - group.x) * scaleX),
        y: onBoard(group.y + (block.y - group.y) * scaleY),
      },
      {
        action: "resize",
        id: member,
        w: sized(block.w * scaleX, least.w),
        h: sized(block.h * scaleY, least.h),
      },
    ];
  });
}

/**
 * `blocks` with every block each group among them holds, at any depth, after it, so arranging a
 * group arranges its members as one run (ADR-0126). Each block is named once.
 */
export function withMembers(board: Board, blocks: readonly string[]): string[] {
  const groups = blocks.filter((id) => isGroupKind(board.kindOf(id)));
  if (groups.length === 0) return [...blocks];
  return [...new Set([...blocks, ...board.descendantsOf(groups)])];
}
