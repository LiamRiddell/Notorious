/**
 * @module
 * The stacking order of a board (#187, ADR-0070): which item draws over which, the same for every
 * person, every agent and after every reload. Items stack in two bands: every frame in the lower
 * band, and every other block and every connector in the upper band, above all frames (the
 * reference whiteboard's rule). Within a band an item's place is its stored key `z`, ties broken by
 * id, so two replicas that made the same key concurrently still agree. A frame inside another
 * always draws above the frame that holds it, whatever their keys.
 *
 * `StackOrder` keeps each band sorted, so the top and the bottom of a band are read at once and
 * one item that changes is put back by binary search rather than by sorting the band again. It
 * holds no CRDT: the board's index feeds it, and the canvas and the story harness use it too.
 *
 * ```mermaid
 * flowchart TB
 *   ITEM["A block or connector: kind, z, id"] --> BAND{"A frame?"}
 *   BAND -->|"yes"| LOWER["Lower band: frames, inner frames above outer"]
 *   BAND -->|"no"| UPPER["Upper band: cards and connectors"]
 *   LOWER & UPPER --> SORT["Sorted by z, then id"]
 * ```
 */
import type { StackedItem } from "@notorious/protocol";
import { blockDefinition } from "./registry.ts";
import type { KeyedItem } from "./stackKeys.ts";

/**
 * A band of the stacking order: 0 for frames, 1 for every other block and every connector.
 */
export type StackBand = 0 | 1;

/**
 * The band frames draw in.
 */
export const FRAME_BAND: StackBand = 0;

/**
 * The band every other block and every connector draws in, above every frame.
 */
export const CARD_BAND: StackBand = 1;

/**
 * The band a block of `kind` stacks in: a container's kind (a frame) in the lower band, every
 * other kind, one this build does not know included, in the upper band.
 */
export function bandOf(kind: unknown): StackBand {
  return blockDefinition(kind)?.layer === "container" ? FRAME_BAND : CARD_BAND;
}

/**
 * Which of two items of one band stacks lower: the lower key, then the lower id, then a block
 * under a connector with the same id. An empty key (one missing or malformed) is below every key.
 */
export function compareStack(left: KeyedItem, right: KeyedItem): number {
  if (left.z !== right.z) return left.z < right.z ? -1 : 1;
  if (left.id !== right.id) return left.id < right.id ? -1 : 1;
  if (left.item === right.item) return 0;
  return left.item === "block" ? -1 : 1;
}

/**
 * Where in `sorted` an item goes: the index of the first entry stacking above it.
 */
export function insertionPoint(sorted: readonly KeyedItem[], entry: KeyedItem): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const at = sorted[middle];
    if (at !== undefined && compareStack(at, entry) <= 0) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * The lookup key of an item, so a block and a connector with one id stay apart.
 */
function slotOf(item: StackedItem, id: string): string {
  return `${item}:${id}`;
}

/**
 * Where one item sits: its band and its entry.
 */
export interface StackPlace {
  readonly band: StackBand;
  readonly entry: KeyedItem;
}

/**
 * The two bands of a board, each kept sorted.
 */
export class StackOrder {
  readonly #bands: readonly [KeyedItem[], KeyedItem[]] = [[], []];
  readonly #places = new Map<string, StackPlace>();

  /**
   * How many items are stacked.
   */
  get size(): number {
    return this.#places.size;
  }

  /**
   * Puts an item in a band at its key, or moves it there when it was stacked before.
   */
  put(entry: KeyedItem, band: StackBand): void {
    const slot = slotOf(entry.item, entry.id);
    const known = this.#places.get(slot);
    if (known !== undefined) {
      if (known.band === band && known.entry.z === entry.z) return;
      this.remove(entry.item, entry.id);
    }
    const sorted = this.#bands[band];
    sorted.splice(insertionPoint(sorted, entry), 0, entry);
    this.#places.set(slot, { band, entry });
  }

  /**
   * Takes an item out.
   */
  remove(item: StackedItem, id: string): void {
    const slot = slotOf(item, id);
    const known = this.#places.get(slot);
    if (known === undefined) return;
    this.#places.delete(slot);
    const sorted = this.#bands[known.band];
    // The entry sits just before its insertion point, among entries that compare equal to it.
    for (let at = insertionPoint(sorted, known.entry) - 1; at >= 0; at--) {
      const candidate = sorted[at];
      if (candidate === undefined || compareStack(candidate, known.entry) !== 0) break;
      if (candidate.item === item && candidate.id === id) {
        sorted.splice(at, 1);
        return;
      }
    }
  }

  /**
   * Forgets every item.
   */
  clear(): void {
    this.#bands[0].length = 0;
    this.#bands[1].length = 0;
    this.#places.clear();
  }

  /**
   * Where an item sits, or undefined when it is not stacked.
   */
  locate(item: StackedItem, id: string): StackPlace | undefined {
    return this.#places.get(slotOf(item, id));
  }

  /**
   * A band's items, from the bottom up. The list is the order's own: read it, never change it.
   */
  band(band: StackBand): readonly KeyedItem[] {
    return this.#bands[band];
  }

  /**
   * The top item of a band, or undefined for an empty band.
   */
  top(band: StackBand): KeyedItem | undefined {
    return this.#bands[band].at(-1);
  }

  /**
   * The bottom item of a band, or undefined for an empty band.
   */
  bottom(band: StackBand): KeyedItem | undefined {
    return this.#bands[band][0];
  }
}

/**
 * A block as the draw order reads it.
 */
export interface StackedBlock {
  readonly id: string;
  readonly kind: string;
  readonly z: string;
  readonly parent: string | null;
}

/**
 * The ids of `blocks` in the order they draw, the lowest first: layer by layer from the bottom when
 * `rankOf` gives each block's layer's place (ADR-0134), and on each layer the frames, each followed
 * by the frames it holds (so an inner frame draws above its outer one whatever their keys), and
 * frames that are siblings by key; then every other block by key. What the JSON Canvas export
 * writes its nodes in, and what the canvas draws.
 */
export function drawOrder(
  blocks: readonly StackedBlock[],
  rankOf?: (id: string) => number,
): string[] {
  if (rankOf === undefined) return layerOrder(blocks);
  const byRank = new Map<number, StackedBlock[]>();
  for (const block of blocks) {
    const rank = rankOf(block.id);
    const listed = byRank.get(rank) ?? [];
    listed.push(block);
    byRank.set(rank, listed);
  }
  return [...byRank.keys()].sort((first, second) => first - second)
    .flatMap((rank) => layerOrder(byRank.get(rank) ?? []));
}

/**
 * The ids of the blocks of one layer in the order they draw: frames in tree order, then cards by
 * key.
 */
function layerOrder(blocks: readonly StackedBlock[]): string[] {
  const frames = new Map<string, StackedBlock>();
  const cards: KeyedItem[] = [];
  for (const block of blocks) {
    if (bandOf(block.kind) === FRAME_BAND) frames.set(block.id, block);
    else cards.push({ id: block.id, item: "block", z: block.z });
  }
  cards.sort(compareStack);
  return [...frameOrder(frames), ...cards.map((card) => card.id)];
}

/**
 * Frames in tree order: the outermost by key, each followed by the frames inside it by key.
 */
export function frameOrder(frames: ReadonlyMap<string, StackedBlock>): string[] {
  const children = new Map<string | null, KeyedItem[]>();
  for (const frame of frames.values()) {
    // A frame whose parent is no frame here is an outermost one.
    const parent = frame.parent !== null && frames.has(frame.parent) ? frame.parent : null;
    const listed = children.get(parent) ?? [];
    listed.push({ id: frame.id, item: "block", z: frame.z });
    children.set(parent, listed);
  }
  for (const listed of children.values()) listed.sort(compareStack);
  const ordered: string[] = [];
  const seen = new Set<string>();
  // Depth first with a stack of its own, so a deep chain of frames never runs out of calls.
  const pending = [...(children.get(null) ?? [])].reverse();
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (seen.has(next.id)) continue;
    seen.add(next.id);
    ordered.push(next.id);
    pending.push(...[...(children.get(next.id) ?? [])].reverse());
  }
  // Frames on a loop of parents reach no outermost frame: they go last, by key.
  const left = [...frames.values()].filter((frame) => !seen.has(frame.id))
    .map((frame): KeyedItem => ({ id: frame.id, item: "block", z: frame.z }))
    .sort(compareStack);
  return [...ordered, ...left.map((frame) => frame.id)];
}
