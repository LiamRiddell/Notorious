/**
 * @module
 * Where each block of a board sits, kept in a spatial index so a question about a place (is this
 * rectangle free, which frame holds this point) looks only at the blocks near it, never at every
 * block (#192, #224, ADR-0061). The index is a uniform grid of cells, each listing the blocks that
 * overlap it, as the canvas keeps one for drawing; a block too large to list in a few cells is
 * kept apart and checked one by one. It also keeps the board's stacking order (#187, ADR-0070):
 * every block and connector in its band, sorted by key, so the top of a band is read at once.
 *
 * The index follows the board's document, whoever changed it: before each question it asks the
 * CRDT which blocks changed since it last looked (a diff between the two versions) and reads only
 * those again, so a board an agent edits, a change imported from another replica and a reverted
 * command all show. A change of more than REBUILD_OPERATIONS operations, or touching more than a
 * quarter of the board or REBUILD_CHANGES containers, has the index read again whole. The board
 * names each item it writes itself (`touch`), and those are read again before the next question
 * whatever the CRDT says, so a block added earlier in the same command is already on top, and one
 * taken back by a refused command is gone. A change the board commits itself, when the index had
 * seen everything before it, moves the last look past it, since its items are those touched: a
 * thousand blocks duplicated are not read again whole (ADR-0127). A revert has the index read the
 * board whole at the next question.
 *
 * ```mermaid
 * flowchart LR
 *   ASK["overlapping(rect), order"] --> SAME{"Document changed<br/>since last look?"}
 *   SAME -->|"no"| TOUCHED["Items the board wrote"]
 *   SAME -->|"a few items"| DIFF["Those items and the ones written"]
 *   SAME -->|"many"| REBUILD["Read every block and connector"]
 *   TOUCHED & DIFF --> READ["Read those items again"]
 *   READ & REBUILD --> GRID["Cells and the stacking order"]
 * ```
 */
import { type Frontiers, LoroDoc, LoroMap } from "loro-crdt";
import {
  type ConnectorTarget,
  isStackKey,
  readTarget,
  type StackedItem,
} from "@notorious/protocol";
import { blockDefinition } from "./blocks/registry.ts";
import { ITEM_ID } from "./limits.ts";
import { bandOf, CARD_BAND, StackOrder } from "./blocks/stackOrder.ts";
import { blockOfBoxKey, BoardBoxes, BOXES_ROOT, type StoredBox } from "./blockBoxes.ts";

/**
 * A rectangle on the board, in board units.
 */
export interface PlaceRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * The side of one grid cell, in board units.
 */
export const PLACE_CELL = 512;

/**
 * The most cells one block is listed in; a larger block is checked one by one.
 */
const MAX_CELLS_PER_BLOCK = 64;

/**
 * The most changed containers read one by one before the index is read again whole.
 */
const REBUILD_CHANGES = 1_000;

/**
 * The most CRDT operations since the last look that are worked through as a diff; past it the
 * index is read again whole, which is cheaper than the diff of a large change (a thousand blocks
 * duplicated: a 140 ms diff against a read of a few milliseconds).
 */
const REBUILD_OPERATIONS = 2_000;

/**
 * One indexed block: its rectangle, whether it is a container (a frame), its kind and its key.
 */
interface Place {
  readonly rect: PlaceRect;
  readonly container: boolean;
  readonly kind: string;
  readonly z: string;
}

/**
 * One indexed connector: the blocks at its ends, or a free end's point (ADR-0089).
 */
interface Ends {
  readonly from: ConnectorTarget;
  readonly to: ConnectorTarget;
}

/**
 * The blocks and connectors to read again.
 */
interface ChangedItems {
  readonly blocks: Set<string>;
  readonly connectors: Set<string>;
}

/**
 * Whether two rectangles overlap with some area: rectangles that only touch along an edge do
 * not.
 */
export function rectsOverlap(first: PlaceRect, second: PlaceRect): boolean {
  return first.x < second.x + second.w && second.x < first.x + first.w &&
    first.y < second.y + second.h && second.y < first.y + first.h;
}

/**
 * Whether a point lies inside a rectangle, its edges included.
 */
function holds(rect: PlaceRect, x: number, y: number): boolean {
  return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
}

/**
 * A stored key as the stacking order reads it: the key, or empty when it is missing or malformed.
 */
function keyOf(value: unknown): string {
  return isStackKey(value) ? value : "";
}

/**
 * A block's place read from its map, or undefined for one of a kind this build does not know or
 * with a place that is no place.
 */
function placeOf(value: unknown, box: StoredBox): Place | undefined {
  if (!(value instanceof LoroMap)) return undefined;
  const definition = blockDefinition(value.get("kind"));
  if (definition === undefined) return undefined;
  // The box is `boxes`' alone (ADR-0414 §1): a block with none there has no place yet.
  const [x, y, w, h] = [box.place?.x, box.place?.y, box.size?.w, box.size?.h];
  const usable = [x, y, w, h].every((side) => typeof side === "number" && Number.isFinite(side));
  if (!usable || typeof x !== "number" || typeof y !== "number") return undefined;
  if (typeof w !== "number" || typeof h !== "number" || w < 0 || h < 0) return undefined;
  return {
    rect: { x, y, w, h },
    container: definition.canContain,
    kind: definition.kind,
    z: keyOf(value.get("z")),
  };
}

/**
 * A connector's ends read from its map, or undefined for one whose ends are neither blocks nor
 * points.
 */
function endsOf(value: unknown): Ends | undefined {
  if (!(value instanceof LoroMap)) return undefined;
  const from = readTarget(value.get("from"));
  const to = readTarget(value.get("to"));
  return from !== undefined && to !== undefined ? { from, to } : undefined;
}

/**
 * The spatial index and the stacking order of one board's blocks and connectors.
 */
export class BlockPlaces {
  readonly #document: LoroDoc;
  readonly #blocks: LoroMap;
  readonly #boxes: BoardBoxes;
  readonly #connectors: LoroMap;
  readonly #places = new Map<string, Place>();
  readonly #ends = new Map<string, Ends>();
  readonly #order = new StackOrder();
  readonly #cells = new Map<string, Set<string>>();
  readonly #large = new Set<string>();
  /**
   * The blocks and connectors the board wrote since the index last looked, read again then.
   */
  readonly #touched: ChangedItems = { blocks: new Set(), connectors: new Set() };
  /**
   * The document's version when the index last looked, or null before the first look.
   */
  #seen: Frontiers | null = null;
  /**
   * How many operations the document held when the index last looked.
   */
  #seenOperations = 0;

  constructor(document: LoroDoc, blocks: LoroMap, connectors: LoroMap) {
    this.#document = document;
    this.#boxes = new BoardBoxes(document);
    this.#blocks = blocks;
    this.#connectors = connectors;
  }

  /**
   * Frees the handle this index holds into the document's boxes (#1533); answers null, for the
   * board to drop the index with.
   */
  free(): null {
    this.#boxes.free();
    return null;
  }

  /**
   * Notes that the board wrote an item, so the index reads it again before the next question.
   */
  touch(item: StackedItem, id: string): void {
    if (item === "block") this.#touched.blocks.add(id);
    else this.#touched.connectors.add(id);
  }

  /**
   * Indexes a block the board has just added, of `kind` at `rect` with stacking key `z`, as
   * reading it back would, without reading it back: duplicating 1,000 blocks asks for the top of
   * the stacking order before each, which would otherwise read the block added before (#192).
   */
  added(id: string, kind: string, rect: PlaceRect, z: string): void {
    const definition = blockDefinition(kind);
    this.#take(id);
    if (!ITEM_ID.test(id) || definition === undefined) return;
    const usable = [rect.x, rect.y, rect.w, rect.h].every(Number.isFinite) && rect.w >= 0 &&
      rect.h >= 0;
    if (!usable) return;
    this.#index(id, {
      rect: { x: rect.x, y: rect.y, w: rect.w, h: rect.h },
      container: definition.canContain,
      kind: definition.kind,
      z: keyOf(z),
    });
  }

  /**
   * Notes that the board reverted edits, which the index may have read before they were committed:
   * the change since its last look can then read as nothing for a block moved and moved back, so
   * the next question reads the board whole. Only a refused command is reverted, which is rare.
   */
  reverted(): void {
    this.#seen = null;
  }

  /**
   * Commits the board's own pending edits with `commit` and, when the index had already looked at
   * everything committed before them, moves its last look past the new change: every item those
   * edits wrote was touched, so the next question reads those again rather than the whole board,
   * which a thousand blocks duplicated would otherwise have it do (#192, ADR-0127). Operations
   * are only ever added, so the same count committed means the same change set.
   */
  commitOwn(commit: () => void): void {
    const before = this.#document.opCount() - this.#document.getPendingTxnLength();
    const caughtUp = this.#seen !== null && before === this.#seenOperations;
    commit();
    if (!caughtUp) return;
    this.#seen = this.#document.oplogFrontiers();
    this.#seenOperations = this.#document.opCount() - this.#document.getPendingTxnLength();
  }

  /**
   * The stacking order, brought up to the document first.
   */
  get order(): StackOrder {
    this.#refresh();
    return this.#order;
  }

  /**
   * A block's rectangle as indexed, or a connector's: the rectangle between the middles of the
   * blocks at its ends, or a free end's point, flat for a level line. Undefined for an item the
   * index does not hold.
   */
  rectOf(item: StackedItem, id: string): PlaceRect | undefined {
    this.#refresh();
    if (item === "block") return this.#places.get(id)?.rect;
    const ends = this.#ends.get(id);
    if (ends === undefined) return undefined;
    const start = this.#endPoint(ends.from);
    const end = this.#endPoint(ends.to);
    if (start === undefined || end === undefined) return undefined;
    return {
      x: Math.min(start.x, end.x),
      y: Math.min(start.y, end.y),
      w: Math.abs(end.x - start.x),
      h: Math.abs(end.y - start.y),
    };
  }

  /**
   * Where a connector's end sits for the index: its block's middle, or a free end's point.
   */
  #endPoint(target: ConnectorTarget): { x: number; y: number } | undefined {
    if (typeof target !== "string") return target;
    const rect = this.#places.get(target)?.rect;
    return rect === undefined ? undefined : { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
  }

  /**
   * The ids of the connectors indexed that go with a set of blocks: each attaches to at least one
   * block, and every block it attaches to is in `ids`, as a copy of those blocks takes them
   * (#192). Read from the index, so no connector outside the set is read from the document.
   */
  connectorsAmong(ids: ReadonlySet<string>): Set<string> {
    this.#refresh();
    const found = new Set<string>();
    for (const [id, { from, to }] of this.#ends) {
      const fromBlock = typeof from === "string";
      const toBlock = typeof to === "string";
      if (!fromBlock && !toBlock) continue;
      if ((fromBlock && !ids.has(from)) || (toBlock && !ids.has(to))) continue;
      found.add(id);
    }
    return found;
  }

  /**
   * The ids of every connector indexed.
   */
  connectorIds(): string[] {
    this.#refresh();
    return [...this.#ends.keys()];
  }

  /**
   * The ids of the blocks whose rectangle overlaps `rect`, leaving out `except`.
   */
  overlapping(rect: PlaceRect, except: ReadonlySet<string> = new Set()): string[] {
    this.#refresh();
    const found: string[] = [];
    for (const id of this.#near(rect)) {
      const place = this.#places.get(id);
      if (place !== undefined && !except.has(id) && rectsOverlap(place.rect, rect)) found.push(id);
    }
    return found;
  }

  /**
   * The innermost container (frame) whose rectangle holds a point, leaving out `except`, or null.
   * Of two frames holding the point, the smaller is inside the larger.
   */
  containerAt(x: number, y: number, except: ReadonlySet<string> = new Set()): string | null {
    this.#refresh();
    let found: { readonly id: string; readonly area: number } | null = null;
    for (const id of this.#near({ x, y, w: 0, h: 0 })) {
      const place = this.#places.get(id);
      if (place === undefined || !place.container || except.has(id)) continue;
      if (!holds(place.rect, x, y)) continue;
      const area = place.rect.w * place.rect.h;
      if (found === null || area < found.area) found = { id, area };
    }
    return found?.id ?? null;
  }

  /**
   * The ids listed in the cells a rectangle covers, and every block kept apart.
   */
  #near(rect: PlaceRect): Set<string> {
    const near = new Set(this.#large);
    const cells = cellsOf(rect);
    if (cells === null) {
      // A rectangle too large to step through is checked against every block.
      for (const id of this.#places.keys()) near.add(id);
      return near;
    }
    for (const cell of cells) {
      for (const id of this.#cells.get(cell) ?? []) near.add(id);
    }
    return near;
  }

  /**
   * Brings the index up to the document: the items the board wrote, and the items changed since
   * the last look when a few were, or everything when many were.
   */
  #refresh(): void {
    // Edits pending in the document (a command being applied) count in its operations and its
    // version, but only committed ones are compared with the last look.
    const pending = this.#document.getPendingTxnLength();
    const committed = this.#document.opCount() - pending;
    const seen = this.#seen;
    if (seen === null) return this.#rebuildAt(committed);
    if (pending > 0) {
      // A diff would commit the pending edits as a change of their own and split the command in
      // two, so the index reads what the board wrote; a committed change it has not seen yet
      // has it read whole. The last look stays where it was, so the next diff covers the edits.
      if (committed !== this.#seenOperations) return this.#rebuildAt(committed);
      return this.#readTouched();
    }
    const now = this.#document.oplogFrontiers();
    if (!sameFrontiers(seen, now)) {
      const grown = committed - this.#seenOperations;
      this.#seen = now;
      this.#seenOperations = committed;
      if (grown > REBUILD_OPERATIONS || grown < 0) return this.#rebuild();
      const changed = this.#changedSince(seen, now);
      if (changed === null || changed.blocks.size > Math.max(64, this.#places.size / 4)) {
        return this.#rebuild();
      }
      for (const id of changed.blocks) this.#touched.blocks.add(id);
      for (const id of changed.connectors) this.#touched.connectors.add(id);
    }
    this.#readTouched();
  }

  /**
   * Reads again every item the board wrote, or the document changed, since the last look.
   */
  #readTouched(): void {
    for (const id of this.#touched.blocks) this.#put(id, this.#blocks.get(id));
    for (const id of this.#touched.connectors) this.#putConnector(id, this.#connectors.get(id));
    this.#touched.blocks.clear();
    this.#touched.connectors.clear();
  }

  /**
   * The ids of the blocks and connectors changed between two versions, or null when too much
   * changed to read them one by one.
   */
  #changedSince(from: Frontiers, to: Frontiers): ChangedItems | null {
    const diff = this.#document.diff(from, to, false);
    if (diff.length > REBUILD_CHANGES) return null;
    const changed: ChangedItems = { blocks: new Set(), connectors: new Set() };
    for (const [container, change] of diff) {
      const path = this.#document.getPathToContainer(container);
      const root = path?.[0];
      // A box moved or resized names its block by the key it is kept under (blockBoxes.ts).
      if (root === BOXES_ROOT && change.type === "map") {
        for (const key of Object.keys(change.updated)) {
          const block = blockOfBoxKey(key);
          if (block !== null) changed.blocks.add(block);
        }
        continue;
      }
      const into = root === "blocks"
        ? changed.blocks
        : root === "connectors"
        ? changed.connectors
        : undefined;
      if (path === undefined || into === undefined) continue;
      // The board's own map of blocks (or connectors) names those added or taken away; an item's
      // own map (or its text) names that item.
      if (path.length === 1 && change.type === "map") {
        for (const id of Object.keys(change.updated)) into.add(id);
      } else if (typeof path[1] === "string") {
        into.add(path[1]);
      }
    }
    return changed;
  }

  /**
   * Reads everything again, noting the document's version and its `committed` operations as the
   * last look.
   */
  #rebuildAt(committed: number): void {
    this.#seen = this.#document.oplogFrontiers();
    this.#seenOperations = committed;
    this.#rebuild();
  }

  /**
   * Reads every block's place and every connector's ends again.
   */
  #rebuild(): void {
    this.#places.clear();
    this.#cells.clear();
    this.#large.clear();
    this.#ends.clear();
    this.#order.clear();
    this.#touched.blocks.clear();
    this.#touched.connectors.clear();
    for (const id of this.#blocks.keys()) this.#put(id, this.#blocks.get(id));
    for (const id of this.#connectors.keys()) this.#putConnector(id, this.#connectors.get(id));
  }

  /**
   * Indexes block `id` as its map now reads, or takes it out when it is gone or unreadable.
   */
  #put(id: string, value: unknown): void {
    this.#take(id);
    if (!ITEM_ID.test(id)) return;
    const place = placeOf(value, this.#boxes.of(id));
    if (place !== undefined) this.#index(id, place);
  }

  /**
   * Indexes block `id` at `place`, which it is not indexed at yet.
   */
  #index(id: string, place: Place): void {
    this.#places.set(id, place);
    this.#order.put({ id, item: "block", z: place.z }, bandOf(place.kind));
    const cells = cellsOf(place.rect);
    if (cells === null || cells.length > MAX_CELLS_PER_BLOCK) {
      this.#large.add(id);
      return;
    }
    for (const cell of cells) {
      const listed = this.#cells.get(cell);
      if (listed === undefined) this.#cells.set(cell, new Set([id]));
      else listed.add(id);
    }
  }

  /**
   * Indexes connector `id` as its map now reads, or takes it out when it is gone or unreadable.
   */
  #putConnector(id: string, value: unknown): void {
    const ends = ITEM_ID.test(id) ? endsOf(value) : undefined;
    if (ends === undefined || !(value instanceof LoroMap)) {
      this.#ends.delete(id);
      this.#order.remove("connector", id);
      return;
    }
    this.#ends.set(id, ends);
    this.#order.put({ id, item: "connector", z: keyOf(value.get("z")) }, CARD_BAND);
  }

  /**
   * Takes block `id` out of the index.
   */
  #take(id: string): void {
    const place = this.#places.get(id);
    if (place === undefined) return;
    this.#places.delete(id);
    this.#order.remove("block", id);
    this.#large.delete(id);
    for (const cell of cellsOf(place.rect) ?? []) {
      const listed = this.#cells.get(cell);
      listed?.delete(id);
      if (listed?.size === 0) this.#cells.delete(cell);
    }
  }
}

/**
 * The cells a rectangle covers, or null when it covers too many to list.
 */
function cellsOf(rect: PlaceRect): string[] | null {
  const left = Math.floor(rect.x / PLACE_CELL);
  const top = Math.floor(rect.y / PLACE_CELL);
  const right = Math.floor((rect.x + rect.w) / PLACE_CELL);
  const bottom = Math.floor((rect.y + rect.h) / PLACE_CELL);
  const count = (right - left + 1) * (bottom - top + 1);
  if (!(count >= 1) || count > MAX_CELLS_PER_BLOCK * 4) return null;
  const cells: string[] = [];
  for (let column = left; column <= right; column++) {
    for (let row = top; row <= bottom; row++) cells.push(`${column},${row}`);
  }
  return cells;
}

/**
 * Whether two versions of a document are the same.
 */
function sameFrontiers(first: Frontiers, second: Frontiers): boolean {
  if (first.length !== second.length) return false;
  return first.every((point, index) => {
    const other = second[index];
    return other !== undefined && point.peer === other.peer && point.counter === other.counter;
  });
}
