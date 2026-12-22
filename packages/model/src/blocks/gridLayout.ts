/**
 * @module
 * Laying blocks out as a grid (#1266, the addendum to ADR-0130): rows and columns in reading
 * order, every cell as large as the largest block, each block in the middle of its cell, the cells
 * `ITEM_GAP` apart, the gap the other layouts keep between neighbors. It reads no connectors.
 *
 * - **Reading order**: the blocks are taken top to bottom in rows, a block joining the row whose
 *   first block's middle is within half a cell of its own, and each row left to right.
 * - **Columns**: as many as given, or as many as make the grid nearest a square: the square root
 *   of the count, weighted by how tall a cell is against how wide, rounded up.
 * - **Place**: the grid starts at the top left corner of the box around the blocks.
 *
 * Tidy up (`board.block.tidy`) lays an even grid too, but follows the shape the blocks had and
 * leaves each block at its cell's top left corner; a grid layout makes the shape a square.
 *
 * ```mermaid
 * flowchart LR
 *   N["blocks"] --> R["reading order: rows, then left to right"]
 *   N --> C["cell: the largest block"]
 *   C --> K["columns: given, or nearest a square"]
 *   R --> P["each block in the middle of its cell"]
 *   K --> P
 * ```
 */
import { ITEM_GAP, type LayoutNode, type LayoutPlace, least, most } from "./flowLayout.ts";

/**
 * How many columns a grid of `count` cells, each `cell` in size, takes to be nearest a square:
 * the columns times the cell's width near the rows times its height, rounded up so a grid that
 * cannot be square is wider than tall, as a screen is. One for a count of one or less.
 */
export function gridColumns(
  count: number,
  cell: { readonly w: number; readonly h: number },
): number {
  if (!(count > 1)) return 1;
  const across = cell.w + ITEM_GAP;
  const down = cell.h + ITEM_GAP;
  const columns = Math.ceil(Math.sqrt((count * down) / across));
  return Number.isFinite(columns) ? Math.min(Math.max(columns, 1), count) : 1;
}

/**
 * The indices of `nodes` in reading order: rows of middles within half of `cellHeight` of the
 * row's first, top to bottom, each row left to right; blocks level with each other keep the
 * order they were given.
 */
function readingOrder(nodes: readonly LayoutNode[], cellHeight: number): number[] {
  const middleY = (at: number) => (nodes[at]?.y ?? 0) + (nodes[at]?.h ?? 0) / 2;
  const middleX = (at: number) => (nodes[at]?.x ?? 0) + (nodes[at]?.w ?? 0) / 2;
  const byHeight = nodes.map((_, at) => at).sort((one, other) => middleY(one) - middleY(other));
  const rows: number[][] = [];
  for (const at of byHeight) {
    const row = rows.at(-1);
    const first = row?.[0];
    if (row === undefined || first === undefined || middleY(at) - middleY(first) > cellHeight / 2) {
      rows.push([at]);
    } else row.push(at);
  }
  return rows.flatMap((row) => row.sort((one, other) => middleX(one) - middleX(other)));
}

/**
 * Where each block goes when `nodes` are laid out as a grid of `columns` columns, or as many as
 * make it nearest a square when none is given (`gridColumns`): in reading order, each block in
 * the middle of a cell as large as the largest block, the cells `ITEM_GAP` apart, the grid
 * starting at the top left corner of the box around the blocks. Columns past the count of blocks
 * make one row, fewer than one make one column, and a count that is not a number is passed
 * over. The places come in the order of `nodes`.
 */
export function layOutGrid(nodes: readonly LayoutNode[], columns?: number): LayoutPlace[] {
  if (nodes.length === 0) return [];
  const cell = { w: most(nodes.map((node) => node.w)), h: most(nodes.map((node) => node.h)) };
  // The command reads a whole number; anything else here is laid out nearest a square.
  const across = columns === undefined || !Number.isFinite(columns)
    ? gridColumns(nodes.length, cell)
    : Math.min(Math.max(Math.floor(columns), 1), nodes.length);
  const left = least(nodes.map((node) => node.x));
  const top = least(nodes.map((node) => node.y));
  const places: LayoutPlace[] = nodes.map((node) => ({ id: node.id, x: node.x, y: node.y }));
  for (const [cellAt, at] of readingOrder(nodes, cell.h).entries()) {
    const node = nodes[at];
    if (node === undefined) continue;
    places[at] = {
      id: node.id,
      x: left + (cellAt % across) * (cell.w + ITEM_GAP) + (cell.w - node.w) / 2,
      y: top + Math.floor(cellAt / across) * (cell.h + ITEM_GAP) + (cell.h - node.h) / 2,
    };
  }
  return places;
}
