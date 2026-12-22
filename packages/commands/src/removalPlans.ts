/**
 * @module
 * What removing a frame with its contents takes (#142, ADR-0093): every block it holds at any
 * depth, inner blocks first, except a block locked in place, which stays with everything it
 * holds. The board hands a kept block to the nearest frame left around it, or to the board, as
 * each frame around it goes, so it stays exactly where it is. A block of a kind this build does
 * not know stays too, since this build cannot say what removing it loses. A block someone else
 * holds is not left out here: the board refuses the whole removal naming who holds it, as it
 * refuses any change to a held block.
 *
 * The board's own reading is `boardRemovalSource`; the page and the story harness give one read
 * from the canvas's blocks, so they say what a Delete takes before they send it.
 *
 * ```mermaid
 * flowchart TB
 *   FRAME["The frame"] --> EACH{"Each block inside, outer first"}
 *   EACH -->|"locked, or of an unknown kind"| KEPT["Kept, with what it holds"]
 *   EACH -->|"otherwise"| GONE["Removed, inner blocks first"]
 *   GONE --> LAST["Then the frame itself"]
 * ```
 */
// The page imports the commands, so values come from the CRDT-free entry points.
import type { Board } from "@notorious/model";
import { blockDefinition } from "@notorious/model/blocks";
import type { BoardOperation } from "@notorious/protocol";
import { CommandError } from "./registry.ts";

/**
 * A board as a removal reads it.
 */
export interface RemovalSource {
  /**
   * The blocks `id` holds at any depth, each frame before what it holds; empty for a block that
   * holds nothing or does not exist.
   */
  descendantsOf(id: string): readonly string[];
  /**
   * The frame a block sits in, or null.
   */
  parentOf(id: string): string | null;
  /**
   * Whether a block is locked in place.
   */
  isLocked(id: string): boolean;
  /**
   * Whether this build knows the block's kind; false for no such block.
   */
  isKnown(id: string): boolean;
}

/**
 * What removing a block with its contents does to the blocks inside it.
 */
export interface ContentsRemoval {
  /**
   * The blocks removed, inner ones first, so each goes before the frame that holds it.
   */
  readonly removed: readonly string[];
  /**
   * The outermost kept blocks: locked in place, or of a kind this build does not know. What they
   * hold stays with them and is not listed.
   */
  readonly kept: readonly string[];
}

/**
 * The blocks inside `id` that a removal with its contents takes, and the ones it keeps.
 */
export function contentsOf(source: RemovalSource, id: string): ContentsRemoval {
  const inside = source.descendantsOf(id);
  if (inside.length === 0) return { removed: [], kept: [] };
  // Each frame comes before what it holds, so a block's frame has been weighed before it.
  const keptSet = new Set<string>();
  const removed: string[] = [];
  const kept: string[] = [];
  for (const block of inside) {
    const parent = source.parentOf(block);
    if (parent !== null && keptSet.has(parent)) {
      keptSet.add(block);
      continue;
    }
    if (source.isLocked(block) || !source.isKnown(block)) {
      keptSet.add(block);
      kept.push(block);
      continue;
    }
    removed.push(block);
  }
  return { removed: removed.reverse(), kept };
}

/**
 * The edits that remove block `id`: with `contents`, everything it holds that `contentsOf`
 * takes first, inner blocks first, then the block. A block that is not there is left to the
 * board, which refuses its removal as `missing`.
 */
export function planRemoval(
  source: RemovalSource,
  id: string,
  contents: boolean,
): BoardOperation[] {
  const inside = contents ? contentsOf(source, id).removed : [];
  return [...inside, id].map((each): BoardOperation => ({ action: "remove", id: each }));
}

/**
 * A board's frames as unwrapping reads them: each block's kind.
 */
export interface UnwrapSource {
  /**
   * The block's kind, or undefined when there is no such block.
   */
  kindOf(id: string): string | undefined;
}

/**
 * The edits that unwrap frames `ids` (#142): each is removed and the board hands what it holds
 * to the frame around it, or to the board, where it is. Refused whole with `missing` for a block
 * that is not there and `bad_block` for one that is not a frame. A frame locked in place is
 * refused by the board, since unwrapping removes it.
 */
export function planUnwrap(source: UnwrapSource, ids: readonly string[]): BoardOperation[] {
  for (const id of ids) {
    const kind = source.kindOf(id);
    if (kind === undefined) throw new CommandError("missing", `ids: no block ${id}`);
    const definition = blockDefinition(kind);
    if (definition?.canContain !== true) {
      const noun = definition?.noun.indefinite ?? "this block";
      throw new CommandError("bad_block", `ids: block ${id} is ${noun}, not a frame`);
    }
  }
  return ids.map((id): BoardOperation => ({ action: "remove", id }));
}

/**
 * The board as a removal reads it.
 */
export function boardRemovalSource(board: Board): RemovalSource {
  return {
    descendantsOf: (id) => board.descendantsOf([id]),
    parentOf: (id) => board.parentOf(id),
    isLocked: (id) => board.isLocked(id) === true,
    isKnown: (id) => board.kindOf(id) !== undefined,
  };
}
