/**
 * @module
 * How `board.block.fold` plans against a board (#550, ADR-0139): folding a block puts away the
 * blocks only a flow from it reaches, for everyone, and unfolding it shows them again. The fold is
 * one field on the block, so the edit is one `fold` per block named; which blocks it hides is read
 * from the flows each time (`foldedAway`), never stored.
 *
 * ```mermaid
 * flowchart LR
 *   IDS["The blocks named"] --> EACH{"Already folded that way?"}
 *   EACH -->|"yes"| SKIP["No edit"]
 *   EACH -->|"no, folding"| LEADS{"A flow leaves it?"}
 *   LEADS -->|"no"| REFUSE["Refused: invalid"]
 *   LEADS -->|"yes"| EDIT["A fold edit"]
 *   EACH -->|"no, unfolding"| EDIT
 * ```
 */
import type { Board } from "@notorious/model";
import { type FlowEdge, FlowGraph } from "@notorious/model/blocks";
import type { BoardOperation } from "@notorious/protocol";
import { CommandError } from "./registry.ts";

/**
 * The most blocks one fold command names.
 */
export const MAX_FOLDED_BLOCKS = 10_000;

/**
 * Why folding a block is refused: no flow leaves it, so it has nothing to fold away.
 */
export function leadsNowhere(id: string): string {
  return `block ${id} leads to no other block, so it has nothing to fold away. Draw a connector ` +
    "from it first";
}

/**
 * The `fold` edits that fold each of `ids` (or unfold it, with `folded` false), as one change. A
 * block already folded that way is left as it is, so folding a folded block changes nothing.
 * Folding a block no flow leaves for another block is refused with `invalid` naming it, since it would hide nothing;
 * unfolding one is allowed, so a fold left behind when its connectors went can be cleared. A block
 * the board does not have is kept, for the board to refuse by name. `drawn` are the connectors the
 * same run draws before the fold: they count as flows, so one run can draw a connector and fold the
 * block it leaves (#4486).
 */
export function foldEdits(
  board: Board,
  ids: readonly string[],
  folded: boolean,
  drawn: readonly FlowEdge[] = [],
): BoardOperation[] {
  // The graph is read once, and only when something is folded.
  let graph: FlowGraph | undefined;
  return ids.flatMap((id): BoardOperation[] => {
    const block = board.block(id);
    if (block === undefined) return [{ action: "fold", id, folded }];
    if ((block.folded === true) === folded) return [];
    if (folded) {
      // The graph keeps the first of two edges with one id: a connector drawn again is as drawn.
      graph ??= new FlowGraph([...drawn, ...board.connectors().values()]);
      if (!graph.outgoers(id).some((to) => to !== id)) {
        throw new CommandError("invalid", leadsNowhere(id));
      }
    }
    return [{ action: "fold", id, folded }];
  });
}
