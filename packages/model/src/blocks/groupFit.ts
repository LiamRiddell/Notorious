/**
 * @module
 * Keeping every group true to its members (#188, ADR-0126): after a change, each group whose
 * members it touched is fitted to their bounds, and a group left with fewer than two members
 * dissolves, its last member going to the group's own parent. The edits come one at a time, the
 * innermost group first, and each is read from the board as the edits before it left it, so the
 * collaboration server applies each before asking for the next and a group around a dissolved one
 * is fitted after it.
 *
 * ```mermaid
 * flowchart TD
 *   CHANGE["a change's edits applied"] --> AROUND["the groups around what they touched"]
 *   AROUND --> DEEPEST["the innermost group left"]
 *   DEEPEST -->|"fewer than 2 members"| REMOVE["remove: its member goes up a level"]
 *   DEEPEST -->|"members moved"| FIT["move and resize to their bounds"]
 *   REMOVE --> UP["its own group next"]
 *   FIT --> UP
 *   UP --> DEEPEST
 * ```
 */
import { type BlockKind, type BoardOperation, MAX_COORDINATE, MAX_SIZE } from "@notorious/protocol";
import type { Block } from "./block.ts";
import { MAX_GROUP_DEPTH } from "./group.ts";
import { isGroupKind } from "./registry.ts";
import { turnedBounds, type TurnRect } from "./turning.ts";

/**
 * The read side of a board that fitting needs: a block by id, its kind, its parent and the
 * blocks it holds, as the board answers them.
 */
export interface FittedBoard {
  block(id: string): Block | undefined;
  kindOf(id: string): BlockKind | undefined;
  parentOf(id: string): string | null;
  childrenOf(id: string): string[];
}

/**
 * The groups `ids` sit in, at every depth, each once: the groups a change to those blocks may
 * have to fit. A group named among `ids` is one of them too.
 */
export function groupsAround(board: FittedBoard, ids: Iterable<string>): Set<string> {
  const found = new Set<string>();
  for (const id of ids) {
    let at: string | null = isGroupKind(board.kindOf(id)) ? id : board.parentOf(id);
    for (let depth = 0; at !== null && depth <= MAX_GROUP_DEPTH; depth++) {
      if (found.has(at) || !isGroupKind(board.kindOf(at))) break;
      found.add(at);
      at = board.parentOf(at);
    }
  }
  return found;
}

/**
 * The bounds of blocks `ids`, each turned block by the upright box around it, or null for none
 * the board holds; kept inside the board's coordinates and its largest size.
 */
export function membersBounds(board: FittedBoard, ids: readonly string[]): TurnRect | null {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const id of ids) {
    const block = board.block(id);
    if (block === undefined) continue;
    const box = turnedBounds(block, block.rotation);
    left = Math.min(left, box.x);
    top = Math.min(top, box.y);
    right = Math.max(right, box.x + box.w);
    bottom = Math.max(bottom, box.y + box.h);
  }
  if (left === Infinity) return null;
  // A box the board can hold: members spread wider than the largest block keep a box of that
  // size from their top left corner, which the group command never makes (ADR-0126).
  const x = Math.min(MAX_COORDINATE, Math.max(-MAX_COORDINATE, left));
  const y = Math.min(MAX_COORDINATE, Math.max(-MAX_COORDINATE, top));
  const side = (length: number) => Math.min(MAX_SIZE, Math.max(1, length));
  return { x, y, w: side(right - x), h: side(bottom - y) };
}

/**
 * How many groups directly around block `id` it sits in, one inside the next. A group inside
 * another always counts one more than it, which is the order fitting needs.
 */
function groupDepth(board: FittedBoard, id: string): number {
  let depth = 0;
  let at = board.parentOf(id);
  while (at !== null && depth <= MAX_GROUP_DEPTH && isGroupKind(board.kindOf(at))) {
    depth++;
    at = board.parentOf(at);
  }
  return depth;
}

/**
 * The edits that keep `groups` true to their members, innermost first: `remove` for a group with
 * fewer than two members, and `move` and `resize` for one whose box is not its members' bounds.
 * Each edit is worked out after the caller applied the one before, so the caller applies each
 * before taking the next. A group that is gone, or no group, is passed over.
 */
export function* groupFits(
  board: FittedBoard,
  groups: Iterable<string>,
): Generator<BoardOperation, void, void> {
  const pending = new Set(groups);
  while (pending.size > 0) {
    // The innermost group left, so a group is fitted after the groups inside it.
    let id = "";
    let deepest = -1;
    for (const candidate of pending) {
      const depth = groupDepth(board, candidate);
      if (depth > deepest) [id, deepest] = [candidate, depth];
    }
    pending.delete(id);
    const block = board.block(id);
    if (block === undefined || !isGroupKind(block.kind)) continue;
    const parent = board.parentOf(id);
    const members = board.childrenOf(id);
    const bounds = members.length < 2 ? null : membersBounds(board, members);
    if (bounds === null) {
      yield { action: "remove", id };
    } else {
      const moved = bounds.x !== block.x || bounds.y !== block.y;
      const resized = bounds.w !== block.w || bounds.h !== block.h;
      if (moved) yield { action: "move", id, x: bounds.x, y: bounds.y };
      if (resized) yield { action: "resize", id, w: bounds.w, h: bounds.h };
      if (!moved && !resized) continue;
    }
    if (parent !== null && isGroupKind(board.kindOf(parent))) pending.add(parent);
  }
}
