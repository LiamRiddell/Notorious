/**
 * @module
 * Collapsing and expanding a mind map branch (#1833, mind-map.md sections 7 and 13):
 * `board.mindmap.collapse` folds a node, which puts away the nodes only it leads to (its whole
 * branch) with their lines, and shows them again when expanded. The fold is the board's own
 * (`board.block.fold`, ADR-0139), one field on the node, so a collapse is one change and one undo
 * step, nothing is moved or removed, and agents, search and export still read every node. The
 * command exists so an agent names the map's own words: a block that is no node of a map, a frame
 * and a leaf with no branch are refused by name, where `board.block.fold` takes any block.
 *
 * ```mermaid
 * flowchart LR
 *   NODE["A node of a map"] --> HAS{"Has a branch below it?"}
 *   HAS -->|"no, and collapsing"| REFUSED["Refused: invalid"]
 *   HAS -->|"yes"| SAME{"Already that way?"}
 *   SAME -->|"yes"| NOTHING["No edit"]
 *   SAME -->|"no"| FOLD["One fold edit"]
 * ```
 */
import {
  CommandError,
  mapChildren,
  type PlanBlock as Block,
  type PlanBoard as Board,
} from "@notorious/commands";
import type { BoardOperation } from "@notorious/protocol";
import { mapRootOf } from "./mindMapBranches.ts";
import { mapNode } from "./mindMapPlans.ts";

/**
 * Whether the node has a child that is a block on the board: a branch to put away.
 */
function hasBranch(board: Board, node: Block): boolean {
  return mapChildren(board.connectorsTouching(node.id), node.id).some((child) =>
    board.block(child) !== undefined
  );
}

/**
 * The edits that collapse node `input.id`, or expand it with `collapsed` false. A node already that
 * way changes nothing. Refused `missing` for a block that is not there, `bad_block` for a frame,
 * and `invalid` for a block in no mind map and for collapsing a node with no branch below it.
 * Expanding is allowed on any node of a map, so a fold left on a leaf when its lines went can be
 * cleared.
 */
export function planMapCollapse(
  input: { readonly id: string; readonly collapsed?: boolean | undefined },
  board: Board,
): BoardOperation[] {
  const node = mapNode(board, input.id);
  if (mapRootOf(board, node.id) === undefined) {
    throw new CommandError("invalid", `${node.id} is in no mind map`);
  }
  const collapsed = input.collapsed ?? true;
  if (collapsed && !hasBranch(board, node)) {
    throw new CommandError("invalid", `${node.id} has no branch below it to collapse`);
  }
  if ((node.folded === true) === collapsed) return [];
  return [{ action: "fold", id: node.id, folded: collapsed }];
}
