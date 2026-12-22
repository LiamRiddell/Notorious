/**
 * @module
 * What the content benchmark (`benchmarks/content.ts`, #1661) measures, built on the pinned Loro:
 * today's board, with a table inline as flat keys on its block (ADR-0331, the old layout); the
 * board index of vault format 3, its boxes in a `boxes` root (ADR-0414 §1); and the asset registry
 * of one root map per asset with flat fields (ADR-0404 §3). The dataset document is
 * `contentDataset.ts`. Every builder takes a seeded random, so two runs build the same documents.
 */
import { LoroDoc, LoroMap, LoroText } from "loro-crdt";
import { ArgumentOutOfRangeError } from "@notorious/validation/errors";

/**
 * A number from 0 up to 1, from a seeded generator such as `seededRandom` of `@notorious/model`.
 */
export type Random = () => number;

const WORDS = [
  "plan",
  "budget",
  "launch",
  "review",
  "agent",
  "board",
  "table",
  "design",
  "ship",
  "alpha",
  "metric",
  "growth",
  "risk",
  "owner",
  "status",
  "deadline",
] as const;

/**
 * The id of the table block on a board this file builds.
 */
export const TABLE_BLOCK = "table0000";

/**
 * `count` words picked with `random`, joined by spaces.
 */
export function words(random: Random, count: number): string {
  const picked: string[] = [];
  for (let index = 0; index < count; index++) {
    picked.push(WORDS[Math.floor(random() * WORDS.length)] ?? "plan");
  }
  return picked.join(" ");
}

/**
 * The id of row `index`: `R` and the index in base 36, eight places wide, so ids sort in order.
 */
export function rowId(index: number): string {
  return `R${index.toString(36).padStart(8, "0")}`;
}

/**
 * The id of column `index`.
 */
export function columnId(index: number): string {
  return `c${index}`;
}

/**
 * The id of asset `index`, shaped like a vault id: 26 characters.
 */
export function assetId(index: number): string {
  return `01JB8Q${index.toString(36).toUpperCase().padStart(20, "0")}`;
}

/**
 * Refuses a count that is not a whole number from `minimum` up, naming it by `what`.
 */
export function checkCount(value: number, minimum: number, what: string): void {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new ArgumentOutOfRangeError({
      message: `${what} must be a whole number of at least ${minimum}`,
      context: { argument: what },
    });
  }
}

/**
 * Adds one block as today's board keeps it: a map of plain keys and a text body.
 */
function addBlock(blocks: LoroMap, id: string, kind: string, random: Random): LoroMap {
  const block = blocks.setContainer(id, new LoroMap());
  block.set("kind", kind);
  block.set("x", Math.floor(random() * 20_000));
  block.set("y", Math.floor(random() * 20_000));
  block.set("w", 200);
  block.set("h", 120);
  block.set("z", id);
  block.set("style.fill", "yellow");
  const body = block.setContainer("text", new LoroText());
  if (kind !== "table") body.insert(0, words(random, 12));
  return block;
}

/**
 * A board of `blocks` stickies and notes, committed 50 blocks at a time as edits arrive.
 */
export function buildBoard(blocks: number, random: Random): LoroDoc {
  checkCount(blocks, 0, "blocks");
  const document = new LoroDoc();
  document.setPeerId(1n);
  document.getMap("meta").set("schema", 1);
  const map = document.getMap("blocks");
  for (let index = 0; index < blocks; index++) {
    const id = `b${index.toString(36).padStart(8, "0")}`;
    addBlock(map, id, index % 3 === 0 ? "sticky" : "note", random);
    if ((index + 1) % 50 === 0) document.commit();
  }
  document.commit();
  return document;
}

/**
 * The size of a table or a dataset.
 */
export interface TableShape {
  readonly rows: number;
  readonly columns: number;
}

/**
 * The value of one cell: a number in every fourth column from the second, two words elsewhere.
 */
function cellValue(column: number, random: Random): string {
  return column % 4 === 1 ? String(Math.floor(random() * 10_000)) : words(random, 2);
}

/**
 * Adds a table block holding its table inline, as the tables plugin keeps one today (ADR-0331):
 * `table.c.<column>` for a column, `table.r.<row>` for a row's order key and
 * `table.v.<row>.<column>` for a cell, all on the block's own map.
 */
export function writeInlineTable(document: LoroDoc, shape: TableShape, random: Random): void {
  checkCount(shape.rows, 0, "rows");
  checkCount(shape.columns, 0, "columns");
  const block = addBlock(document.getMap("blocks"), TABLE_BLOCK, "table", random);
  for (let column = 0; column < shape.columns; column++) {
    block.set(`table.c.${columnId(column)}`, { name: `Field ${column}`, type: "text" });
  }
  for (let row = 0; row < shape.rows; row++) {
    const id = rowId(row);
    block.set(`table.r.${id}`, `k${id}`);
    for (let column = 0; column < shape.columns; column++) {
      block.set(`table.v.${id}.${columnId(column)}`, cellValue(column, random));
    }
    if ((row + 1) % 100 === 0) document.commit();
  }
  document.commit();
}

/**
 * The board index of ADR-0414 §1: `blocks` without their boxes, and `boxes`, holding for each
 * block `<id>` its `[x, y]` and `<id>.s` its `[w, h]`, the only place a box is stored. Committed
 * 50 blocks at a time as edits arrive.
 */
export function buildIndex(blocks: number, random: Random): LoroDoc {
  checkCount(blocks, 0, "blocks");
  const document = new LoroDoc();
  document.setPeerId(1n);
  document.getMap("meta").set("schema", 1);
  for (let index = 0; index < blocks; index++) {
    const id = `b${index.toString(36).padStart(8, "0")}`;
    addIndexedBlock(document, id, index % 3 === 0 ? "sticky" : "note", random);
    if ((index + 1) % 50 === 0) document.commit();
  }
  document.commit();
  return document;
}

/**
 * Adds one block to an index: its box in `boxes` and the rest on its map.
 */
function addIndexedBlock(document: LoroDoc, id: string, kind: string, random: Random): LoroMap {
  const boxes = document.getMap("boxes");
  boxes.set(id, [Math.floor(random() * 20_000), Math.floor(random() * 20_000)]);
  boxes.set(`${id}.s`, [200, 120]);
  const block = document.getMap("blocks").setContainer(id, new LoroMap());
  block.set("kind", kind);
  block.set("z", id);
  block.set("style.fill", "yellow");
  const body = block.setContainer("text", new LoroText());
  if (kind !== "table") body.insert(0, words(random, 12));
  return block;
}

/**
 * Adds a table block to an index that points at a content document, `content: { asset }`,
 * written whole (ADR-0404 §2).
 */
export function writeIndexPointer(document: LoroDoc, asset: string, random: Random): void {
  addIndexedBlock(document, TABLE_BLOCK, "table", random).set("content", { asset });
  document.commit();
}

/**
 * The part of the board a view shows, in board units.
 */
export interface View {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * A 1,920 by 1,080 view at 100% in the middle of the 20,000 by 20,000 area the builders fill.
 */
export const MIDDLE_VIEW: View = { x: 9_040, y: 9_460, w: 1_920, h: 1_080 };

/**
 * Two board numbers read from a box value, or null when it does not read as two finite numbers.
 */
function pairOf(value: unknown): readonly [number, number] | null {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const [first, second]: unknown[] = value;
  if (typeof first !== "number" || typeof second !== "number") return null;
  return Number.isFinite(first) && Number.isFinite(second) ? [first, second] : null;
}

/**
 * The ids of the blocks whose box meets `view`, from the index's `boxes` read once. A box that
 * does not read leaves its block out, never rewritten by the read (ADR-0414 §1).
 */
export function blocksInView(document: LoroDoc, view: View): string[] {
  // Read as the map's entries, never as a plain object, so a block named like a prototype key
  // stays a key.
  const boxes = new Map(document.getMap("boxes").entries());
  const inView: string[] = [];
  for (const [id, corner] of boxes) {
    if (id.endsWith(".s")) continue;
    const at = pairOf(corner);
    const size = pairOf(boxes.get(`${id}.s`));
    if (at === null || size === null) continue;
    const meets = at[0] < view.x + view.w && at[0] + size[0] > view.x &&
      at[1] < view.y + view.h && at[1] + size[1] > view.y;
    if (meets) inView.push(id);
  }
  return inView;
}

/**
 * The index's first paint: `boxes` read once, culled to `view`, and only the view's blocks read.
 * Returns how many blocks were read.
 */
export function firstPaint(document: LoroDoc, view: View): number {
  const blocks = document.getMap("blocks");
  let read = 0;
  for (const id of blocksInView(document, view)) {
    const block = blocks.get(id);
    if (block instanceof LoroMap) {
      block.toJSON();
      read++;
    }
  }
  return read;
}

/**
 * The ids of the first `count` rows in view order: by order key, then by id. An order key that
 * is not text sorts last, so a forged order cannot put a row ahead.
 */
function firstInOrder(entries: readonly [string, unknown][], count: number): string[] {
  const keyed = entries.map(([id, order]) =>
    [id, typeof order === "string" ? order : null] as const
  );
  keyed.sort(([leftId, left], [rightId, right]) => {
    if (left !== right) {
      if (left === null) return 1;
      if (right === null) return -1;
      return left < right ? -1 : 1;
    }
    return leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
  });
  return keyed.slice(0, count).map(([id]) => id);
}

/**
 * Reads the first `count` rows of the table held inline on a board's table block in view order,
 * as today's layout must: the block's keys are listed whole and sorted to find the rows.
 */
export function inlineFirstRows(document: LoroDoc, count: number, columns: number): number {
  const block = document.getMap("blocks").get(TABLE_BLOCK);
  if (!(block instanceof LoroMap)) return 0;
  const rows: [string, unknown][] = [];
  for (const [key, value] of block.entries()) {
    if (key.startsWith("table.r.")) rows.push([key.slice("table.r.".length), value]);
  }
  let read = 0;
  for (const id of firstInOrder(rows, count)) {
    for (let column = 0; column < columns; column++) {
      if (block.get(`table.v.${id}.${columnId(column)}`) !== undefined) read++;
    }
  }
  return read;
}

/**
 * The snapshots of `count` small documents of `blocksEach` blocks each, as one document per
 * block group would keep them.
 */
export function smallDocuments(count: number, blocksEach: number, random: Random): Uint8Array[] {
  checkCount(count, 0, "count");
  checkCount(blocksEach, 0, "blocksEach");
  const snapshots: Uint8Array[] = [];
  for (let index = 0; index < count; index++) {
    const document = new LoroDoc();
    const map = document.getMap("blocks");
    for (let block = 0; block < blocksEach; block++) addBlock(map, `b${block}`, "note", random);
    document.commit();
    snapshots.push(document.export({ mode: "snapshot" }));
    document.free();
  }
  return snapshots;
}

/**
 * The snapshot of one document holding the same blocks as `smallDocuments`, as `count` root maps
 * (`part<n>`), one for each would-be document.
 */
export function oneDocumentWithRoots(
  count: number,
  blocksEach: number,
  random: Random,
): Uint8Array {
  checkCount(count, 0, "count");
  checkCount(blocksEach, 0, "blocksEach");
  const document = new LoroDoc();
  for (let index = 0; index < count; index++) {
    const map = document.getMap(`part${index}`);
    for (let block = 0; block < blocksEach; block++) addBlock(map, `b${block}`, "note", random);
    document.commit();
  }
  const snapshot = document.export({ mode: "snapshot" });
  document.free();
  return snapshot;
}

/**
 * The flat fields of an asset registry entry (ADR-0404 §3), the named keys a reader asks for.
 */
export const ASSET_FIELDS = [
  "kind",
  "type",
  "blob",
  "bytes",
  "label",
  "addedBy",
  "trashed",
] as const;

/**
 * The root map that holds asset `id` in the registry.
 */
export function assetRoot(id: string): string {
  return `asset:${id}`;
}

/**
 * An asset registry of `assets` entries, each a root map of the flat fields of ADR-0404 §3.
 */
export function buildRegistry(assets: number, random: Random): LoroDoc {
  checkCount(assets, 0, "assets");
  const document = new LoroDoc();
  document.setPeerId(1n);
  for (let index = 0; index < assets; index++) {
    const entry = document.getMap(assetRoot(assetId(index)));
    entry.set("kind", index % 10 === 0 ? "document" : "file");
    entry.set("type", "text/markdown");
    entry.set("blob", Math.floor(random() * 2 ** 32).toString(16).padStart(8, "0").repeat(8));
    entry.set("bytes", Math.floor(random() * 1_000_000));
    entry.set("label", assetId(index + 1_000_000));
    entry.set("addedBy", "01JB8Q0000000000000DEVICE1");
    entry.set("trashed", false);
    if ((index + 1) % 100 === 0) document.commit();
  }
  document.commit();
  return document;
}

/**
 * How one registry entry is flooded: how many keys a hostile replica adds to it, and the bytes of
 * the one long value it adds.
 */
export interface Flood {
  readonly asset: string;
  readonly keys: number;
  readonly valueBytes: number;
}

/**
 * The registry of `snapshot` after a hostile replica flooded one entry with `flood.keys` keys and
 * one value of `flood.valueBytes` bytes under a key no reader asks for, as an honest device holds
 * it once the change arrived.
 */
export function floodEntry(snapshot: Uint8Array, flood: Flood): Uint8Array {
  checkCount(flood.keys, 0, "keys");
  checkCount(flood.valueBytes, 0, "valueBytes");
  const hostile = new LoroDoc();
  hostile.setPeerId(66n);
  hostile.import(snapshot);
  const entry = hostile.getMap(assetRoot(flood.asset));
  for (let index = 0; index < flood.keys; index++) entry.set(`ref.${index}`, index);
  entry.set("note", "x".repeat(flood.valueBytes));
  hostile.commit();
  const flooded = hostile.export({ mode: "snapshot" });
  hostile.free();
  return flooded;
}

/**
 * Reads the named fields of each asset in `ids` with `get`, never a whole entry, as the person's
 * lane reads the registry (ADR-0404 §3). Returns the values read, by asset.
 */
export function readAssets(
  document: LoroDoc,
  ids: readonly string[],
): Map<string, Record<string, unknown>> {
  const read = new Map<string, Record<string, unknown>>();
  for (const id of ids) {
    const entry = document.getMap(assetRoot(id));
    const fields: Record<string, unknown> = {};
    for (const field of ASSET_FIELDS) fields[field] = entry.get(field);
    read.set(id, fields);
  }
  return read;
}
