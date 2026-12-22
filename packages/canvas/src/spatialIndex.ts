/**
 * @module
 * A spatial index for the board's blocks: a uniform grid of cells, each listing the blocks
 * that overlap it. It answers which blocks a rectangle touches (to draw only what is on
 * screen) and which block is under a point (to know what was clicked), without looking at
 * every block. A grid suits a board: blocks are of similar sizes and spread out.
 *
 * It also holds the stacking order the board stores (#187, ADR-0070), as one number per block
 * that Pixi draws by and a hit compares: the block's board layer (ADR-0134), then its band (frames
 * under cards), then a rank within the band. Cards rank by their key, ties by id, across every
 * board layer; a card whose key changes is put back by binary search and takes a rank halfway
 * between its new neighbors', so nothing else is renumbered until the gap runs out. Frames rank
 * in tree order, an inner frame above the frame holding it, worked out again only when a frame's
 * key or parent changes. A block moved to another board layer keeps its rank and changes only
 * the part of its number its layer gives.
 *
 * ```mermaid
 * flowchart LR
 *   SET["set(id, rect, band, z, parent, level)"] --> CELLS["Grid cells"]
 *   SET -->|"a card"| CARDS["Sorted cards: rank between neighbors"]
 *   SET -->|"a frame"| FRAMES["Frames in tree order, ranked when asked"]
 *   CARDS & FRAMES --> STACK["stack(id): board layer, band, then rank"]
 *   STACK --> HIT["hit(point): the highest under it"]
 * ```
 */
import { containsPoint } from "@notorious/common";
import {
  type ArrangeSource,
  compareStack,
  frameOrder,
  insertionPoint,
  type KeyedItem,
  type StackedRef,
  StackOrder,
} from "@notorious/model/blocks";
import { overlaps, type Point, type Rect } from "./camera.ts";
import type { BurialCard } from "./lineBurial.ts";

/**
 * The side of one grid cell, in board units.
 */
export const CELL_SIZE = 512;

/**
 * The most cells one block may cover. A larger block is kept in a list of its own, so a huge
 * frame does not fill thousands of cells.
 */
const MAX_CELLS_PER_BLOCK = 64;

/**
 * How far apart two bands are in the stacking number, past any rank a band reaches. Each board
 * layer (ADR-0134) holds two bands, frames then cards, so the highest stacking number is under
 * 2 * MAX_LEVELS * LAYER_SPAN, below 2^52, where a double still keeps the half rank a connector
 * stacks at.
 */
export const LAYER_SPAN = 2 ** 43;

/**
 * How many board layers the stacking number tells apart: a board holds at most 200 (ADR-0134),
 * and a place past the last reads as the last.
 */
export const MAX_LEVELS = 200;

/**
 * The rank step between two neighbors when a layer is ranked afresh.
 */
const RANK_STEP = 2 ** 16;

/**
 * The highest rank a layer uses; past it the layer is ranked afresh. Half the layer span, so a
 * dragged block can rise above every rank of its layer and stay under the next layer.
 */
export const MAX_RANK = 2 ** 41;

/**
 * Where a block stacks, as the board stores it: its key, the frame that holds it, and the place of
 * its board layer from the bottom (ADR-0134), 0 when left out.
 */
export interface Stacking {
  readonly z: string;
  readonly parent: string | null;
  readonly level?: number;
}

/**
 * A board layer's place as the stacking number reads it: a whole number from 0 to the last level,
 * 0 for anything else.
 */
export function stackLevel(level: number | undefined): number {
  if (level === undefined || !Number.isFinite(level) || level <= 0) return 0;
  return Math.min(MAX_LEVELS - 1, Math.trunc(level));
}

/**
 * The first stacking number of a band on a board layer: the layers from the bottom, each its
 * frames' band and then its cards'.
 */
function bandBase(level: number, band: number): number {
  return (level * 2 + band) * LAYER_SPAN;
}

/**
 * No key and no frame: below every keyed block, on the board itself.
 */
const UNSTACKED: Stacking = Object.freeze({ z: "", parent: null });

/**
 * An indexed block: its rectangle, its layer (frames sit under everything else on a board layer),
 * its place in the stacking order, and its board layer's place.
 */
interface Entry {
  readonly rect: Rect;
  readonly layer: number;
  readonly stacking: Stacking;
  readonly level: number;
}

/**
 * The cells of the grid a rectangle covers, or null when it covers too many to list (more than
 * MAX_CELLS_PER_BLOCK) or cannot be stepped through: a size below zero, or a coordinate that is
 * not finite or too large. The connectors' grids (rectGrid.ts) list them the same way.
 */
export function gridCells(rect: Rect): string[] | null {
  const left = Math.floor(rect.x / CELL_SIZE);
  const top = Math.floor(rect.y / CELL_SIZE);
  const right = Math.floor((rect.x + rect.w) / CELL_SIZE);
  const bottom = Math.floor((rect.y + rect.h) / CELL_SIZE);
  const count = (right - left + 1) * (bottom - top + 1);
  const steppable = [left, top, right, bottom].every((edge) => Math.abs(edge) < 2 ** 50);
  if (!steppable || !(count >= 1) || count > MAX_CELLS_PER_BLOCK) return null;
  const cells: string[] = [];
  for (let column = left; column <= right; column++) {
    for (let row = top; row <= bottom; row++) cells.push(`${column},${row}`);
  }
  return cells;
}

/**
 * Whether two rectangles are the same box.
 */
function sameRect(first: Rect, second: Rect): boolean {
  return first.x === second.x && first.y === second.y && first.w === second.w &&
    first.h === second.h;
}

/**
 * The grid index.
 */
export class SpatialIndex {
  readonly #entries = new Map<string, Entry>();
  readonly #cells = new Map<string, Set<string>>();
  readonly #large = new Set<string>();
  /**
   * The cards (every layer above the frames' one) sorted by key, and each card's rank.
   */
  readonly #cards = new StackOrder();
  readonly #ranks = new Map<string, number>();
  /**
   * Whether the frames must be ranked again before their next rank is read.
   */
  #framesChanged = false;
  /**
   * How many times every rank was worked out afresh, for tests and benchmarks.
   */
  #reranks = 0;
  /**
   * Told which block's rectangle changed, appeared or went, and null when every block did.
   */
  readonly #changed: ((id: string | null) => void) | undefined;

  /**
   * An index, whose `changed` hears of every block whose rectangle moved, was resized, was added or
   * was removed (null for all of them, when the index is cleared). It must only note the change:
   * it is called in the middle of the update.
   */
  constructor(changed?: (id: string | null) => void) {
    this.#changed = changed;
  }

  /**
   * How many blocks are indexed.
   */
  get size(): number {
    return this.#entries.size;
  }

  /**
   * How many times a whole layer was ranked afresh since the index was made.
   */
  get reranks(): number {
    return this.#reranks;
  }

  /**
   * Adds a block, or moves it if it is already indexed. A higher layer is hit first, and within
   * a layer the block stacks by its key (frames in tree order).
   */
  set(id: string, rect: Rect, layer = 1, stacking: Stacking = UNSTACKED): void {
    const previous = this.#entries.get(id);
    this.#unlist(id);
    this.#entries.set(id, { rect, layer, stacking, level: stackLevel(stacking.level) });
    this.#list(id, rect);
    if (previous === undefined || !sameRect(previous.rect, rect)) this.#changed?.(id);
    const moved = previous === undefined || previous.layer !== layer ||
      previous.stacking.z !== stacking.z || previous.stacking.parent !== stacking.parent;
    if (!moved) return;
    if (previous?.layer === 0 || layer === 0) this.#framesChanged = true;
    if (previous !== undefined && previous.layer !== 0) this.#cards.remove("block", id);
    if (layer === 0) {
      this.#ranks.delete(id);
      return;
    }
    this.#cards.put({ id, item: "block", z: stacking.z }, 1);
    this.#rankCard(id, stacking.z);
  }

  /**
   * Lists a block in the cells its rectangle covers, or apart when it covers too many.
   */
  #list(id: string, rect: Rect): void {
    const cells = gridCells(rect);
    if (cells === null) {
      this.#large.add(id);
      return;
    }
    for (const cell of cells) {
      let members = this.#cells.get(cell);
      if (members === undefined) this.#cells.set(cell, members = new Set());
      members.add(id);
    }
  }

  /**
   * Takes a block out of the cells, keeping its entry.
   */
  #unlist(id: string): void {
    const entry = this.#entries.get(id);
    if (entry === undefined) return;
    this.#large.delete(id);
    for (const cell of gridCells(entry.rect) ?? []) {
      const members = this.#cells.get(cell);
      members?.delete(id);
      if (members?.size === 0) this.#cells.delete(cell);
    }
  }

  /**
   * Ranks a card just put in the sorted cards: halfway between its neighbors' ranks, or every
   * card afresh when there is no whole number between them.
   */
  #rankCard(id: string, z: string): void {
    const sorted = this.#cards.band(1);
    const at = insertionPoint(sorted, { id, item: "block", z }) - 1;
    const below = sorted[at - 1];
    const above = sorted[at + 1];
    const low = below === undefined ? 0 : this.#ranks.get(below.id) ?? 0;
    const high = above === undefined ? low + 2 * RANK_STEP : this.#ranks.get(above.id) ?? low;
    const rank = Math.floor((low + high) / 2);
    if (rank > low && rank < high && rank <= MAX_RANK) {
      this.#ranks.set(id, rank);
      return;
    }
    this.#reranks++;
    sorted.forEach((entry, index) => this.#ranks.set(entry.id, (index + 1) * RANK_STEP));
  }

  /**
   * Ranks every frame afresh, in tree order.
   */
  #rankFrames(): void {
    this.#framesChanged = false;
    const frames = new Map<
      string,
      { id: string; kind: string; z: string; parent: string | null }
    >();
    for (const [id, entry] of this.#entries) {
      if (entry.layer === 0) frames.set(id, { id, kind: "frame", ...entry.stacking });
    }
    frameOrder(frames).forEach((id, index) => this.#ranks.set(id, (index + 1) * RANK_STEP));
  }

  /**
   * Removes a block.
   */
  delete(id: string): void {
    const entry = this.#entries.get(id);
    if (entry === undefined) return;
    this.#unlist(id);
    this.#entries.delete(id);
    this.#ranks.delete(id);
    if (entry.layer === 0) this.#framesChanged = true;
    else this.#cards.remove("block", id);
    this.#changed?.(id);
  }

  /**
   * Forgets every block, as loading a whole board again does.
   */
  clear(): void {
    this.#entries.clear();
    this.#cells.clear();
    this.#large.clear();
    this.#cards.clear();
    this.#ranks.clear();
    this.#framesChanged = false;
    this.#changed?.(null);
  }

  /**
   * Where a block stacks across layers, one number: a higher board layer above every block of a
   * lower one (ADR-0134), then on each the frames under the cards, then by its rank in its band.
   * Undefined for a block that is not indexed.
   */
  stack(id: string): number | undefined {
    const entry = this.#entries.get(id);
    if (entry === undefined) return undefined;
    if (entry.layer === 0 && this.#framesChanged) this.#rankFrames();
    return bandBase(entry.level, entry.layer === 0 ? 0 : 1) + (this.#ranks.get(id) ?? 0);
  }

  /**
   * Where an item of the cards' band that the index does not hold stacks among the cards of board
   * layer `level`: a connector drawn between them (#187, ADR-0125). Half a rank above the highest
   * card keyed under it, or half a rank above the frames when no card is, so it never ties with a
   * card. The cards' ranks follow their keys across every layer, so the half rank falls between
   * the same cards on any layer.
   */
  stackBetween(entry: KeyedItem, level = 0): number {
    const sorted = this.#cards.band(1);
    const below = sorted[insertionPoint(sorted, entry) - 1];
    const rank = below === undefined ? 0 : this.#ranks.get(below.id) ?? 0;
    return bandBase(stackLevel(level), 1) + rank + 0.5;
  }

  /**
   * A block's key, rectangle, board layer and whether it is a frame, as the connectors' burial
   * reads them (lineBurial.ts); undefined for a block not indexed.
   */
  card(id: string): BurialCard | undefined {
    const entry = this.#entries.get(id);
    if (entry === undefined) return undefined;
    return {
      z: entry.stacking.z,
      rect: entry.rect,
      level: entry.level,
      frame: entry.layer === 0,
    };
  }

  /**
   * The ids of the indexed blocks in the order they draw, the lowest first.
   */
  drawOrder(): string[] {
    return [...this.#entries.keys()]
      .map((id) => ({ id, stack: this.stack(id) ?? 0 }))
      .sort((left, right) => left.stack - right.stack || compareIds(left.id, right.id))
      .map((entry) => entry.id);
  }

  /**
   * The index as the arrange rules read it (#191): each band by key from the bottom (frames by
   * key alone, as the board orders them for an arrange), where each block sits, its rectangle,
   * and the blocks overlapping some rectangles, found in the grid. Connectors are not indexed.
   */
  arrangeSource(): ArrangeSource {
    return {
      band: (band) => band === 1 ? this.#cards.band(1) : this.#framesByKey(),
      locate: (item, id) => {
        const entry = item === "block" ? this.#entries.get(id) : undefined;
        if (entry === undefined) return undefined;
        return {
          band: entry.layer === 0 ? 0 : 1,
          entry: { id, item: "block", z: entry.stacking.z },
        };
      },
      rectOf: (item, id) => item === "block" ? this.#entries.get(id)?.rect : undefined,
      overlapping: (rects) => {
        const found = new Set<string>();
        for (const rect of rects) for (const id of this.query(rect)) found.add(id);
        return [...found].map((id): StackedRef => ({ item: "block", id }));
      },
    };
  }

  /**
   * The frames by key from the bottom, ties by id.
   */
  #framesByKey(): KeyedItem[] {
    const frames: KeyedItem[] = [];
    for (const [id, entry] of this.#entries) {
      if (entry.layer === 0) frames.push({ id, item: "block", z: entry.stacking.z });
    }
    return frames.sort(compareStack);
  }

  /**
   * A block's rectangle, or undefined.
   */
  rect(id: string): Rect | undefined {
    return this.#entries.get(id)?.rect;
  }

  /**
   * Every block that overlaps `area`. An area too large for the grid is checked against
   * every block, which only happens when the whole board is on screen.
   */
  query(area: Rect): Set<string> {
    const found = new Set<string>();
    const consider = (id: string) => {
      const entry = this.#entries.get(id);
      if (entry !== undefined && overlaps(entry.rect, area)) found.add(id);
    };
    const cells = gridCells(area);
    if (cells === null) {
      for (const id of this.#entries.keys()) consider(id);
      return found;
    }
    for (const cell of cells) for (const id of this.#cells.get(cell) ?? []) consider(id);
    for (const id of this.#large) consider(id);
    return found;
  }

  /**
   * The topmost block under a point, or undefined: the highest layer first, then the highest in
   * the stacking order. With `takes`, a block whose rectangle holds the point but that does not
   * take it (a press in an oval's empty corner, #53) is passed over for the one under it. With
   * `reach` and `takes`, a block whose rectangle is within `reach` of the point is asked too, told
   * the point is outside it, so a press just off a thin line's box can take the line (#1954).
   */
  hit(
    point: Point,
    takes?: (id: string, inside: boolean) => boolean,
    reach = 0,
  ): string | undefined {
    const near = takes !== undefined && Number.isFinite(reach) && reach > 0 ? reach : 0;
    const area = { x: point.x - near, y: point.y - near, w: near * 2, h: near * 2 };
    let best: { readonly id: string; readonly stack: number } | undefined;
    for (const id of this.query(area)) {
      const rect = this.#entries.get(id)?.rect;
      const stack = this.stack(id);
      if (rect === undefined || stack === undefined) continue;
      const inside = containsPoint(rect, point);
      if (!inside && near === 0) continue;
      if (best !== undefined && stack <= best.stack) continue;
      if (takes !== undefined && !takes(id, inside)) continue;
      if (best === undefined || stack > best.stack) best = { id, stack };
    }
    return best?.id;
  }
}

/**
 * Two ids in plain text order, the tie break of the stacking order.
 */
function compareIds(left: string, right: string): number {
  return compareStack({ id: left, item: "block", z: "" }, { id: right, item: "block", z: "" });
}
