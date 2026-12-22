/**
 * @module
 * How `board.block.align`, `board.block.distribute` and `board.block.tidy` plan against a board
 * (#89): the blocks named are units (a block whose frame is also named moves with that frame,
 * never on its own), each unit is moved with everything its frames hold by the same distance, as
 * one change, and no block changes frame. Align lines the units up on an edge or a middle of the
 * box around them; distribute keeps the first and last on an axis where they are and makes the
 * gaps between all of them equal (their middles evenly apart when they overlap); tidy lays them
 * out in reading order as a grid of cells the size of the largest, 24 units apart, its columns
 * picked from the box's shape unless given. A unit already in place is left out; when nothing
 * moves, nothing is sent. A block locked in place or held by someone else is refused by the
 * board, naming who, so the whole change is refused.
 *
 * ```mermaid
 * flowchart LR
 *   IDS["ids"] --> UNITS["Units: blocks whose frame is not named"]
 *   UNITS --> ALIGN["align: one edge or middle"]
 *   UNITS --> DIST["distribute: equal gaps, ends kept"]
 *   UNITS --> TIDY["tidy: grid in reading order"]
 *   ALIGN & DIST & TIDY --> MOVES["move each unit and what it holds"]
 * ```
 */
// The page imports the commands, so values come from the CRDT-free entry points.
import { type BoardOperation, MAX_COORDINATE } from "@notorious/protocol";
import { CommandError, type FitBlock, type FitSource } from "@notorious/commands";

/**
 * The edges and middles align lines units up on.
 */
export const ALIGN_EDGES = Object.freeze(
  ["left", "center", "right", "top", "middle", "bottom"] as const,
);

/**
 * One edge or middle align lines units up on.
 */
export type AlignEdge = (typeof ALIGN_EDGES)[number];

/**
 * The axes distribute spaces units along.
 */
export const DISTRIBUTE_AXES = Object.freeze(["horizontal", "vertical"] as const);

/**
 * Across or down.
 */
export type DistributeAxis = (typeof DISTRIBUTE_AXES)[number];

/**
 * The gap tidy leaves between cells, in board units.
 */
export const TIDY_GAP = 24;

/**
 * A unit's box and where it goes.
 */
export interface Unit {
  readonly block: FitBlock;
}

/**
 * Where a unit goes: its new top left corner.
 */
export interface Placed {
  readonly block: FitBlock;
  readonly x: number;
  readonly y: number;
}

/**
 * The units `ids` names: every named block whose frame is not named too, each read once;
 * refused `missing` naming the first block that is not there.
 */
export function layoutUnits(ids: readonly string[], source: FitSource): Unit[] {
  const named = new Set(ids);
  const blocks = ids.map((id) => {
    const block = source.block(id);
    if (block === undefined) throw new CommandError("missing", `ids: no block ${id}`);
    return block;
  });
  // A block whose frame, at any depth, is named moves with that frame.
  const insideNamed = (block: FitBlock): boolean => {
    let parent = block.parent;
    const seen = new Set<string>();
    while (parent !== null && !seen.has(parent)) {
      if (named.has(parent)) return true;
      seen.add(parent);
      parent = source.block(parent)?.parent ?? null;
    }
    return false;
  };
  return blocks.filter((block) => !insideNamed(block)).map((block) => ({ block }));
}

/**
 * The box around the units.
 */
function boxOf(units: readonly Unit[]) {
  const left = Math.min(...units.map((unit) => unit.block.x));
  const top = Math.min(...units.map((unit) => unit.block.y));
  const right = Math.max(...units.map((unit) => unit.block.x + unit.block.w));
  const bottom = Math.max(...units.map((unit) => unit.block.y + unit.block.h));
  return { left, top, right, bottom };
}

/**
 * The moves that put each unit where it goes, with everything its frames hold moved by the same
 * distance; a unit already there is left out. Refused `invalid` when a block would pass the
 * board's edge.
 */
export function movesFor(placed: readonly Placed[], source: FitSource): BoardOperation[] {
  const moves: BoardOperation[] = [];
  for (const { block, x, y } of placed) {
    const dx = x - block.x;
    const dy = y - block.y;
    if (dx === 0 && dy === 0) continue;
    for (const moved of [block, ...heldBy(block.id, source)]) {
      const to = { x: moved.x + dx, y: moved.y + dy };
      if (Math.abs(to.x) > MAX_COORDINATE || Math.abs(to.y) > MAX_COORDINATE) {
        throw new CommandError("invalid", `ids: ${moved.id} would pass the board's edge`);
      }
      moves.push({ action: "move", id: moved.id, x: to.x, y: to.y });
    }
  }
  return moves;
}

/**
 * Everything a block's frames hold, at any depth, frames before what they hold.
 */
export function heldBy(id: string, source: FitSource): FitBlock[] {
  const found: FitBlock[] = [];
  const seen = new Set([id]);
  const queue = [id];
  for (let at = 0; at < queue.length; at++) {
    for (const child of source.childrenOf(queue[at] ?? "")) {
      if (seen.has(child)) continue;
      seen.add(child);
      const block = source.block(child);
      if (block === undefined) continue;
      found.push(block);
      queue.push(child);
    }
  }
  return found;
}

/**
 * Refused `invalid` unless there are at least `least` units.
 */
export function needUnits(units: readonly Unit[], least: number, what: string): void {
  if (units.length < least) {
    throw new CommandError("invalid", `ids: ${what} needs ${least} or more blocks`);
  }
}

/**
 * The edits that line the units up on `edge` of the box around them (#89). A unit locked in
 * place stays where it is and the others line up to it; two or more locked line the others up to
 * the box around the locked ones (design specification 4.21, #1737).
 */
export function planAlign(
  ids: readonly string[],
  edge: AlignEdge,
  source: FitSource,
): BoardOperation[] {
  const units = layoutUnits(ids, source);
  needUnits(units, 2, "align");
  const anchors = units.filter((unit) => unit.block.locked === true);
  const box = boxOf(anchors.length > 0 ? anchors : units);
  const movers = units.filter((unit) => unit.block.locked !== true);
  const placed = movers.map(({ block }): Placed => {
    switch (edge) {
      case "left":
        return { block, x: box.left, y: block.y };
      case "center":
        return { block, x: (box.left + box.right) / 2 - block.w / 2, y: block.y };
      case "right":
        return { block, x: box.right - block.w, y: block.y };
      case "top":
        return { block, x: block.x, y: box.top };
      case "middle":
        return { block, x: block.x, y: (box.top + box.bottom) / 2 - block.h / 2 };
      case "bottom":
        return { block, x: block.x, y: box.bottom - block.h };
    }
  });
  return movesFor(placed, source);
}

/**
 * The edits that space the units evenly along `axis` (#89): sorted by their middles, the first
 * and last stay, and every gap between neighbors is the same; when they overlap so far that the
 * gaps would be negative, their middles are spaced evenly instead.
 */
export function planDistribute(
  ids: readonly string[],
  axis: DistributeAxis,
  source: FitSource,
): BoardOperation[] {
  const units = layoutUnits(ids, source);
  needUnits(units, 3, "distribute");
  const across = axis === "horizontal";
  const start = (block: FitBlock) => across ? block.x : block.y;
  const size = (block: FitBlock) => across ? block.w : block.h;
  const sorted = [...units].sort((one, other) =>
    start(one.block) + size(one.block) / 2 - (start(other.block) + size(other.block) / 2)
  );
  const first = sorted[0]?.block;
  const last = sorted.at(-1)?.block;
  if (first === undefined || last === undefined) return [];
  const span = start(last) + size(last) - start(first);
  const sizes = sorted.reduce((sum, unit) => sum + size(unit.block), 0);
  const gap = (span - sizes) / (sorted.length - 1);
  let at = start(first);
  // Middles evenly apart, from the first's to the last's, when the gaps would be negative.
  const firstMiddle = start(first) + size(first) / 2;
  const step = (start(last) + size(last) / 2 - firstMiddle) / (sorted.length - 1);
  const placed = sorted.map(({ block }, index): Placed => {
    const along = gap >= 0 ? at : firstMiddle + step * index - size(block) / 2;
    at += size(block) + gap;
    return across ? { block, x: along, y: block.y } : { block, x: block.x, y: along };
  });
  return movesFor(placed, source);
}

/**
 * How many columns tidy lays `count` units out in, from the shape of the box around them and
 * the cell, as a design tool picks it: one row when they all share a row, one column when a column.
 */
export function tidyColumns(
  count: number,
  box: { readonly w: number; readonly h: number },
  cell: { readonly w: number; readonly h: number },
): number {
  if (count <= 1) return 1;
  const ratio = (box.w / Math.max(box.h, 1)) * (cell.h / Math.max(cell.w, 1));
  const columns = Math.round(Math.sqrt(count * ratio));
  return Number.isFinite(columns) ? Math.min(Math.max(columns, 1), count) : 1;
}

/**
 * The units in reading order: rows of middles within half a cell of the row's first, top to
 * bottom, each left to right.
 */
function readingOrder(units: readonly Unit[], cellHeight: number): Unit[] {
  const middleY = (unit: Unit) => unit.block.y + unit.block.h / 2;
  const middleX = (unit: Unit) => unit.block.x + unit.block.w / 2;
  const rows: Unit[][] = [];
  for (const unit of [...units].sort((one, other) => middleY(one) - middleY(other))) {
    const row = rows.at(-1);
    const top = row?.[0];
    if (row === undefined || top === undefined || middleY(unit) - middleY(top) > cellHeight / 2) {
      rows.push([unit]);
    } else row.push(unit);
  }
  return rows.flatMap((row) => row.sort((one, other) => middleX(one) - middleX(other)));
}

/**
 * The edits that lay the units out as a grid (#89): in reading order (rows of middles within
 * half a cell of each other, then left to right), each at the top left of a cell as large as the
 * largest unit, the cells TIDY_GAP apart, the grid starting at the box's top left corner.
 */
export function planTidy(
  ids: readonly string[],
  columns: number | undefined,
  source: FitSource,
): BoardOperation[] {
  const units = layoutUnits(ids, source);
  needUnits(units, 2, "tidy");
  const box = boxOf(units);
  const cell = {
    w: Math.max(...units.map((unit) => unit.block.w)),
    h: Math.max(...units.map((unit) => unit.block.h)),
  };
  const across = columns ??
    tidyColumns(units.length, { w: box.right - box.left, h: box.bottom - box.top }, cell);
  const placed = readingOrder(units, cell.h).map(({ block }, index): Placed => ({
    block,
    x: box.left + (index % across) * (cell.w + TIDY_GAP),
    y: box.top + Math.floor(index / across) * (cell.h + TIDY_GAP),
  }));
  return movesFor(placed, source);
}
