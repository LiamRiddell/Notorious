/**
 * @module
 * Moving, laying out and coloring a mind map (#1903, ADR-0484): `board.mindmap.reparent` moves a
 * branch under another node, `board.mindmap.layout` lays the map out as its root's layout says (or
 * switches the layout) and `board.mindmap.color` sets a branch's color. Each is one change and so
 * one undo step. A map is the board's own shapes and lines (`mindMapBranches.ts`); a branch is a
 * node with everything below it. A branch is never moved under itself or one of its own nodes,
 * which would cut it off the map, and a block that is in no map is refused by name.
 *
 * ```mermaid
 * flowchart LR
 *   DROP["A node dropped on another"] -->|"board.mindmap.reparent"| LINE["Its line in leaves the old parent for the new"]
 *   LINE --> BRANCH["The branch's lines take the new branch's color"]
 *   BRANCH -->|"board.mindmap.layout"| PLACES["Every node laid out, the root kept where it is"]
 * ```
 */
import {
  CommandError,
  MAP_LEVEL_GAP,
  MAP_SIBLING_GAP,
  mapChildren,
  type PlanBlock as Block,
  type PlanBoard as Board,
} from "@notorious/commands";
import {
  isBoardColor,
  layOutBy,
  type LayoutDirection,
  MAX_COORDINATE,
} from "@notorious/model/blocks";
import type { BoardOperation, ConnectorAnchor, ConnectorSide } from "@notorious/protocol";
import {
  branchLine,
  branchShape,
  MAP_BRANCH_COLORS,
  type MapLayout,
  mapNodesOf,
  mapRootOf,
  rootColor,
  walkMap,
} from "./mindMapBranches.ts";
import { branchSide, mapNode } from "./mindMapPlans.ts";

/**
 * The side facing `side`: a child on a node's right joins at its own left.
 */
const FACING: Readonly<Record<ConnectorSide, ConnectorSide>> = Object.freeze({
  top: "bottom",
  right: "left",
  bottom: "top",
  left: "right",
});

/**
 * A layout's engine and the way it runs: the two sided layouts lay branches out to both sides, the
 * others grow a tree to the right or down.
 */
const LAYOUT_RUNS: Readonly<
  Record<MapLayout, { readonly engine: "tree" | "mindMap"; readonly direction?: LayoutDirection }>
> = Object.freeze({
  right_tree: { engine: "tree", direction: "right" },
  right_elbows: { engine: "tree", direction: "right" },
  down_tree: { engine: "tree", direction: "down" },
  down_elbows: { engine: "tree", direction: "down" },
  two_sided: { engine: "mindMap" },
  two_sided_colorful: { engine: "mindMap" },
});

/**
 * The gaps a mind map is laid out with: `map-level-gap` between levels and `map-sibling-gap`
 * between the nodes of a level (#1832).
 */
const MAP_GAPS = Object.freeze({ level: MAP_LEVEL_GAP, item: MAP_SIBLING_GAP });

/**
 * The line into node `id`, the first whose end is the node and whose start is a block.
 */
export function lineInto(
  board: Board,
  id: string,
): ReturnType<Board["connectorsTouching"]>[number] | undefined {
  return board.connectorsTouching(id).find((line) =>
    line.to === id && typeof line.from === "string" && line.from !== id
  );
}

/**
 * The ids of the lines into the nodes `ids`, each once: a branch's own lines.
 */
function linesInto(board: Board, ids: readonly string[]): string[] {
  const lines = new Set<string>();
  for (const id of ids) {
    const line = lineInto(board, id);
    if (line !== undefined) lines.add(line.id);
  }
  return [...lines];
}

/**
 * The edits that set the color, and the line shape when given, of the lines `ids`.
 */
function recolor(
  ids: readonly string[],
  color: string,
  shape?: "curved" | "elbowed",
): BoardOperation[] {
  return ids.map((id) => ({
    action: "line" as const,
    id,
    style: { color, ...(shape === undefined ? {} : { shape }) },
  }));
}

/**
 * The edits that move branch `input.id` under `input.parent`: its line in leaves its old parent for
 * the new one, joined on `side` (the new parent's own branch side when not given), and every line
 * of the branch takes the color of the branch it joins. Nothing moves on the board; the map is laid
 * out by `board.mindmap.layout`. Refused `missing` for a block not there, `bad_block` for a frame,
 * and `invalid` for a root (no line comes into it), for a node under itself or under a node of its
 * own branch, and for a node that is in no map. A node already under that parent changes nothing.
 */
export function planMapReparent(
  input: { readonly id: string; readonly parent: string; readonly side?: ConnectorSide },
  board: Board,
): BoardOperation[] {
  // Step 1: both nodes are there, and the branch has a line in to move.
  const node = mapNode(board, input.id);
  const parent = mapNode(board, input.parent);
  const into = lineInto(board, node.id);
  if (into === undefined) {
    throw new CommandError(
      "invalid",
      `${node.id} has no parent in a mind map, so it has no branch to move`,
    );
  }
  const branch = mapNodesOf(board, node.id);
  if (branch.includes(parent.id)) {
    throw new CommandError(
      "invalid",
      `${parent.id} is in the branch of ${node.id}, which cannot go under itself`,
    );
  }
  if (mapRootOf(board, parent.id) === undefined) {
    throw new CommandError("invalid", `${parent.id} is in no mind map`);
  }
  if (into.from === parent.id) return [];
  const side = input.side ?? branchSide(board, parent);
  const look = branchLine(board, parent);
  return [
    { action: "reconnect", id: into.id, end: "from", block: parent.id, anchor: side },
    { action: "reconnect", id: into.id, end: "to", block: node.id, anchor: FACING[side] },
    ...(look?.color === undefined ? [] : recolor(linesInto(board, branch), look.color)),
  ];
}

/**
 * Whether `value` is a color a line can take: a palette color's name or `#rrggbb`.
 */
function usableColor(value: string): boolean {
  return isBoardColor(value) || /^#[0-9a-fA-F]{6}$/.test(value);
}

/**
 * The edits that set the color of branch `input.id`: the lines into it and every node below it. For
 * a root they are every line of the map, and its own border takes the color too. Refused `invalid`
 * for a color that is neither a palette color nor `#rrggbb`, `missing` and `bad_block` as the other
 * mind map edits.
 */
export function planMapColor(
  input: { readonly id: string; readonly color: string },
  board: Board,
): BoardOperation[] {
  const node = mapNode(board, input.id);
  if (!usableColor(input.color)) {
    throw new CommandError("invalid", "color is a palette color's name or #rrggbb");
  }
  const lines = linesInto(board, mapNodesOf(board, node.id));
  const root = node.style.mapRoot === true;
  return [
    ...(root ? [{ action: "style" as const, id: node.id, style: { border: input.color } }] : []),
    ...recolor(lines, input.color),
  ];
}

/**
 * Each node's box, from the board.
 */
function boxes(
  board: Board,
  ids: readonly string[],
): { id: string; x: number; y: number; w: number; h: number }[] {
  return ids.flatMap((id) => {
    const block = board.block(id);
    return block === undefined ? [] : [{ id, x: block.x, y: block.y, w: block.w, h: block.h }];
  });
}

/**
 * The side of a laid out `from` box that faces a laid out `to` box: up or down when it is further
 * off that way than across, otherwise left or right.
 */
function facing(
  from: { x: number; y: number; w: number; h: number },
  to: { x: number; y: number; w: number; h: number },
): ConnectorSide {
  const across = to.x + to.w / 2 - (from.x + from.w / 2);
  const down = to.y + to.h / 2 - (from.y + from.h / 2);
  if (Math.abs(down) > Math.abs(across)) return down > 0 ? "bottom" : "top";
  return across < 0 ? "left" : "right";
}

/**
 * Whether an anchor is the side `side`.
 */
function isSide(anchor: ConnectorAnchor | undefined, side: ConnectorSide): boolean {
  return anchor === side;
}

/**
 * The edits that lay out the map holding node `input.id` (#1903): with `layout` the root takes it
 * first and every branch is drawn as it says (a color each for `two_sided_colorful`, the root's
 * for the others, curved or elbowed lines); then every node is placed by the layout's engine with
 * the root kept where it is, and each line leaves its parent by the side facing its child.
 * Refused `invalid` for a block that is in no map and for a node the layout would put past the
 * board's edge. A map already in place changes nothing.
 */
export function planMapLayout(
  input: { readonly id: string; readonly layout?: MapLayout },
  board: Board,
): BoardOperation[] {
  const start = mapNode(board, input.id);
  const root = mapRootOf(board, start.id);
  if (root === undefined) throw new CommandError("invalid", `${start.id} is in no mind map`);
  const layout: MapLayout = input.layout ?? root.style.mapLayout ?? "right_tree";
  const ids = mapNodesOf(board, root.id);
  const placed = placeNodes(board, root, ids, layout, NO_CHANGE);
  const edits: BoardOperation[] = [];
  if (input.layout !== undefined && input.layout !== root.style.mapLayout) {
    edits.push({ action: "style", id: root.id, style: { mapLayout: layout } });
  }
  if (input.layout !== undefined) edits.push(...branchLooks(board, root, layout));
  for (const [id, at] of placed.moves) edits.push({ action: "move", id, x: at.x, y: at.y });
  edits.push(...anchorEdits(placed.lines, placed.boxes, NO_CHANGE));
  return edits;
}

/**
 * A change a layout reads before the board has it (#1832): the node whose line is to come from
 * another parent, and where nodes are taken to stand when their order among siblings is read, which
 * is what the engines sort by.
 */
export interface MapChange {
  readonly reparent?: { readonly id: string; readonly line: string; readonly parent: string };
  /**
   * A node the same change adds (#1832): it is not on the board yet, so its box and its parent are
   * given, and the layout places it with the rest, ordering it among its siblings by where `hints`
   * say it stands, or by where its box is.
   */
  readonly add?: {
    readonly id: string;
    readonly parent: string;
    readonly box: {
      readonly x: number;
      readonly y: number;
      readonly w: number;
      readonly h: number;
    };
  };
  readonly hints?: ReadonlyMap<string, { readonly x: number; readonly y: number }>;
  /**
   * The side of a two sided map's root each of its children is kept on, by id: 1 right, -1 left.
   */
  readonly sides?: ReadonlyMap<string, number>;
}

/**
 * No change: the map as the board has it.
 */
const NO_CHANGE: MapChange = Object.freeze({});

/**
 * The edits that lay out the map holding `rootId` as it will stand once `change` is made: every
 * node moved to the place its layout's engine gives it, the root kept where it is, and each line,
 * the one `change` joins to a new parent included, leaving its parent by the side facing its child.
 * No style is touched.
 */
export function layOutAfter(
  board: Board,
  rootId: string,
  change: MapChange,
): BoardOperation[] {
  const root = mapNode(board, rootId);
  const layout: MapLayout = root.style.mapLayout ?? "right_tree";
  const ids = mapNodesOf(board, root.id);
  const placed = placeNodes(board, root, ids, layout, change);
  const edits: BoardOperation[] = [];
  for (const [id, at] of placed.moves) edits.push({ action: "move", id, x: at.x, y: at.y });
  edits.push(...anchorEdits(placed.lines, placed.boxes, change));
  return edits;
}

/**
 * What laying a map out with one more node gives: the edits for the nodes and lines the board has,
 * and where the new node stands and which side of its parent its line leaves by.
 */
export interface GrownMap {
  readonly edits: BoardOperation[];
  readonly box: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
  readonly side: ConnectorSide;
}

/**
 * The side of a root each of its children stands on now, by id: 1 right of the root's middle and -1
 * left of it, so a two sided map being typed keeps its branches where they are.
 */
function keptSides(board: Board, root: Block): Map<string, number> {
  const middle = root.x + root.w / 2;
  const sides = new Map<string, number>();
  for (const id of mapChildren(board.connectorsTouching(root.id), root.id)) {
    const child = board.block(id);
    if (child !== undefined) sides.set(id, child.x + child.w / 2 < middle ? -1 : 1);
  }
  return sides;
}

/**
 * The map holding `rootId` laid out as it will stand once node `added` joins it (#1832): the edits
 * for the nodes and lines already on the board, as `layOutAfter` makes them, and the place and side
 * of the new node, which the caller writes into the add and its line. `hint` says where the node
 * stands when siblings are ordered, its own box when left out. In a two sided map the root's
 * children stay on the sides they are on, and a new one is kept on `side` when that is given,
 * otherwise shared out by the layout. Null for a map of more than `limit` nodes, which a key does
 * not lay out: reading every node costs a keystroke more than its budget.
 */
export function layOutWithNode(
  board: Board,
  rootId: string,
  added: NonNullable<MapChange["add"]>,
  hint?: { readonly x: number; readonly y: number },
  side?: number,
  limit = Number.POSITIVE_INFINITY,
): GrownMap | null {
  const root = mapNode(board, rootId);
  const layout: MapLayout = root.style.mapLayout ?? "right_tree";
  const walked = walkMap(board, root.id, limit + 1);
  const ids = walked.ids;
  if (ids.length > limit) return null;
  const sides = keptSides(board, root);
  if (side !== undefined && added.parent === root.id) sides.set(added.id, side);
  const change: MapChange = {
    add: added,
    sides,
    ...(hint === undefined ? {} : { hints: new Map([[added.id, hint]]) }),
  };
  const placed = placeNodes(board, root, ids, layout, change, walked.lines);
  const edits: BoardOperation[] = [];
  for (const [id, at] of placed.moves) {
    if (id !== added.id) edits.push({ action: "move", id, x: at.x, y: at.y });
  }
  edits.push(...anchorEdits(placed.lines, placed.boxes, change));
  const box = placed.boxes.get(added.id) ?? added.box;
  const parent = placed.boxes.get(added.parent) ?? added.box;
  return { edits, box, side: facing(parent, box) };
}

/**
 * The axis a map's siblings are ordered along: across the page for a map laid out down, else down it.
 */
export function orderAxis(root: Block): "x" | "y" {
  const layout: MapLayout = root.style.mapLayout ?? "right_tree";
  return LAYOUT_RUNS[layout].direction === "down" ? "x" : "y";
}

/**
 * Where each node of a map goes: its layout's engine run over the nodes and the lines among them,
 * shifted so the root stays where it is, and only the nodes that move listed.
 */
function placeNodes(
  board: Board,
  root: Block,
  ids: readonly string[],
  layout: MapLayout,
  change: MapChange,
  known?: ReturnType<Board["connectorsAmong"]>,
): {
  readonly moves: Map<string, { x: number; y: number }>;
  readonly boxes: Map<string, { x: number; y: number; w: number; h: number }>;
  readonly lines: ReturnType<Board["connectorsAmong"]>;
} {
  // The nodes as the engine reads them: standing where a change's hints say, to order siblings.
  const added = change.add === undefined ? [] : [{ id: change.add.id, ...change.add.box }];
  const nodes = [...boxes(board, ids), ...added].map((node) => ({
    ...node,
    ...change.hints?.get(node.id),
  }));
  // The lines are read once, for the engine and for the anchors after it.
  const lines = known ?? board.connectorsAmong(new Set(ids));
  const edges = lines.flatMap((line) =>
    typeof line.from === "string" && typeof line.to === "string"
      ? [{
        from: line.id === change.reparent?.line ? change.reparent.parent : line.from,
        to: line.to,
      }]
      : []
  );
  if (change.add !== undefined) edges.push({ from: change.add.parent, to: change.add.id });
  const run = LAYOUT_RUNS[layout];
  const options = change.sides === undefined ? MAP_GAPS : { ...MAP_GAPS, sides: change.sides };
  const laid = layOutBy(run.engine, nodes, edges, run.direction, undefined, options);
  const at = new Map(laid.map((place) => [place.id, place]));
  const home = at.get(root.id);
  // The root stays where it is: the layout's own corner is shifted back by the root's drift.
  const dx = home === undefined ? 0 : root.x - home.x;
  const dy = home === undefined ? 0 : root.y - home.y;
  const moves = new Map<string, { x: number; y: number }>();
  const placed = new Map<string, { x: number; y: number; w: number; h: number }>();
  for (const node of nodes) {
    const place = at.get(node.id);
    const own = board.block(node.id) ?? node;
    const x = Math.round((place?.x ?? own.x) + dx);
    const y = Math.round((place?.y ?? own.y) + dy);
    if (
      !Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > MAX_COORDINATE ||
      Math.abs(y) > MAX_COORDINATE
    ) {
      throw new CommandError("invalid", "the layout would put a node past the edge of the board");
    }
    placed.set(node.id, { x, y, w: node.w, h: node.h });
    if (x !== own.x || y !== own.y) moves.set(node.id, { x, y });
  }
  return { moves, boxes: placed, lines };
}

/**
 * The edits that give every branch of a map its look under `layout`: its line shape, and its color,
 * the next of the palette for each first level branch in a colorful map and the root's otherwise.
 */
function branchLooks(board: Board, root: Block, layout: MapLayout): BoardOperation[] {
  const shape = branchShape(layout);
  const first = mapChildren(board.connectorsTouching(root.id), root.id);
  const edits: BoardOperation[] = [];
  first.forEach((child, index) => {
    const color = layout === "two_sided_colorful"
      ? MAP_BRANCH_COLORS[index % MAP_BRANCH_COLORS.length] ?? rootColor(root)
      : rootColor(root);
    edits.push(...recolor(linesInto(board, mapNodesOf(board, child)), color, shape));
  });
  return edits;
}

/**
 * The `reconnect` edits that make each line of the map leave its parent by the side facing the
 * child and arrive at the side facing back, measured where the layout puts the nodes.
 */
function anchorEdits(
  lines: ReturnType<Board["connectorsAmong"]>,
  placed: ReadonlyMap<string, { x: number; y: number; w: number; h: number }>,
  change: MapChange,
): BoardOperation[] {
  const edits: BoardOperation[] = [];
  for (const line of lines) {
    if (typeof line.from !== "string" || typeof line.to !== "string") continue;
    // The line a change joins to a new parent leaves it by a side not yet chosen.
    const moved = line.id === change.reparent?.line;
    const parent = moved ? change.reparent?.parent ?? line.from : line.from;
    const from = placed.get(parent);
    const to = placed.get(line.to);
    if (from === undefined || to === undefined) continue;
    const side = facing(from, to);
    if (moved || !isSide(line.fromAnchor, side)) {
      edits.push({ action: "reconnect", id: line.id, end: "from", block: parent, anchor: side });
    }
    if (moved || !isSide(line.toAnchor, FACING[side])) {
      edits.push({
        action: "reconnect",
        id: line.id,
        end: "to",
        block: line.to,
        anchor: FACING[side],
      });
    }
  }
  return edits;
}
