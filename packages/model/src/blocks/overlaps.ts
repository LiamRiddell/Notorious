/**
 * @module
 * Blocks that overlap, and moving them apart (#505, #554, ADR-0137), as React Flow's
 * intersections and node collisions examples do. Two blocks overlap when their boxes share some
 * area; boxes that only touch along an edge do not. `overlappingPairs` names the pairs, read from
 * a grid of cells so each block is compared only with blocks near it. `separateOverlaps` moves
 * blocks apart: every block that overlaps nothing stays where it is, and the blocks that overlap,
 * nearest the middle of them first, keep their place when it is free and otherwise move to the
 * nearest free place, `OVERLAP_GAP` from the block they met.
 *
 * ```mermaid
 * flowchart LR
 *   N["blocks"] --> G["grid: compare each block with its neighbors"]
 *   G --> P["pairs that overlap"]
 *   P --> K["keep every block that overlaps nothing"]
 *   K --> M["middle out: each overlapping block to the nearest free place"]
 * ```
 *
 * Everything runs in a fixed order with no randomness, so the same blocks move the same way.
 */
import { type Box, cellFor, clear, PlacedBoxes, tooNear } from "./clearPlaces.ts";
import type { LayoutNode, LayoutPlace } from "./flowLayout.ts";

/**
 * How far apart, in board units, a block moved clear of another is set: the gap Tidy up leaves.
 */
export const OVERLAP_GAP = 24;

/**
 * The most pairs `overlappingPairs` names; past it the answer says there are more.
 */
export const MAX_OVERLAP_PAIRS = 10_000;

/**
 * The most cells one block is filed under; a larger block is compared with every block instead.
 */
const MOST_CELLS = 256;

/**
 * The blocks filed by the grid cells their boxes cover, and the large ones every block meets.
 */
interface CellIndex {
  readonly cells: Map<number, Map<number, number[]>>;
  readonly large: number[];
}

/**
 * The cells a box covers on a grid of `cell` units, or null for more than `MOST_CELLS`.
 */
function spanOf(box: LayoutNode, cell: number) {
  const left = Math.floor(box.x / cell);
  const right = Math.floor((box.x + box.w) / cell);
  const top = Math.floor(box.y / cell);
  const bottom = Math.floor((box.y + box.h) / cell);
  return (right - left + 1) * (bottom - top + 1) > MOST_CELLS ? null : { left, right, top, bottom };
}

/**
 * Files each of `nodes` by its index under the cells it covers.
 */
function indexCells(nodes: readonly LayoutNode[], cell: number): CellIndex {
  const index: CellIndex = { cells: new Map(), large: [] };
  for (const [at, node] of nodes.entries()) {
    const span = spanOf(node, cell);
    if (span === null) {
      index.large.push(at);
      continue;
    }
    for (let column = span.left; column <= span.right; column++) {
      const rows = index.cells.get(column) ?? new Map<number, number[]>();
      index.cells.set(column, rows);
      for (let row = span.top; row <= span.bottom; row++) {
        const list = rows.get(row);
        if (list === undefined) rows.set(row, [at]);
        else list.push(at);
      }
    }
  }
  return index;
}

/**
 * The indexes filed in the cells block `at` covers, the large blocks first, or every index for a
 * large block; an index can come more than once, and `at` itself among them.
 */
function* candidates(nodes: readonly LayoutNode[], at: number, index: CellIndex, cell: number) {
  const node = nodes[at];
  const span = node === undefined ? null : spanOf(node, cell);
  if (span === null) {
    yield* nodes.keys();
    return;
  }
  yield* index.large;
  for (let column = span.left; column <= span.right; column++) {
    const rows = index.cells.get(column);
    if (rows === undefined) continue;
    for (let row = span.top; row <= span.bottom; row++) yield* rows.get(row) ?? [];
  }
}

/**
 * The indexes of the blocks block `at` overlaps, in order, each once.
 */
function overlapsOf(nodes: readonly LayoutNode[], at: number, index: CellIndex, cell: number) {
  const node = nodes[at];
  const found = new Set<number>();
  if (node === undefined) return [];
  for (const other of candidates(nodes, at, index, cell)) {
    const near = nodes[other];
    if (other !== at && near !== undefined && tooNear(node, near, 0)) found.add(other);
  }
  return [...found].sort((one, other) => one - other);
}

/**
 * Whether block `at` overlaps any other, stopping at the first.
 */
function overlapsAny(nodes: readonly LayoutNode[], at: number, index: CellIndex, cell: number) {
  const node = nodes[at];
  if (node === undefined) return false;
  for (const other of candidates(nodes, at, index, cell)) {
    const near = nodes[other];
    if (other !== at && near !== undefined && tooNear(node, near, 0)) return true;
  }
  return false;
}

/**
 * Which pairs `overlappingPairs` names: those with a block among `among` in them (every pair
 * unless given), leaving out those `skip` names, and at most `most` of them.
 */
export interface OverlapQuery {
  readonly among?: ReadonlySet<string>;
  readonly skip?: (one: string, other: string) => boolean;
  readonly most?: number;
}

/**
 * The pairs of `nodes` that overlap, as their ids, the earlier block first, in the order of
 * `nodes`, as `query` narrows them (a frame and a block it holds left out, say): at most
 * `MAX_OVERLAP_PAIRS` unless it says otherwise, and `more` says when there were others. Only the
 * blocks `among` names are looked from, so asking about a few blocks costs what they overlap.
 */
export function overlappingPairs(
  nodes: readonly LayoutNode[],
  query: OverlapQuery = {},
): { pairs: [string, string][]; more: boolean } {
  const { among, skip = () => false, most = MAX_OVERLAP_PAIRS } = query;
  const cell = cellFor(nodes);
  const index = indexCells(nodes, cell);
  const pairs: [string, string][] = [];
  for (const [at, node] of nodes.entries()) {
    if (among !== undefined && !among.has(node.id)) continue;
    for (const other of overlapsOf(nodes, at, index, cell)) {
      const otherId = nodes[other]?.id ?? "";
      // A pair of two blocks looked from is named once, from the earlier.
      if (other < at && (among === undefined || among.has(otherId))) continue;
      const pair: [string, string] = other < at ? [otherId, node.id] : [node.id, otherId];
      if (skip(pair[0], pair[1])) continue;
      if (pairs.length === most) return { pairs: ordered(nodes, pairs), more: true };
      pairs.push(pair);
    }
  }
  return { pairs: ordered(nodes, pairs), more: false };
}

/**
 * `pairs` in the order of `nodes`: by the earlier block, then the later.
 */
function ordered(nodes: readonly LayoutNode[], pairs: [string, string][]): [string, string][] {
  const place = new Map<string, number>();
  for (const [at, node] of nodes.entries()) if (!place.has(node.id)) place.set(node.id, at);
  const rank = (id: string) => place.get(id) ?? 0;
  return pairs.sort((one, other) => rank(one[0]) - rank(other[0]) || rank(one[1]) - rank(other[1]));
}

/**
 * The indexes of the overlapping blocks, nearest the middle of them first.
 */
function middleOut(nodes: readonly LayoutNode[], overlapping: readonly number[]): number[] {
  const middleX = (at: number) => (nodes[at]?.x ?? 0) + (nodes[at]?.w ?? 0) / 2;
  const middleY = (at: number) => (nodes[at]?.y ?? 0) + (nodes[at]?.h ?? 0) / 2;
  const centerX = overlapping.reduce((sum, at) => sum + middleX(at), 0) / overlapping.length;
  const centerY = overlapping.reduce((sum, at) => sum + middleY(at), 0) / overlapping.length;
  const out = (at: number) => (middleX(at) - centerX) ** 2 + (middleY(at) - centerY) ** 2;
  return [...overlapping].sort((one, other) => out(one) - out(other) || one - other);
}

/**
 * Where each of `nodes` goes when the blocks that overlap are moved apart, in the order of
 * `nodes`: a block that overlaps nothing stays, and no two blocks overlap afterwards.
 */
export function separateOverlaps(nodes: readonly LayoutNode[]): LayoutPlace[] {
  const cell = cellFor(nodes);
  const index = indexCells(nodes, cell);
  const touched = new Set<number>();
  for (const at of nodes.keys()) if (overlapsAny(nodes, at, index, cell)) touched.add(at);
  const boxes = nodes.map((node): Box => ({ x: node.x, y: node.y, w: node.w, h: node.h }));
  const placed = new PlacedBoxes(cell, { near: 0, apart: OVERLAP_GAP });
  // The blocks that overlap nothing are placed first, so no block moves onto them.
  for (const [at, box] of boxes.entries()) if (!touched.has(at)) placed.add(box);
  for (const at of middleOut(nodes, [...touched])) {
    const box = boxes[at];
    if (box === undefined) continue;
    clear(box, placed);
    placed.add(box);
  }
  return boxes.map((box, at) => ({ id: nodes[at]?.id ?? "", x: box.x, y: box.y }));
}
