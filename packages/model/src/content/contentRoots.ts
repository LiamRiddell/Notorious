/**
 * @module
 * How a content document's roots sit in the CRDT (ADR-0404 §2, ADR-0406 §3, #1662). Only the model,
 * the CRDT's adapter, reads this; a plugin sees its roots through a `PlanDocument`.
 *
 * - A map or pointer root is one Loro map of flat keys to plain values.
 * - A text root is one Loro text.
 * - A list root is a map of items by id (`<root>`) and a movable list of ids (`<root>.order`). Two
 *   devices that make one item (a step's deterministic id) write one key; an id the order holds
 *   twice is read at its first place, and an item the order lacks is read last, by id, so every
 *   replica reads one order.
 * - A tree root is a list root with a map of parents (`<root>.parent`); an item whose parent is
 *   gone, or whose parents lead back to it after concurrent moves, is read at the top.
 * - A bucketed map root is up to `N` Loro maps `<root>:<n>` (ADR-0414 §2, ADR-0438): a key goes
 *   to the bucket its prefix (the part before its first `.`) names when the prefix starts with a
 *   number and a `-` (`<n>-<id>`, chosen by the plugin as it makes the row, so each row sits in a
 *   small bucket of its own and a window reads only the buckets of its rows), and otherwise to
 *   `hash(prefix) mod N`. `N` is recorded once in the envelope (`b.<root>`), so a key never moves.
 *
 * No root holds a child container, so two writers never create one under one key.
 */
import type { LoroDoc, LoroMap, LoroMovableList } from "loro-crdt";
import {
  type BucketsRoot,
  CONTENT_CAPS,
  type ContentRoot,
  type PlanEntry,
} from "@notorious/plugins";

/**
 * The movable list of a list or tree root's ids.
 */
export function orderOf(loro: LoroDoc, root: string): LoroMovableList {
  return loro.getMovableList(`${root}.order`);
}

/**
 * The map of a tree root's parents.
 */
export function parentsOf(loro: LoroDoc, root: string): LoroMap {
  return loro.getMap(`${root}.parent`);
}

/**
 * A list or tree root's ids in their order: each once, at its first place, then the items the
 * order lacks, by id.
 */
export function orderedIds(loro: LoroDoc, root: string): string[] {
  // The item keys are read once into a set: one bulk read instead of a lookup per id, which
  // halves reading the rows of a 50,000-row list (ADR-0437).
  const items = new Set(loro.getMap(root).keys());
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const id of orderOf(loro, root).toJSON()) {
    if (typeof id !== "string" || seen.has(id) || !items.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  if (ids.length === items.size) return ids;
  const lacking = [...items].filter((id) => !seen.has(id)).sort();
  return [...ids, ...lacking];
}

/**
 * The parent a tree's item is read under: its stored parent when that is an item whose own
 * parents never lead back to it, otherwise the top (`null`).
 */
export function readParent(loro: LoroDoc, root: string, id: string): string | null {
  const items = loro.getMap(root);
  const parents = parentsOf(loro, root);
  const visited = new Set<string>([id]);
  let current: unknown = parents.get(id);
  while (typeof current === "string") {
    if (visited.has(current) || items.get(current) === undefined) return null;
    visited.add(current);
    current = parents.get(current);
  }
  const stored = parents.get(id);
  return typeof stored === "string" ? stored : null;
}

/**
 * A tree's items depth first: each item's children in the order's order, the top first.
 */
export function treeEntries(loro: LoroDoc, root: string): PlanEntry[] {
  const items = loro.getMap(root);
  const children = new Map<string | null, string[]>();
  for (const id of orderedIds(loro, root)) {
    const parent = readParent(loro, root, id);
    children.set(parent, [...(children.get(parent) ?? []), id]);
  }
  // Walked with a stack of its own, so a tree as deep as it may be never runs out of stack.
  const entries: PlanEntry[] = [];
  const stack = [...(children.get(null) ?? [])].reverse();
  while (stack.length > 0) {
    const id = stack.pop();
    if (id === undefined) break;
    entries.push({ key: id, value: items.get(id), parent: readParent(loro, root, id) });
    stack.push(...[...(children.get(id) ?? [])].reverse());
  }
  return entries;
}

/**
 * The envelope's key that records a bucketed root's count.
 */
export function bucketCountKey(root: string): string {
  return `b.${root}`;
}

/**
 * The FNV-1a hash of `text`'s UTF-16 code units: the same on every device and every run.
 */
export function bucketHash(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193) >>> 0;
  }
  return hash;
}

/**
 * The part of a key its bucket is chosen by: up to its first `.`, or the whole key.
 */
export function bucketPrefix(key: string): string {
  const dot = key.indexOf(".");
  return dot < 0 ? key : key.slice(0, dot);
}

/**
 * How many buckets `root` spreads over in this document: the count the envelope recorded, or the
 * declared count while none is recorded.
 */
export function bucketCount(loro: LoroDoc, root: string, declared: BucketsRoot): number {
  const recorded: unknown = loro.getMap("meta").get(bucketCountKey(root));
  const valid = typeof recorded === "number" && Number.isSafeInteger(recorded) &&
    recorded >= 1 && recorded <= CONTENT_CAPS.buckets;
  return valid ? recorded : declared.buckets;
}

/**
 * The Loro map of bucket `index` of `root`.
 */
export function bucketMap(loro: LoroDoc, root: string, index: number): LoroMap {
  return loro.getMap(`${root}:${index}`);
}

/**
 * The form of a prefix that names its own bucket: a number of at most six digits, then `-`.
 */
const NUMBERED_PREFIX = /^([0-9]{1,6})-/;

/**
 * The bucket a key's prefix goes to among `count`: the number it starts with, or its hash.
 */
export function bucketNumber(prefix: string, count: number): number {
  const numbered = NUMBERED_PREFIX.exec(prefix);
  return (numbered === null ? bucketHash(prefix) : Number(numbered[1])) % count;
}

/**
 * The bucket `key` of `root` lives in.
 */
export function bucketOf(loro: LoroDoc, root: string, declared: BucketsRoot, key: string): LoroMap {
  return bucketMap(loro, root, bucketNumber(bucketPrefix(key), bucketCount(loro, root, declared)));
}

/**
 * A reader of one bucketed root's keys that looks a bucket's map up once, and only when a key in
 * it is read, so a window of rows never touches the buckets of rows it does not read.
 */
export function bucketReader(
  loro: LoroDoc,
  root: string,
  declared: BucketsRoot,
): (key: string) => unknown {
  const count = bucketCount(loro, root, declared);
  const maps = new Map<number, LoroMap>();
  return (key) => {
    const number = bucketNumber(bucketPrefix(key), count);
    let map = maps.get(number);
    if (map === undefined) {
      map = bucketMap(loro, root, number);
      maps.set(number, map);
    }
    return map.get(key);
  };
}

/**
 * How many keys a bucketed root holds across its buckets.
 */
export function bucketedSize(loro: LoroDoc, root: string, declared: BucketsRoot): number {
  let size = 0;
  const count = bucketCount(loro, root, declared);
  for (let index = 0; index < count; index++) size += bucketMap(loro, root, index).size;
  return size;
}

/**
 * A root's entries in their order: a map's keys sorted, a list's items in order, a tree's depth
 * first. A text has none.
 */
export function rootEntries(loro: LoroDoc, name: string, root: ContentRoot): PlanEntry[] {
  if (root.kind === "text") return [];
  if (root.kind === "tree") return treeEntries(loro, name);
  if (root.kind === "buckets") {
    const entries: PlanEntry[] = [];
    const count = bucketCount(loro, name, root);
    for (let index = 0; index < count; index++) {
      const map = bucketMap(loro, name, index);
      for (const key of map.keys()) entries.push({ key, value: map.get(key) });
    }
    return entries.sort((
      left,
      right,
    ) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0));
  }
  const map = loro.getMap(name);
  const keys = root.kind === "list" ? orderedIds(loro, name) : map.keys().sort();
  return keys.map((key) => ({ key, value: map.get(key) }));
}
