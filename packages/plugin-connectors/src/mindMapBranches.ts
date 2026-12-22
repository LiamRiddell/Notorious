/**
 * @module
 * How a mind map's branches look (#1903, ADR-0484): each branch a curved line of width 2 in its
 * color, from a palette of eight, and plain text children. A map is the board's own shapes joined
 * by lines; its root is the shape marked `mapRoot`, and a node is any block whose lines in lead
 * back to one. A map laid out `two_sided_colorful` gives each first level branch the next color of
 * the palette, gray left out, and every deeper line takes its branch's; any other layout draws
 * every branch in the root's own color. The lines of a layout named `*_elbows` are elbowed, every
 * other layout's curved. Reading a node's root and a map's nodes walks lines one at a time, stops
 * at a block seen before and after `MAP_WALK` steps, so a loop or a long chain of lines costs a
 * bounded walk.
 *
 * ```mermaid
 * flowchart LR
 *   NODE["A node"] -->|"lines in, up to a mapRoot"| ROOT["The root"]
 *   ROOT --> LAYOUT["mapLayout: lines curved or elbowed, one color or one a branch"]
 *   LAYOUT --> LOOK["branchLook: color, line shape"]
 * ```
 */
import {
  mapChildren,
  mapParent,
  type PlanBlock as Block,
  type PlanBoard as Board,
} from "@notorious/commands";
import { isBoardColor } from "@notorious/model/blocks";
import type { ConnectorStyle, MAP_LAYOUTS } from "@notorious/protocol";

/**
 * One of the layouts a map's root may name.
 */
export type MapLayout = (typeof MAP_LAYOUTS)[number];

/**
 * The colors a map's first level branches take in turn: the palette's eight hues, gray left out,
 * violet first as the reference whiteboard's first branch is purple.
 */
export const MAP_BRANCH_COLORS: readonly string[] = Object.freeze([
  "violet",
  "red",
  "orange",
  "yellow",
  "green",
  "cyan",
  "blue",
  "pink",
]);

/**
 * The most steps a walk over a map's lines takes.
 */
export const MAP_WALK = 1_000;

/**
 * The width of a branch's line, in board units.
 */
export const BRANCH_WIDTH = 2;

/**
 * The root of the map that holds node `id`: the first block with `mapRoot` on the way up through
 * the lines in, or undefined for a block no root is above within `limit` steps (`MAP_WALK` when
 * left out).
 */
export function mapRootOf(board: Board, id: string, limit = MAP_WALK): Block | undefined {
  const seen = new Set<string>();
  let at: string | null = id;
  while (at !== null && !seen.has(at) && seen.size < limit) {
    seen.add(at);
    const block = board.block(at);
    if (block === undefined) return undefined;
    if (block.style.mapRoot === true) return block;
    at = mapParent(board.connectorsTouching(at), at);
  }
  return undefined;
}

/**
 * The ids of the nodes of the map below `rootId`, the root first, each once, in the order the lines
 * lead to them, at most `limit` (`MAP_WALK` when left out).
 */
export function mapNodesOf(board: Board, rootId: string, limit = MAP_WALK): string[] {
  const order = [rootId];
  const seen = new Set(order);
  for (let at = 0; at < order.length && order.length < limit; at++) {
    const id = order[at];
    if (id === undefined) break;
    // At most `limit` lines of a node are read, so a node with thousands of children costs no more.
    for (const child of mapChildren(board.connectorsTouching(id, limit), id)) {
      if (seen.has(child) || board.block(child) === undefined) continue;
      seen.add(child);
      order.push(child);
    }
  }
  return order;
}

/**
 * The nodes of the map below `rootId`, as `mapNodesOf` lists them, and the lines among them, read in
 * the one walk: each node's lines are read once, so a map costs one read of each line from its
 * parent and one from its child, never a third by asking the board for the lines among the nodes.
 * At most `limit` nodes are walked.
 */
export function walkMap(
  board: Board,
  rootId: string,
  limit = MAP_WALK,
): { readonly ids: string[]; readonly lines: ReturnType<Board["connectorsAmong"]> } {
  const order = [rootId];
  const seen = new Set(order);
  const leaving: ReturnType<Board["connectorsAmong"]> = [];
  for (let at = 0; at < order.length && order.length < limit; at++) {
    const id = order[at];
    if (id === undefined) break;
    const touching = board.connectorsTouching(id, limit);
    for (const line of touching) {
      if (line.from === id && typeof line.to === "string") leaving.push(line);
    }
    for (const child of mapChildren(touching, id)) {
      if (seen.has(child) || board.block(child) === undefined) continue;
      seen.add(child);
      order.push(child);
    }
  }
  // The lines among the nodes: a line that leaves a node for another of them, as the board's own
  // `connectorsAmong` names them; a line from a node out of the walk's limit is left out.
  const lines = leaving.filter((line) => typeof line.to === "string" && seen.has(line.to));
  return { ids: order, lines };
}

/**
 * The color a root draws its branches in when its layout names no color for each: its own border
 * when that is a palette color, else the first branch color.
 */
export function rootColor(root: Block): string {
  const border = root.style.border;
  return isBoardColor(border) ? border : (MAP_BRANCH_COLORS[0] ?? "violet");
}

/**
 * The line shape a layout draws its branches with: elbowed for `right_elbows` and `down_elbows`,
 * curved for the rest, and for a root that names none.
 */
export function branchShape(layout: unknown): "curved" | "elbowed" {
  return layout === "right_elbows" || layout === "down_elbows" ? "elbowed" : "curved";
}

/**
 * The color of the line coming into node `id`, when it is a palette color, else undefined.
 */
function colorInto(board: Board, id: string): string | undefined {
  const into = board.connectorsTouching(id).find((line) => line.to === id);
  const color = into?.style?.color;
  return isBoardColor(color) ? color : undefined;
}

/**
 * How the branch to a new child of `parent` looks: the line's style, or undefined when `parent` is
 * in no map, so the line stays the plain elbowed one it always was. In a colorful map a child of
 * the root starts a branch in the next palette color after the branches it has, and a deeper
 * child takes the color of the line into its parent; in any other map every branch is the
 * root's color.
 */
export function branchLine(board: Board, parent: Block): ConnectorStyle | undefined {
  const root = mapRootOf(board, parent.id);
  if (root === undefined) return undefined;
  const colorful = root.style.mapLayout === "two_sided_colorful";
  let color = rootColor(root);
  if (colorful && parent.id === root.id) {
    const branches = mapChildren(board.connectorsTouching(root.id), root.id).length;
    color = MAP_BRANCH_COLORS[branches % MAP_BRANCH_COLORS.length] ?? color;
  } else if (colorful) {
    color = colorInto(board, parent.id) ?? color;
  }
  return {
    shape: branchShape(root.style.mapLayout),
    color,
    width: BRANCH_WIDTH,
    endCap: "none",
  };
}
