/**
 * @module
 * `board.block.restack` (ADR-0671): puts blocks and connectors back at the exact stacking keys they
 * had, and frames at the exact place in the order of frames. `board.block.arrange` moves items
 * relative to their neighbors and cannot say "the key this item had before"; taking a thread's work
 * back (ADR-0055) and putting a board back to a point (ADR-0244) need exactly that, so the board
 * stacks as it did and not merely as it looks close to. Each item becomes one `z` or `frameOrder`
 * edit, so the change undoes by putting every key back, and an item already at its key plans
 * nothing.
 *
 * ```mermaid
 * flowchart LR
 *   INPUT["blocks and connectors,<br/>each with the key it goes to"] --> CHECK{"Each one<br/>on the board?"}
 *   CHECK -->|"no"| REFUSE["missing"]
 *   CHECK -->|"yes"| SAME{"Already at that key?"}
 *   SAME -->|"yes"| NOTHING["Left out"]
 *   SAME -->|"no"| EDIT["z or frameOrder edit"]
 * ```
 */
import type { BoardOperation } from "@notorious/protocol";
import { CommandError, type PlanBoard as Board } from "./registry.ts";

/**
 * The most items one `board.block.restack` names, blocks and connectors together.
 */
export const MAX_RESTACKED = 1_000;

/**
 * A block put at the keys it had: `z` is its stacking key and `frameOrder` a frame's place in the
 * order of frames, each left alone when left out and taken away when null.
 */
export interface RestackedBlock {
  readonly id: string;
  readonly z?: string | null | undefined;
  readonly frameOrder?: string | null | undefined;
}

/**
 * A connector put at the stacking key it had, or with none when null.
 */
export interface RestackedConnector {
  readonly id: string;
  readonly z: string | null;
}

/**
 * What `board.block.restack` takes.
 */
export interface RestackInput {
  readonly blocks?: readonly RestackedBlock[] | undefined;
  readonly connectors?: readonly RestackedConnector[] | undefined;
}

/**
 * The edits that put each named item at its key. Throws a CommandError with `too_large` for more
 * than MAX_RESTACKED items and `missing` for an item that is not on the board; an item already at
 * its key is left out, so nothing to change plans no edit.
 */
export function planRestack(input: RestackInput, board: Board): BoardOperation[] {
  const blocks = input.blocks ?? [];
  const connectors = input.connectors ?? [];
  if (blocks.length + connectors.length > MAX_RESTACKED) {
    throw new CommandError("too_large", `restack names at most ${MAX_RESTACKED} items`);
  }
  const edits: BoardOperation[] = [];
  for (const { id, z, frameOrder } of blocks) {
    if (!board.hasBlock(id)) throw new CommandError("missing", `no block ${id}`);
    if (z !== undefined && board.zOf("block", id) !== z) {
      edits.push({ action: "z", item: "block", id, z });
    }
    if (frameOrder !== undefined && (board.block(id)?.frameOrder ?? null) !== frameOrder) {
      edits.push({ action: "frameOrder", id, frameOrder });
    }
  }
  for (const { id, z } of connectors) {
    if (!board.hasConnector(id)) throw new CommandError("missing", `no connector ${id}`);
    if (board.zOf("connector", id) !== z) edits.push({ action: "z", item: "connector", id, z });
  }
  return edits;
}
