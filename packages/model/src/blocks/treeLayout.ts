/**
 * @module
 * Laying connected blocks out as a tidy tree or a mind map (#1264, the addendum to ADR-0130), in
 * the manner of Reingold and Tilford: each block's children side by side in its next level, the
 * block centered over the first and the last of them, and every subtree pushed only as far from
 * the one before it as their closest levels need, so the tree is as narrow as its blocks allow.
 *
 * - **The forest**: each connector makes its start the parent of its end. A block with two
 *   parents is placed under the first connector's, and a connector that would close a loop is
 *   passed over (drawn as it is, laid out as if it were not there). The blocks no parent reaches
 *   first are the roots, taken in walk order, and each block's children in the order they stand
 *   across the flow.
 * - **Outlines**: from the deepest blocks up, each subtree keeps how far it reaches either way on
 *   each level, its outline, the deepest level first so a parent's level is added at the end.
 *   Placing a subtree beside the one before it reads only the levels both have, and the deeper
 *   of the two outlines is kept and the other written into it, so a chain of 10,000 or a star of
 *   10,000 costs about one step a block.
 * - **Levels**: each level is a column as wide as its widest block, `RANK_GAP` from the next, as
 *   the layered layout's ranks are; trees no connector joins are `GROUP_GAP` apart, one after
 *   another across the flow.
 * - **A mind map** lays each root's children out on both sides: each child's subtree, in order,
 *   goes to the side that holds less of the map so far, and each side is a tree running away from
 *   the root, which sits in the middle.
 *
 * ```mermaid
 * flowchart LR
 *   N["blocks and connectors"] --> F["forest: first parent, no loops"]
 *   F --> O["outlines from the deepest up"]
 *   O --> A["across: each child from its parent"]
 *   A --> L["along: one column a level"]
 *   L --> T["turn and move to the old box"]
 * ```
 */
import {
  GROUP_GAP,
  ITEM_GAP,
  type LayoutDirection,
  type LayoutNode,
  type LayoutPlace,
  least,
  most,
  RANK_GAP,
  runsAcross,
  turnPlaces,
  walkOrder,
} from "./flowLayout.ts";

/**
 * What a tree layout is told besides the blocks: the two gaps it keeps, in board units, between the
 * columns of its levels and between the blocks of a level (a mind map keeps its own,
 * `map-level-gap` and `map-sibling-gap`, #1832), and, for a mind map, the side of its root some of
 * the root's children must stay on, by id, 1 for right and -1 for left. The others are shared
 * between the sides by how wide their subtrees are.
 */
export interface TreeOptions {
  readonly level: number;
  readonly item: number;
  readonly sides?: ReadonlyMap<string, number>;
}

/**
 * The options trees are laid out with when none are given: the layered layout's gaps, no side kept.
 */
export const TREE_OPTIONS: TreeOptions = Object.freeze({ level: RANK_GAP, item: ITEM_GAP });

/**
 * Connectors as the layouts take them: from one block's id to another's.
 */
type LayoutEdges = Iterable<{ readonly from: string; readonly to: string }>;

/**
 * The blocks as a forest of indices: each block's size along and across the layout, its
 * children in order, and the roots in order.
 */
interface Forest {
  readonly along: readonly number[];
  readonly across: readonly number[];
  readonly children: readonly number[][];
  readonly roots: readonly number[];
}

/**
 * How far a subtree reaches across the flow on each of its levels, from its own block's middle:
 * `low` and `high` hold one value a level, the deepest first, and `shift` is added to every
 * value, so moving a whole subtree costs one addition.
 */
interface Outline {
  readonly low: number[];
  readonly high: number[];
  shift: number;
}

/**
 * The top of the set `at` belongs to, among sets joined by `tops` (each index its own set at
 * first); every step halves the path, so the next lookup is shorter.
 */
function topOf(tops: Int32Array, at: number): number {
  let here = at;
  for (let up = tops[here] ?? here; up !== here; up = tops[here] ?? here) {
    const next = tops[up] ?? up;
    tops[here] = next;
    here = next;
  }
  return here;
}

/**
 * Each block's parent by index, or -1 for a root: the start of the first edge to it whose start
 * is not already under it. An edge naming a block `index` does not hold, or joining a block to
 * itself, is passed over, and so is an edge to a block that has its parent already.
 */
function parentsOf(index: ReadonlyMap<string, number>, count: number, edges: LayoutEdges) {
  const parent = new Int32Array(count).fill(-1);
  // Every set of blocks joined so far is one tree, so an edge within a set would close a loop.
  const tops = Int32Array.from({ length: count }, (_, at) => at);
  for (const { from, to } of edges) {
    const start = index.get(from);
    const end = index.get(to);
    if (start === undefined || end === undefined || parent[end] !== -1) continue;
    const top = topOf(tops, start);
    const endTop = topOf(tops, end);
    if (top === endTop) continue;
    parent[end] = start;
    tops[endTop] = top;
  }
  return parent;
}

/**
 * The nodes and edges as a forest laid out `direction`: roots in walk order, children in the
 * order they stand across the flow.
 */
function forestOf(
  nodes: readonly LayoutNode[],
  edges: LayoutEdges,
  direction: LayoutDirection,
): Forest {
  const index = new Map<string, number>();
  for (const [at, node] of nodes.entries()) if (!index.has(node.id)) index.set(node.id, at);
  const across = runsAcross(direction);
  const parent = parentsOf(index, nodes.length, edges);
  const children = nodes.map((): number[] => []);
  const loose: number[] = [];
  for (let at = 0; at < nodes.length; at++) {
    const up = parent[at] ?? -1;
    if (up === -1) loose.push(at);
    else children[up]?.push(at);
  }
  const middle = nodes.map((node) => across ? node.y + node.h / 2 : node.x + node.w / 2);
  for (const list of children) {
    if (list.length > 1) {
      list.sort((one, other) => (middle[one] ?? 0) - (middle[other] ?? 0) || one - other);
    }
  }
  // Only the roots need the walk order, which sorts along the flow, then across it.
  const rootNodes = loose.flatMap((at) => nodes[at] ?? []);
  return {
    along: nodes.map((node) => across ? node.w : node.h),
    across: nodes.map((node) => across ? node.h : node.w),
    children,
    roots: walkOrder(rootNodes, direction).map((at) => loose[at] ?? 0),
  };
}

/**
 * The blocks from the roots down, a level at a time, each with the index of its tree.
 */
function downward(forest: Forest): { order: number[]; tree: Int32Array } {
  const tree = new Int32Array(forest.along.length);
  const order: number[] = [];
  for (const [at, root] of forest.roots.entries()) {
    tree[root] = at;
    order.push(root);
  }
  for (let head = 0; head < order.length; head++) {
    const at = order[head] ?? 0;
    for (const child of forest.children[at] ?? []) {
      tree[child] = tree[at] ?? 0;
      order.push(child);
    }
  }
  return { order, tree };
}

/**
 * How far `right` must move across so that on every level both outlines have it starts at least
 * `gap` past where `left` ends.
 */
function gapBetween(left: Outline, right: Outline, gap: number): number {
  const levels = Math.min(left.low.length, right.low.length);
  let need = Number.NEGATIVE_INFINITY;
  for (let k = 1; k <= levels; k++) {
    const end = (left.high[left.high.length - k] ?? 0) + left.shift;
    const start = (right.low[right.low.length - k] ?? 0) + right.shift;
    need = Math.max(need, end - start + gap);
  }
  return need;
}

/**
 * The outline of `left` and `right` side by side, `right` already moved: on the levels both have,
 * the left edge is `left`'s and the right edge `right`'s, and below them the deeper one's alone.
 * The deeper outline is kept and the other's levels written into it.
 */
function joined(left: Outline, right: Outline): Outline {
  const levels = Math.min(left.low.length, right.low.length);
  const keepLeft = left.low.length >= right.low.length;
  const kept = keepLeft ? left : right;
  const other = keepLeft ? right : left;
  const edge = keepLeft ? kept.high : kept.low;
  const from = keepLeft ? other.high : other.low;
  for (let k = 1; k <= levels; k++) {
    edge[edge.length - k] = (from[from.length - k] ?? 0) + other.shift - kept.shift;
  }
  return kept;
}

/**
 * Places the subtrees of `row` side by side, each `gap` clear of the ones before it, and
 * writes each one's middle across into `offset`, from the middle of the first and the last.
 * Answers their joined outline, measured from that middle, or undefined for no row.
 */
function sideBySide(
  row: readonly number[],
  outlines: (Outline | undefined)[],
  offset: Float64Array,
  gap: number,
): Outline | undefined {
  let merged: Outline | undefined;
  const starts: number[] = [];
  for (const child of row) {
    const outline = outlines[child] ?? { low: [0], high: [0], shift: 0 };
    outlines[child] = undefined;
    const move = merged === undefined ? 0 : gapBetween(merged, outline, gap);
    outline.shift += move;
    starts.push(move);
    merged = merged === undefined ? outline : joined(merged, outline);
  }
  if (merged === undefined) return undefined;
  const middle = ((starts[0] ?? 0) + (starts[starts.length - 1] ?? 0)) / 2;
  for (const [at, child] of row.entries()) offset[child] = (starts[at] ?? 0) - middle;
  merged.shift -= middle;
  return merged;
}

/**
 * The outline of a block over its children's `below`, or alone when it has none.
 */
function withBlock(size: number, below: Outline | undefined): Outline {
  if (below === undefined) return { low: [-size / 2], high: [size / 2], shift: 0 };
  below.low.push(-size / 2 - below.shift);
  below.high.push(size / 2 - below.shift);
  return below;
}

/**
 * How wide an outline is across the flow, on every level.
 */
function breadth(outline: Outline | undefined): number {
  if (outline === undefined) return 0;
  return most(outline.high) - least(outline.low);
}

/**
 * A mind map root's children on its two sides: each, in order, to the side holding less so far
 * (the first to the right, `1`), written into `side`. Answers the two rows.
 */
function splitSides(
  row: readonly number[],
  outlines: readonly (Outline | undefined)[],
  side: Int8Array,
  gap: number,
  kept: Int8Array,
): { right: number[]; left: number[] } {
  const right: number[] = [];
  const left: number[] = [];
  let rightBreadth = 0;
  let leftBreadth = 0;
  for (const child of row) {
    const wide = breadth(outlines[child]) + gap;
    // A child kept on a side stays there; the others go to the side holding less.
    const toRight = kept[child] === 0 ? rightBreadth <= leftBreadth : (kept[child] ?? 1) > 0;
    side[child] = toRight ? 1 : -1;
    (toRight ? right : left).push(child);
    if (toRight) rightBreadth += wide;
    else leftBreadth += wide;
  }
  return { right, left };
}

/**
 * Each block's middle across the flow, from its tree's root, with `side` the side of its root
 * each block is on in a mind map (1 everywhere in a tree). From the deepest up, each block's
 * children are placed side by side under it; a mind map's roots place theirs on two sides.
 */
function placeAcross(
  forest: Forest,
  order: readonly number[],
  mindMap: boolean,
  gap: number,
  kept: Int8Array,
) {
  const count = forest.along.length;
  const offset = new Float64Array(count);
  const side = new Int8Array(count).fill(1);
  const outlines = Array.from({ length: count }, (): Outline | undefined => undefined);
  const roots = new Set(forest.roots);
  for (let at = order.length - 1; at >= 0; at--) {
    const block = order[at] ?? 0;
    const row = forest.children[block] ?? [];
    if (mindMap && roots.has(block)) {
      const { right, left } = splitSides(row, outlines, side, gap, kept);
      sideBySide(right, outlines, offset, gap);
      sideBySide(left, outlines, offset, gap);
      continue;
    }
    outlines[block] = withBlock(forest.across[block] ?? 0, sideBySide(row, outlines, offset, gap));
  }
  // From the roots down, each block's middle is its parent's and its own offset.
  const middle = new Float64Array(count);
  for (const block of order) {
    for (const child of forest.children[block] ?? []) {
      middle[child] = (middle[block] ?? 0) + (offset[child] ?? 0);
      if (!roots.has(block)) side[child] = side[block] ?? 1;
    }
  }
  return { middle, side };
}

/**
 * Each block's level below its root.
 */
function levelsOf(forest: Forest, order: readonly number[]): Int32Array {
  const level = new Int32Array(forest.along.length);
  for (const block of order) {
    for (const child of forest.children[block] ?? []) level[child] = (level[block] ?? 0) + 1;
  }
  return level;
}

/**
 * Where each column starts along the flow, for columns `widths` wide, `gap` apart.
 */
function columnStarts(widths: readonly number[], gap: number): number[] {
  const starts: number[] = [];
  let start = 0;
  for (const width of widths) {
    starts.push(start);
    start += width + gap;
  }
  return starts;
}

/**
 * Each block's start along the flow: its level's column, as wide as the level's widest block on
 * that side of that tree and `RANK_GAP` from the next, the block centered in it. A block on a
 * mind map's left side is mirrored about its root's column. Answers the starts and each tree's
 * length along the flow.
 */
function placeAlong(
  forest: Forest,
  laid: { order: readonly number[]; tree: Int32Array; side: Int8Array },
  gap: number,
): { along: Float64Array; extent: Float64Array } {
  const count = forest.along.length;
  const level = levelsOf(forest, laid.order);
  const rootOf = (block: number) => forest.roots[laid.tree[block] ?? 0] ?? block;
  // Each side of each tree has its own columns, by number (the tree's twice, and one more for a
  // mind map's left); the root's level is the first of both sides.
  const sideOf = (block: number) =>
    2 * (laid.tree[block] ?? 0) + ((laid.side[block] ?? 1) < 0 ? 1 : 0);
  const widths: number[][] = [];
  for (const block of laid.order) {
    const side = sideOf(block);
    const list = widths[side] ?? [forest.along[rootOf(block)] ?? 0];
    const at = level[block] ?? 0;
    list[at] = Math.max(list[at] ?? 0, forest.along[block] ?? 0);
    widths[side] = list;
  }
  const starts = widths.map((list) => columnStarts(list, gap));
  const along = new Float64Array(count);
  const extent = new Float64Array(count);
  for (const block of laid.order) {
    const list = widths[sideOf(block)] ?? [];
    const columns = starts[sideOf(block)] ?? [];
    const at = level[block] ?? 0;
    const size = forest.along[block] ?? 0;
    const start = (columns[at] ?? 0) + ((list[at] ?? 0) - size) / 2;
    const rootSize = forest.along[rootOf(block)] ?? 0;
    along[block] = (laid.side[block] ?? 1) > 0 ? start : rootSize - start - size;
    extent[block] = (columns.at(-1) ?? 0) + (list.at(-1) ?? 0);
  }
  return { along, extent };
}

/**
 * Each block's start across the flow: its middle less half its size, each tree moved so it
 * starts `GROUP_GAP` past where the one before it ends.
 */
function stackTrees(
  forest: Forest,
  laid: { order: readonly number[]; tree: Int32Array; middle: Float64Array },
): Float64Array {
  const low = new Float64Array(forest.roots.length).fill(Number.POSITIVE_INFINITY);
  const high = new Float64Array(forest.roots.length).fill(Number.NEGATIVE_INFINITY);
  for (const block of laid.order) {
    const tree = laid.tree[block] ?? 0;
    const start = (laid.middle[block] ?? 0) - (forest.across[block] ?? 0) / 2;
    low[tree] = Math.min(low[tree] ?? 0, start);
    high[tree] = Math.max(high[tree] ?? 0, start + (forest.across[block] ?? 0));
  }
  const offsets = new Float64Array(forest.roots.length);
  let offset = 0;
  for (let tree = 0; tree < forest.roots.length; tree++) {
    offsets[tree] = offset - (low[tree] ?? 0);
    offset += (high[tree] ?? 0) - (low[tree] ?? 0) + GROUP_GAP;
  }
  const across = new Float64Array(forest.along.length);
  for (const block of laid.order) {
    const start = (laid.middle[block] ?? 0) - (forest.across[block] ?? 0) / 2;
    across[block] = start + (offsets[laid.tree[block] ?? 0] ?? 0);
  }
  return across;
}

/**
 * The places of a forest laid out as trees or mind maps running `direction`.
 */
function layOutForest(
  nodes: readonly LayoutNode[],
  edges: LayoutEdges,
  direction: LayoutDirection,
  mindMap: boolean,
  gaps: TreeOptions,
): LayoutPlace[] {
  if (nodes.length === 0) return [];
  const forest = forestOf(nodes, edges, direction);
  // The sides some children are kept on, by block index: 0 for none.
  const kept = new Int8Array(nodes.length);
  for (const [at, node] of nodes.entries()) {
    const wanted = gaps.sides?.get(node.id);
    kept[at] = wanted === undefined ? 0 : wanted < 0 ? -1 : 1;
  }
  const { order, tree } = downward(forest);
  const { middle, side } = placeAcross(forest, order, mindMap, gaps.item, kept);
  const { along, extent } = placeAlong(forest, { order, tree, side }, gaps.level);
  const across = stackTrees(forest, { order, tree, middle });
  return turnPlaces(nodes, direction, { along, across, length: forest.along, extent });
}

/**
 * Where each block goes when the blocks `nodes`, joined by `edges` (from a parent's id to its
 * child's), are laid out as a tidy tree running `direction`: each root's children a level past
 * it, every block centered over its children, trees no connector joins one after another across
 * the flow, in the order of `nodes`, the box around them starting where the box around them
 * started. A block with two parents goes under the first edge's; an edge that would close a
 * loop, names a block not among the nodes or joins a block to itself is passed over.
 */
export function layOutTree(
  nodes: readonly LayoutNode[],
  edges: LayoutEdges,
  direction: LayoutDirection,
  gaps: TreeOptions = TREE_OPTIONS,
): LayoutPlace[] {
  return layOutForest(nodes, edges, direction, false, gaps);
}

/**
 * Where each block goes when the blocks are laid out as mind maps: as `layOutTree` reads them,
 * each root in the middle of its map and its children shared between its right and its left by
 * how wide their subtrees are, each side a tree running away from the root. Maps no connector
 * joins go one under another. A mind map runs no way, so it takes no direction. `gaps` are the
 * distances between levels and between blocks of a level, the layered layout's when left out.
 */
export function layOutMindMap(
  nodes: readonly LayoutNode[],
  edges: LayoutEdges,
  gaps: TreeOptions = TREE_OPTIONS,
): LayoutPlace[] {
  return layOutForest(nodes, edges, "right", true, gaps);
}
