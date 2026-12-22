/**
 * @module
 * Every block's box in one root map of the board index, `boxes` (ADR-0414 §1, #1663). For a block
 * `<id>` (an id never holds a `.`), `<id>` is the plain value `[x, y]`, its top left corner in
 * board units within 1,000,000,000 of the origin, and `<id>.s` is `[w, h]`, 1 to 1,000,000 each.
 * Two keys, not one value, because a move made while another writer resizes would lose one of the
 * two in a single value (measured); with two keys both are kept.
 *
 * A move writes `<id>`, a resize `<id>.s` (and `<id>` when its corner moves), and adding or
 * removing a block writes or deletes both in the same change. A value that does not read (not two
 * finite numbers in range) reads as missing and is never rewritten by a read; a key whose block is
 * gone is ignored and swept by the next change that touches that block.
 *
 * First paint reads the whole map once (`readBoxes`, Loro's shallow value) and culls to the view
 * before any block's own map is read.
 *
 * ```mermaid
 * flowchart LR
 *   BOXES["boxes root<br/>id: [x, y], id.s: [w, h]"] -->|"getShallowValue, once"| CULL["cull to the view"]
 *   CULL --> MAPS["read only the view's block maps"]
 *   CULL --> TILES["the rest: tiles from boxes"]
 * ```
 */
import type { LoroDoc, LoroMap } from "loro-crdt";
import { MAX_COORDINATE, MAX_SIZE } from "./limits.ts";

/**
 * The root map of the board index that holds every block's box.
 */
export const BOXES_ROOT = "boxes";

/**
 * What follows a block's id in the key of its size.
 */
export const SIZE_SUFFIX = ".s";

/**
 * A block's top left corner, in board units.
 */
export interface BoxPlace {
  readonly x: number;
  readonly y: number;
}

/**
 * A block's width and height, in board units.
 */
export interface BoxSize {
  readonly w: number;
  readonly h: number;
}

/**
 * A block's box as `boxes` holds it: each half, or null for one that does not read.
 */
export interface StoredBox {
  readonly place: BoxPlace | null;
  readonly size: BoxSize | null;
}

/**
 * Two finite numbers each within `low` and `high`, from a stored plain value, or null.
 */
function pairOf(value: unknown, low: number, high: number): readonly [number, number] | null {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const [first, second]: unknown[] = value;
  const fits = (side: unknown): side is number =>
    typeof side === "number" && Number.isFinite(side) && side >= low && side <= high;
  return fits(first) && fits(second) ? [first, second] : null;
}

/**
 * A stored `[x, y]`, or null when it is not two finite numbers within the coordinate limit.
 */
export function readPlace(value: unknown): BoxPlace | null {
  const pair = pairOf(value, -MAX_COORDINATE, MAX_COORDINATE);
  return pair === null ? null : { x: pair[0], y: pair[1] };
}

/**
 * A stored `[w, h]`, or null when it is not two finite numbers from 1 to the size limit.
 */
export function readSize(value: unknown): BoxSize | null {
  const pair = pairOf(value, 1, MAX_SIZE);
  return pair === null ? null : { w: pair[0], h: pair[1] };
}

/**
 * Whether `id` can name a box: a block id holds no `.`, so its size key never collides with
 * another block's place key.
 */
export function isBoxId(id: string): boolean {
  return id.length > 0 && !id.includes(".");
}

/**
 * The `boxes` root of a board index, read and written a block at a time.
 */
export class BoardBoxes {
  readonly #map: LoroMap;

  constructor(document: LoroDoc) {
    this.#map = document.getMap(BOXES_ROOT);
  }

  /**
   * Frees the root map's handle now (#1533), not in the runtime's one late batch of finalizers
   * when the board is let go. A read after this takes no map: the boxes read as none.
   */
  free(): void {
    this.#map.free();
  }

  /**
   * Block `id`'s box as stored: each half, or null for a half that does not read.
   */
  of(id: string): StoredBox {
    if (!isBoxId(id)) return { place: null, size: null };
    return { place: readPlace(this.#map.get(id)), size: readSize(this.#map.get(id + SIZE_SUFFIX)) };
  }

  /**
   * Writes block `id`'s corner, whole.
   */
  setPlace(id: string, place: BoxPlace): void {
    this.#map.set(id, [place.x, place.y]);
  }

  /**
   * Writes block `id`'s size, whole.
   */
  setSize(id: string, size: BoxSize): void {
    this.#map.set(id + SIZE_SUFFIX, [size.w, size.h]);
  }

  /**
   * Deletes both of block `id`'s keys.
   */
  remove(id: string): void {
    this.#map.delete(id);
    this.#map.delete(id + SIZE_SUFFIX);
  }
}

/**
 * Every box `boxes` holds, read once as Loro's shallow value: each block id to its box as stored.
 * A key that is not a block's place or size, a half that does not read, and a key a plain object
 * cannot hold as its own (a prototype name) are left out, so a hostile key never reads as a box.
 */
export function readBoxes(document: LoroDoc): Map<string, StoredBox> {
  const root = document.getMap(BOXES_ROOT);
  const shallow: unknown = root.getShallowValue();
  // The handle goes back as soon as its value is read (#1533).
  root.free();
  const boxes = new Map<string, { place: BoxPlace | null; size: BoxSize | null }>();
  if (typeof shallow !== "object" || shallow === null) return boxes;
  for (const [key, value] of Object.entries(shallow)) {
    const sized = key.endsWith(SIZE_SUFFIX);
    const id = sized ? key.slice(0, -SIZE_SUFFIX.length) : key;
    if (!isBoxId(id)) continue;
    const box = boxes.get(id) ?? { place: null, size: null };
    if (sized) box.size = readSize(value);
    else box.place = readPlace(value);
    boxes.set(id, box);
  }
  return boxes;
}

/**
 * The boxes in `boxes` that meet `view`, by id; a box missing either half is left out, to be drawn
 * from its block's full read.
 */
export function boxesInView(
  boxes: ReadonlyMap<string, StoredBox>,
  view: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
): string[] {
  const inView: string[] = [];
  for (const [id, { place, size }] of boxes) {
    if (place === null || size === null) continue;
    const meets = place.x < view.x + view.w && place.x + size.w > view.x &&
      place.y < view.y + view.h && place.y + size.h > view.y;
    if (meets) inView.push(id);
  }
  return inView;
}

/**
 * The block a key of `boxes` is about: the id itself for its place, the id before `.s` for its
 * size, or null for a key that names no block.
 */
export function blockOfBoxKey(key: string): string | null {
  const id = key.endsWith(SIZE_SUFFIX) ? key.slice(0, -SIZE_SUFFIX.length) : key;
  return isBoxId(id) ? id : null;
}

/**
 * One of a box's four numbers as `boxes` holds it, for a field of `BLOCK_FIELDS`, or undefined for
 * another field or a half that does not read.
 */
export function boxField(box: StoredBox, field: string): number | undefined {
  if (field === "x" || field === "y") return box.place?.[field];
  if (field === "w" || field === "h") return box.size?.[field];
  return undefined;
}
