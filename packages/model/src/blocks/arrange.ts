/**
 * @module
 * Arranging items in the stacking order (#187, #191, ADR-0070): the keys `board.block.arrange`
 * writes to bring items to the front, send them to the back, or step them forward or backward.
 * It holds no CRDT, so the board actor plans with it over the board, and the page and the story
 * harness ask it whether an arrange would move anything (a menu row dims when it would not).
 *
 * The rules, applied within each band on its own:
 *
 * 1. Front and back put the items above the top (or under the bottom) of their band, keeping their
 *    order among themselves. Items already there move nothing.
 * 2. Forward finds the lowest item of the band above the highest one arranged whose rectangle
 *    overlaps any arranged item, and puts the items, in their order, directly above it (the
 *    reference whiteboard: "in front of the object directly in front of it"). With no such item
 *    nothing moves. Backward is the same, downwards.
 * 3. Only the items' keys change, and the neighbors' keys only when no key fits between two of
 *    them (placeRun).
 *
 * ```mermaid
 * flowchart TB
 *   ITEMS["Items named"] --> CHECK{"All on the board?<br/>at most 10,000?"}
 *   CHECK -->|"no"| REFUSE["missing, invalid or too_large"]
 *   CHECK -->|"yes"| BANDS["Split by band"]
 *   BANDS --> TARGET{"Front, back,<br/>forward, backward"}
 *   TARGET --> GAP["The gap they go into"]
 *   GAP --> KEYS["placeRun: their keys, neighbors' when needed"]
 *   TARGET -->|"already there, or nothing overlaps"| SAME["No change"]
 * ```
 */
import type { StackedItem } from "@notorious/protocol";
import { type KeyedItem, placeRun } from "./stackKeys.ts";
import {
  compareStack,
  insertionPoint,
  type StackBand,
  StackOrder,
  type StackPlace,
} from "./stackOrder.ts";

/**
 * A rectangle on the board, in board units: the board's `PlaceRect`, described here so the
 * arrange rules hold no CRDT.
 */
export interface PlaceRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * Where an arrange takes items.
 */
export const ARRANGE_TARGETS = Object.freeze(["front", "back", "forward", "backward"] as const);

/**
 * Where an arrange takes items.
 */
export type ArrangeTarget = (typeof ARRANGE_TARGETS)[number];

/**
 * The most items one arrange moves.
 */
export const MAX_ARRANGED = 10_000;

/**
 * An item named by what it is and its id.
 */
export interface StackedRef {
  readonly item: StackedItem;
  readonly id: string;
}

/**
 * What an arrange reads: each band sorted from the bottom, where each item sits, each item's
 * rectangle, and the items overlapping some rectangles.
 */
export interface ArrangeSource {
  band(band: StackBand): readonly KeyedItem[];
  locate(item: StackedItem, id: string): StackPlace | undefined;
  rectOf(item: StackedItem, id: string): PlaceRect | undefined;
  /**
   * The items whose rectangle overlaps any of `rects`; it may name some that do not, which the
   * arrange checks again.
   */
  overlapping(rects: readonly PlaceRect[]): Iterable<StackedRef>;
}

/**
 * One key an arrange writes: the item, its key before and its new key.
 */
export interface ArrangeChange {
  readonly item: StackedItem;
  readonly id: string;
  readonly before: string;
  readonly z: string;
}

/**
 * The keys an arrange writes (none when nothing moves), or why it cannot run.
 */
export type ArrangeResult =
  | { readonly ok: true; readonly changes: readonly ArrangeChange[] }
  | {
    readonly ok: false;
    readonly code: "missing" | "invalid" | "too_large";
    readonly message: string;
  };

/**
 * The keys that arrange `blocks` and `connectors` `to` the front, the back, forward or backward,
 * each band on its own; an empty list when nothing would move.
 */
export function planArrange(
  source: ArrangeSource,
  blocks: readonly string[],
  connectors: readonly string[],
  to: ArrangeTarget,
): ArrangeResult {
  const named: StackedRef[] = [
    ...blocks.map((id): StackedRef => ({ item: "block", id })),
    ...connectors.map((id): StackedRef => ({ item: "connector", id })),
  ];
  if (named.length === 0) {
    return { ok: false, code: "invalid", message: "name at least one block or connector" };
  }
  if (named.length > MAX_ARRANGED) {
    return { ok: false, code: "too_large", message: `arrange at most ${MAX_ARRANGED} items` };
  }
  const byBand: [KeyedItem[], KeyedItem[]] = [[], []];
  for (const ref of named) {
    const place = source.locate(ref.item, ref.id);
    if (place === undefined) {
      return { ok: false, code: "missing", message: `no ${ref.item} ${ref.id}` };
    }
    byBand[place.band].push(place.entry);
  }
  const changes = [
    ...arrangeBand(source, 0, byBand[0], to),
    ...arrangeBand(source, 1, byBand[1], to),
  ];
  return { ok: true, changes };
}

/**
 * Whether an arrange of `blocks` and `connectors` `to` would move anything: false when they are
 * already at the front (or back), or when nothing overlapping is above (or below) them. A menu
 * row whose arrange would not move anything is dimmed.
 */
export function arrangeMoves(
  source: ArrangeSource,
  blocks: readonly string[],
  connectors: readonly string[],
  to: ArrangeTarget,
): boolean {
  const planned = planArrange(source, blocks, connectors, to);
  return planned.ok && planned.changes.length > 0;
}

/**
 * The keys that arrange `chosen`, items of one band, `to` where they go.
 */
function arrangeBand(
  source: ArrangeSource,
  band: StackBand,
  chosen: readonly KeyedItem[],
  to: ArrangeTarget,
): ArrangeChange[] {
  if (chosen.length === 0) return [];
  const moving = [...chosen].sort(compareStack);
  const slots = new Set(moving.map((entry) => `${entry.item}:${entry.id}`));
  // The band without the items moving, still sorted: the gap they go into is in it.
  const rest = source.band(band).filter((entry) => !slots.has(`${entry.item}:${entry.id}`));
  const gap = gapFor(source, band, moving, rest, slots, to);
  if (gap === null) return [];
  const placement = placeRun(rest, gap, moving.length);
  if (placement.placed.length !== moving.length) return [];
  const changes: ArrangeChange[] = [];
  moving.forEach((entry, index) => {
    const z = placement.placed[index];
    if (z !== undefined && z !== entry.z) {
      changes.push({ item: entry.item, id: entry.id, before: entry.z, z });
    }
  });
  for (const { entry, z } of placement.neighbors) {
    if (z !== entry.z) changes.push({ item: entry.item, id: entry.id, before: entry.z, z });
  }
  return changes;
}

/**
 * The index in `rest` the moving items go just under, or null when they stay where they are.
 */
function gapFor(
  source: ArrangeSource,
  band: StackBand,
  moving: readonly KeyedItem[],
  rest: readonly KeyedItem[],
  slots: ReadonlySet<string>,
  to: ArrangeTarget,
): number | null {
  const lowest = moving[0];
  const highest = moving.at(-1);
  if (lowest === undefined || highest === undefined || rest.length === 0) return null;
  const restTop = rest.at(-1);
  const restBottom = rest[0];
  switch (to) {
    case "front":
      return restTop !== undefined && compareStack(restTop, lowest) < 0 ? null : rest.length;
    case "back":
      return restBottom !== undefined && compareStack(highest, restBottom) < 0 ? null : 0;
    case "forward": {
      const above = nearestOverlapping(source, band, moving, slots, highest, 1);
      return above === undefined ? null : insertionPoint(rest, above);
    }
    case "backward": {
      const below = nearestOverlapping(source, band, moving, slots, lowest, -1);
      return below === undefined ? null : insertionPoint(rest, below) - 1;
    }
  }
}

/**
 * The item of `band`, not moving, nearest past `from` in `direction` (1 up, -1 down) whose
 * rectangle overlaps any moving item's; undefined when there is none.
 */
function nearestOverlapping(
  source: ArrangeSource,
  band: StackBand,
  moving: readonly KeyedItem[],
  slots: ReadonlySet<string>,
  from: KeyedItem,
  direction: 1 | -1,
): KeyedItem | undefined {
  const rects = moving.flatMap((entry) => {
    const rect = source.rectOf(entry.item, entry.id);
    return rect === undefined ? [] : [rect];
  });
  let nearest: KeyedItem | undefined;
  for (const ref of source.overlapping(rects)) {
    if (slots.has(`${ref.item}:${ref.id}`)) continue;
    const place = source.locate(ref.item, ref.id);
    const rect = source.rectOf(ref.item, ref.id);
    if (place === undefined || place.band !== band || rect === undefined) continue;
    if (compareStack(place.entry, from) * direction <= 0) continue;
    if (!rects.some((other) => overlaps(other, rect))) continue;
    const nearer = nearest === undefined ||
      compareStack(place.entry, nearest) * direction < 0;
    if (nearer) nearest = place.entry;
  }
  return nearest;
}

/**
 * Whether two rectangles cover some of the same area. Cards that only touch along an edge do not;
 * a connector's rectangle can be flat (a level line), and a flat side counts where it crosses.
 */
function overlaps(first: PlaceRect, second: PlaceRect): boolean {
  return spansMeet(first.x, first.w, second.x, second.w) &&
    spansMeet(first.y, first.h, second.y, second.h);
}

/**
 * Whether two spans on one axis meet: by some length when both have one, or at a point when
 * either is flat.
 */
function spansMeet(
  start: number,
  length: number,
  otherStart: number,
  otherLength: number,
): boolean {
  if (length > 0 && otherLength > 0) {
    return start < otherStart + otherLength && otherStart < start + length;
  }
  return start <= otherStart + otherLength && otherStart <= start + length;
}

/**
 * One item as a plain arrange source holds it: what it is, its band, its key and its rectangle.
 */
export interface PlainStackItem {
  readonly item: StackedItem;
  readonly id: string;
  readonly band: StackBand;
  readonly z: string;
  readonly rect: PlaceRect | undefined;
}

/**
 * An arrange source over plain items, as the page and the story harness hold the board: the bands
 * sorted once, and the items overlapping some rectangles found by looking at each item.
 */
export function plainArrangeSource(items: readonly PlainStackItem[]): ArrangeSource {
  const order = new StackOrder();
  const rects = new Map<string, PlaceRect | undefined>();
  for (const item of items) {
    order.put({ id: item.id, item: item.item, z: item.z }, item.band);
    rects.set(`${item.item}:${item.id}`, item.rect);
  }
  return {
    band: (band) => order.band(band),
    locate: (item, id) => order.locate(item, id),
    rectOf: (item, id) => rects.get(`${item}:${id}`),
    overlapping: (wanted) =>
      items.filter((item) =>
        item.rect !== undefined &&
        wanted.some((rect) => item.rect !== undefined && overlaps(rect, item.rect))
      ),
  };
}

/**
 * Where a group's members and the group go (ADR-0126): the changed keys of the members, and the
 * key of each item new to the band, which go directly above them in the order given.
 */
export interface GatheredRun {
  readonly changes: readonly ArrangeChange[];
  readonly added: readonly string[];
}

/**
 * The keys that make `blocks`, items of the cards' band, one run where the topmost of them stands,
 * keeping their order among themselves, with `added` new keys directly above them (a new group's
 * own). Null when a block is not in the cards' band or the
 * band has no room, which keys this file made never leave it.
 */
export function gatherRun(
  source: ArrangeSource,
  blocks: readonly string[],
  added: number,
): GatheredRun | null {
  const moving: KeyedItem[] = [];
  for (const id of blocks) {
    const place = source.locate("block", id);
    if (place === undefined || place.band !== 1) return null;
    moving.push(place.entry);
  }
  moving.sort(compareStack);
  const top = moving.at(-1);
  if (top === undefined) return null;
  const slots = new Set(moving.map((entry) => entry.id));
  const rest = source.band(1).filter((entry) => entry.item !== "block" || !slots.has(entry.id));
  // The run goes where the topmost member is: above every other item under it.
  const placement = placeRun(rest, insertionPoint(rest, top), moving.length + added);
  if (placement.placed.length !== moving.length + added) return null;
  const changes: ArrangeChange[] = [];
  moving.forEach((entry, index) => {
    const z = placement.placed[index];
    if (z !== undefined && z !== entry.z) {
      changes.push({ item: entry.item, id: entry.id, before: entry.z, z });
    }
  });
  for (const { entry, z } of placement.neighbors) {
    if (z !== entry.z) changes.push({ item: entry.item, id: entry.id, before: entry.z, z });
  }
  return { changes, added: placement.placed.slice(moving.length) };
}
