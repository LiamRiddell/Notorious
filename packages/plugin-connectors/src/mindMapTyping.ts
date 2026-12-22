/**
 * @module
 * Tab and Enter in a mind map node, laid out as they are typed (#1832, mind-map.md sections 4 and
 * 12): `board.mindmap.child` and `board.mindmap.sibling` add the node and its branch line as
 * `mindMapPlans.ts` places them, then, when the node belongs to a map with a marked root, lay the
 * whole map out in the same change with the new node among its siblings, so no two nodes overlap
 * after any key and the keystroke is one undo step that holds the node, its line and the places of
 * the rest. The engines order siblings by where they stand: a child stands past its last sibling
 * and a sibling right after the node it was typed in, so Enter in the middle of a list opens the
 * place there. A child asked for on a named side (a plus circle) and a node in no marked map keep
 * the place `mindMapPlans.ts` gave them, since the engine, not the key, shares a two sided map's
 * children between its sides.
 *
 * ```mermaid
 * flowchart LR
 *   KEY["Tab or Enter"] --> PLACE["placeMapChild or placeMapSibling: add and line"]
 *   PLACE --> ROOT{"in a map with a marked root, no side named?"}
 *   ROOT -->|"no"| DONE["as placed"]
 *   ROOT -->|"yes"| LAY["layOutWithNode: every node placed, the root kept"]
 *   LAY --> WRITE["the add and its line take the new node's place and sides"]
 * ```
 */
import {
  MOST_TYPED_DEPTH,
  MOST_TYPED_NODES,
  type PlanBlock as Block,
  type PlanBoard as Board,
} from "@notorious/commands";
import type { BoardOperation, ConnectorSide } from "@notorious/protocol";
import { mapRootOf } from "./mindMapBranches.ts";
import { layOutWithNode, orderAxis } from "./mindMapMoves.ts";
import { placeMapChild, placeMapSibling } from "./mindMapPlans.ts";

/**
 * A box on the board.
 */
interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * Whether `inner` lies whole inside `outer`.
 */
function inside(inner: Box, outer: Box): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w &&
    inner.y + inner.h <= outer.y + outer.h;
}

/**
 * Where a box stands when its middle along `axis` is `middle`, the other way unchanged.
 */
function standingAt(box: Box, axis: "x" | "y", middle: number): { x: number; y: number } {
  return axis === "x" ? { x: middle - box.w / 2, y: box.y } : { x: box.x, y: middle - box.h / 2 };
}

/**
 * The middle of `box` along `axis`.
 */
function middleOn(box: Box, axis: "x" | "y"): number {
  return axis === "x" ? box.x + box.w / 2 : box.y + box.h / 2;
}

/**
 * `placed`, the add and the line of a new node of node `like`'s map, with the map laid out around
 * it: the new node and its line take the place and sides the layout gives, every other node moves
 * where the layout says, and each other line leaves by the side facing its child. `hint` is where
 * the node stands among its siblings; its own place when left out. A node of no marked map, or a
 * placement that is not an add and a line, is returned as it was.
 */
function laidOut(
  board: Board,
  like: Block,
  placed: readonly BoardOperation[],
  hint: ((box: Box, axis: "x" | "y") => { x: number; y: number }) | undefined,
  side?: number,
): BoardOperation[] {
  const root = mapRootOf(board, like.id, MOST_TYPED_DEPTH);
  const add = placed.find((operation) => operation.action === "add");
  const line = placed.find((operation) => operation.action === "connect");
  if (root === undefined || add?.action !== "add" || line?.action !== "connect") return [...placed];
  if (typeof line.from !== "string") return [...placed];
  const box: Box = { x: add.block.x, y: add.block.y, w: add.block.w, h: add.block.h };
  const grown = layOutWithNode(
    board,
    root.id,
    { id: add.block.id, parent: line.from, box },
    hint?.(box, orderAxis(root)),
    side,
    MOST_TYPED_NODES,
  );
  if (grown === null) return [...placed];
  // The node keeps its frame only while the laid out place is still inside it.
  const frame = add.block.parent === undefined ? undefined : board.block(add.block.parent);
  const keeps = frame === undefined || inside(grown.box, frame);
  const { parent: held, ...unframed } = add.block;
  const block = {
    ...(keeps && held !== undefined ? { ...unframed, parent: held } : unframed),
    x: grown.box.x,
    y: grown.box.y,
  };
  const facing: Record<ConnectorSide, ConnectorSide> = {
    top: "bottom",
    right: "left",
    bottom: "top",
    left: "right",
  };
  return [
    { ...add, block },
    { ...line, fromAnchor: grown.side, toAnchor: facing[grown.side] },
    ...grown.edits,
  ];
}

/**
 * The edits that add a child to node `input.id`, on `input.side` when named, and lay the map out
 * around it (#1832); a side named keeps the child where `placeMapChild` puts it.
 */
export function planMapChild(
  input: {
    readonly id: string;
    readonly side?: ConnectorSide | undefined;
    readonly layOut?: boolean | undefined;
  },
  board: Board,
): BoardOperation[] {
  const placed = placeMapChild(input, board);
  const node = board.block(input.id);
  if (input.side !== undefined || input.layOut === false || node === undefined) return placed;
  // A child stands past its last sibling, which is where it was placed.
  return laidOut(board, node, placed, undefined);
}

/**
 * The edits that add a sibling after node `input.id`, standing right after it among its siblings,
 * and lay the map out around it (#1832).
 */
export function planMapSibling(
  input: { readonly id: string; readonly layOut?: boolean | undefined },
  board: Board,
): BoardOperation[] {
  const placed = placeMapSibling(input, board);
  const node = board.block(input.id);
  if (node === undefined || input.layOut === false) return placed;
  // A sibling of a first level node stays on its side of the root.
  const root = mapRootOf(board, node.id, MOST_TYPED_DEPTH);
  const side = root === undefined ? undefined : middleOn(node, "x") < middleOn(root, "x") ? -1 : 1;
  return laidOut(
    board,
    node,
    placed,
    (box, axis) => standingAt(box, axis, middleOn(node, axis) + 1),
    side,
  );
}
