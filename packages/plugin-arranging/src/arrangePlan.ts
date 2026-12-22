/**
 * @module
 * How `board.block.arrange` plans against a board (#187, ADR-0070): the model's arrange rules
 * read the board's stacking order and spatial index, and each key they write becomes one `z`
 * edit, so the change undoes by putting every key back. Nothing to move plans no edit, and the
 * board actor then answers without a change or an undo step.
 *
 * ```mermaid
 * flowchart LR
 *   INPUT["blocks, connectors, to"] --> RULES["planArrange over board.stackSource()"]
 *   RULES -->|"keys"| EDITS["z edits, one change"]
 *   RULES -->|"missing, invalid, too_large"| REFUSED["CommandError"]
 * ```
 */
import { CommandError, type PlanBoard as Board } from "@notorious/commands";
// The rules come from the blocks entry, which holds no CRDT code, so the page can load them.
import { type ArrangeTarget, planArrange as arrangeRules } from "@notorious/model/blocks";
import type { BoardOperation } from "@notorious/protocol";

/**
 * What `board.block.arrange` takes.
 */
export interface ArrangeInput {
  readonly blocks: readonly string[];
  readonly connectors?: readonly string[] | undefined;
  readonly to: ArrangeTarget;
}

/**
 * The `z` edits that arrange the items named, or none when nothing would move. Throws a
 * CommandError naming an item that is not on the board, or a selection with nothing in it.
 */
export function planArrange(input: ArrangeInput, board: Board): BoardOperation[] {
  const planned = arrangeRules(board.stackSource(), input.blocks, input.connectors ?? [], input.to);
  if (!planned.ok) throw new CommandError(planned.code, planned.message);
  return planned.changes.map((change) => ({
    action: "z",
    item: change.item,
    id: change.id,
    z: change.z,
  }));
}
