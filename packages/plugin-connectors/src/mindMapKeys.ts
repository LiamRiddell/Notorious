/**
 * @module
 * Typing a mind map at speed (#1832, mind-map.md sections 4 and 12): `board.mindmap.promote`, what
 * Shift+Tab in a node runs, moves a node and its branch up a level to sit right after its old
 * parent; `board.mindmap.reorder`, what Ctrl and an arrow run on a selected node, moves it one place
 * earlier or later among its siblings. Each is one change and so one undo step, and each lays the
 * whole map out in that change, so nodes never overlap while a map is typed; the layout engines
 * order siblings by where they stand, so a move among them is made by saying where the node
 * stands, then letting the engine place everyone.
 *
 * ```mermaid
 * flowchart LR
 *   KEY["Shift+Tab, or Ctrl and an arrow"] --> PLAN["promote or reorder"]
 *   PLAN -->|"line into the node"| LINE["Joins the grandparent, or stays"]
 *   PLAN -->|"where the node stands"| HINT["Just after its old parent, or past its neighbor"]
 *   HINT --> LAY["The engine places the map, lines leave by facing sides"]
 * ```
 */
import {
  CommandError,
  mapChildren,
  mapParent,
  type PlanBlock as Block,
  type PlanBoard as Board,
} from "@notorious/commands";
import type { BoardOperation } from "@notorious/protocol";
import { mapRootOf } from "./mindMapBranches.ts";
import { layOutAfter, lineInto, orderAxis, planMapReparent } from "./mindMapMoves.ts";
import { mapNode } from "./mindMapPlans.ts";

/**
 * Which way `board.mindmap.reorder` moves a node among its siblings.
 */
export type ReorderDirection = "earlier" | "later";

/**
 * Where a node's middle is along `axis`: the number siblings are ordered by.
 */
function middleOn(block: Block, axis: "x" | "y"): number {
  return axis === "x" ? block.x + block.w / 2 : block.y + block.h / 2;
}

/**
 * Where `node` stands when its middle along `axis` is at `middle`, the other way unchanged.
 */
function standingAt(
  node: Block,
  axis: "x" | "y",
  middle: number,
): { readonly x: number; readonly y: number } {
  return axis === "x"
    ? { x: middle - node.w / 2, y: node.y }
    : { x: node.x, y: middle - node.h / 2 };
}

/**
 * The edits that move node `input.id`, with everything below it, up a level (#1832): it leaves its
 * parent for its grandparent, standing right after that parent among the grandparent's children,
 * every line of the branch takes the color of the branch it joins, and the whole map is laid out in
 * the same change. Refused `invalid` for a root, for a first level node (its parent is the root,
 * which has no level above) and for a block in no map, `bad_block` for a frame and `missing` for a
 * block that is not there.
 */
export function planMapPromote(input: { readonly id: string }, board: Board): BoardOperation[] {
  const node = mapNode(board, input.id);
  const into = lineInto(board, node.id);
  const parentId = mapParent(board.connectorsTouching(node.id), node.id);
  if (into === undefined || parentId === null) {
    throw new CommandError(
      "invalid",
      `${node.id} has no parent in a mind map, so it has no level up`,
    );
  }
  const parent = mapNode(board, parentId);
  const grandId = mapParent(board.connectorsTouching(parent.id), parent.id);
  if (grandId === null) {
    throw new CommandError(
      "invalid",
      `${node.id} is on the first level, under the root, so it cannot go up a level`,
    );
  }
  const root = mapRootOf(board, node.id);
  if (root === undefined) throw new CommandError("invalid", `${node.id} is in no mind map`);
  // The branch's color follows it; the line's own ends are set by the layout, which knows its side.
  const colors = planMapReparent({ id: node.id, parent: grandId }, board).filter((edit) =>
    edit.action !== "reconnect"
  );
  const axis = orderAxis(root);
  const hints = new Map([[node.id, standingAt(node, axis, middleOn(parent, axis) + 1)]]);
  return [
    ...colors,
    ...layOutAfter(board, root.id, {
      reparent: { id: node.id, line: into.id, parent: grandId },
      hints,
    }),
  ];
}

/**
 * The edits that move node `input.id` one place `direction` among its siblings (#1832): `earlier`
 * puts it before the sibling just ahead of it, `later` after the one just behind, siblings being
 * ordered as the map's layout reads them (down the page, or across it for a map laid out down), and
 * the whole map is laid out in the same change. A node already first or last, and a root, which has
 * no siblings, change nothing. Refused `invalid` for a block in no map, `bad_block` for a frame and
 * `missing` for a block that is not there.
 */
export function planMapReorder(
  input: { readonly id: string; readonly direction: ReorderDirection },
  board: Board,
): BoardOperation[] {
  const node = mapNode(board, input.id);
  const root = mapRootOf(board, node.id);
  if (root === undefined) throw new CommandError("invalid", `${node.id} is in no mind map`);
  const parentId = mapParent(board.connectorsTouching(node.id), node.id);
  if (parentId === null) return [];
  const axis = orderAxis(root);
  const siblings = mapChildren(board.connectorsTouching(parentId), parentId)
    .flatMap((id) => board.block(id) ?? [])
    .sort((one, other) =>
      middleOn(one, axis) - middleOn(other, axis) || (one.id < other.id ? -1 : 1)
    );
  const at = siblings.findIndex((sibling) => sibling.id === node.id);
  const next = siblings[input.direction === "earlier" ? at - 1 : at + 1];
  if (at < 0 || next === undefined) return [];
  const past = middleOn(next, axis) + (input.direction === "earlier" ? -1 : 1);
  const hints = new Map([[node.id, standingAt(node, axis, past)]]);
  return layOutAfter(board, root.id, { hints });
}
