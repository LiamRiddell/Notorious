/**
 * @module
 * A dataset document as ADR-0414 §2 lays one out, for the content benchmark (#1661): `meta` with
 * the core's envelope and the bucket count `N` (`b.cells`), the columns as one key per field, the
 * row order as a `LoroMovableList` of row ids in `order`, and the cells in root maps `cells:<n>`.
 * It follows the tables plugin's layout (ADR-0438 amendment, ADR-0441): a row's id starts with the
 * number of its bucket (`datasetRowId`), `N` is the dataset's 50,000, so each row has a bucket of
 * its own that never changes; a key with no number is placed by its hash, as the core places it.
 * A dataset past the 1,000,000 cells a document holds spans shard documents of its own.
 */
import { LoroDoc, LoroMap } from "loro-crdt";
import { ArgumentError, ArgumentOutOfRangeError } from "@notorious/validation/errors";
import { DATASET_LIMITS, datasetRowId } from "@notorious/plugin-tables/model";
import {
  checkCount,
  columnId,
  type Random,
  rowId,
  TABLE_BLOCK,
  type TableShape,
  words,
} from "./contentData.ts";

/**
 * The buckets a dataset's cells spread over: one a row, the dataset's row limit.
 */
export const DATASET_BUCKETS = DATASET_LIMITS.buckets;

/**
 * The most buckets the core reads a count of from a document's envelope (`CONTENT_CAPS.buckets`).
 */
export const MAX_BUCKETS = 100_000;

/**
 * The envelope's key that records the cells' bucket count, as the core names it.
 */
const BUCKET_COUNT_KEY = "b.cells";

/**
 * The most cells one content document holds; a larger dataset spans shards.
 */
export const MAX_DOCUMENT_CELLS = 1_000_000;

/**
 * How many rows a dataset's writer writes before the next writer takes its turn.
 */
const ROWS_PER_TURN = 200;

/**
 * The first peer id of a dataset's writers; writer `n` is this plus `n`.
 */
const FIRST_WRITER = 100;

/**
 * The id of the dataset's row `index`, numbered by its bucket as the tables plugin makes it.
 */
export function datasetRow(index: number): string {
  return datasetRowId(index, rowId(index));
}

/**
 * The form of a row id that names its own bucket: a number of at most six digits, then `-`.
 */
const NUMBERED_ROW = /^([0-9]{1,6})-/;

/**
 * The bucket of row `row` among `buckets`, as the core places a key (`bucketNumber`): the number
 * its id starts with, modulo the count; an id with no number goes by its 32-bit FNV-1a hash, so
 * every device puts a row in the same bucket.
 */
export function bucketOf(row: string, buckets: number): number {
  checkCount(buckets, 1, "buckets");
  const numbered = NUMBERED_ROW.exec(row);
  if (numbered !== null) return Number(numbered[1]) % buckets;
  let hash = 0x811c9dc5;
  for (let index = 0; index < row.length; index++) {
    hash ^= row.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % buckets;
}

/**
 * The root map that holds bucket `bucket`'s cells.
 */
export function cellsRoot(bucket: number): string {
  return `cells:${bucket}`;
}

/**
 * The key of one cell in its bucket.
 */
export function cellKey(row: string, column: string): string {
  return `${row}.${column}`;
}

/**
 * Sets one cell of a dataset of `buckets` buckets.
 */
export function setCell(
  document: LoroDoc,
  buckets: number,
  cell: { readonly row: string; readonly column: string; readonly value: string },
): void {
  document.getMap(cellsRoot(bucketOf(cell.row, buckets))).set(
    cellKey(cell.row, cell.column),
    cell.value,
  );
}

/**
 * The bucket count a dataset's `meta` records, or null when it does not read as one: a reader
 * then reads no cells rather than guess where they are.
 */
export function datasetBuckets(document: LoroDoc): number | null {
  const buckets = document.getMap("meta").get(BUCKET_COUNT_KEY);
  if (typeof buckets !== "number" || !Number.isSafeInteger(buckets)) return null;
  return buckets >= 1 && buckets <= MAX_BUCKETS ? buckets : null;
}

/**
 * A dataset's size and how many people and agents wrote it.
 */
export interface DatasetShape extends TableShape {
  /**
   * How many writers took turns writing the rows and then made the edits.
   */
  readonly writers: number;
  /**
   * How many single cell edits follow the rows, each a commit of its own.
   */
  readonly edits: number;
}

/**
 * Refuses a shape a content document cannot hold.
 */
function checkShape(shape: DatasetShape): void {
  checkCount(shape.rows, 1, "rows");
  checkCount(shape.columns, 1, "columns");
  checkCount(shape.writers, 1, "writers");
  checkCount(shape.edits, 0, "edits");
  if (shape.rows * shape.columns > MAX_DOCUMENT_CELLS) {
    throw new ArgumentOutOfRangeError({
      message: "a content document holds at most 1,000,000 cells; a larger dataset spans shards",
      context: { rows: shape.rows, columns: shape.columns },
    });
  }
}

/**
 * Writes the envelope and the columns: `meta` with the core's own schema, the grow-only `v.1` and
 * the bucket count, and one key per column field, `<column>.name` and `<column>.type`.
 */
function writeEnvelope(document: LoroDoc, columns: number, buckets: number): void {
  const meta = document.getMap("meta");
  meta.set("core", 1);
  meta.set("v.1", true);
  meta.set(BUCKET_COUNT_KEY, buckets);
  const map = document.getMap("columns");
  for (let column = 0; column < columns; column++) {
    map.set(`${columnId(column)}.name`, `Field ${column}`);
    map.set(`${columnId(column)}.type`, column % 4 === 1 ? "number" : "text");
  }
  document.commit();
}

/**
 * Sets the peer id of `document` to writer `writer`'s.
 */
function writeAs(document: LoroDoc, writer: number): void {
  document.setPeerId(BigInt(FIRST_WRITER + writer));
}

/**
 * The value of one cell: a number in every fourth column from the second, two words elsewhere.
 */
function cellValue(column: number, random: Random): string {
  return column % 4 === 1 ? String(Math.floor(random() * 10_000)) : words(random, 2);
}

/**
 * A dataset document of `shape`, its rows written by the writers in turns of 200, each turn one
 * commit, then `shape.edits` single cell edits (`writeEdits`).
 */
export function buildDataset(shape: DatasetShape, random: Random): LoroDoc {
  checkShape(shape);
  const buckets = DATASET_BUCKETS;
  const document = new LoroDoc();
  writeAs(document, 0);
  writeEnvelope(document, shape.columns, buckets);
  const order = document.getMovableList("order");
  // Each row joins the row order and writes its cells into its bucket; a turn of rows is a commit.
  for (let row = 0; row < shape.rows; row++) {
    if (row % ROWS_PER_TURN === 0) {
      document.commit();
      writeAs(document, Math.floor(row / ROWS_PER_TURN) % shape.writers);
    }
    const id = datasetRow(row);
    order.push(id);
    for (let column = 0; column < shape.columns; column++) {
      setCell(document, buckets, {
        row: id,
        column: columnId(column),
        value: cellValue(column, random),
      });
    }
  }
  document.commit();
  writeEdits(document, shape, random);
  return document;
}

/**
 * Makes `shape.edits` single cell edits, by every writer in turn so no two in a row merge into one
 * change, each a commit of its own.
 */
export function writeEdits(document: LoroDoc, shape: DatasetShape, random: Random): void {
  checkShape(shape);
  const buckets = datasetBuckets(document);
  if (buckets === null) {
    throw new ArgumentError({ message: "the document records no bucket count" });
  }
  for (let edit = 0; edit < shape.edits; edit++) {
    writeAs(document, edit % shape.writers);
    const row = datasetRow(Math.floor(random() * shape.rows));
    const column = columnId(Math.floor(random() * shape.columns));
    setCell(document, buckets, { row, column, value: words(random, 2) });
    document.commit();
  }
}

/**
 * Reads the first `count` rows of a dataset in the view's order, a slice of the row order list
 * read without the rest, and every column of each from its bucket with `get`: what a view draws
 * first. Returns how many cells held a value. An entry of the order that is not a row id, or a
 * bucket count that does not read, reads nothing.
 */
export function firstRows(document: LoroDoc, count: number, columns: number): number {
  const buckets = datasetBuckets(document);
  if (buckets === null) return 0;
  let read = 0;
  for (const item of document.getMovableList("order").toContainerTreeSlice(0, count).items) {
    if (item.type !== "Value" || typeof item.value !== "string") continue;
    const cells = document.getMap(cellsRoot(bucketOf(item.value, buckets)));
    for (let column = 0; column < columns; column++) {
      if (cells.get(cellKey(item.value, columnId(column))) !== undefined) read++;
    }
  }
  return read;
}

/**
 * Where a cell edit is written: the dataset document's buckets, or the inline table block.
 */
export type CellTarget = "dataset" | "inline";

/**
 * The bytes of each of `edits` single cell edits to a document opened from `snapshot`, each a
 * commit of its own and exported as the update a save or a sync carries.
 */
export function cellUpdateBytes(
  snapshot: Uint8Array,
  target: CellTarget,
  shape: TableShape & { readonly edits: number },
  random: Random,
): number[] {
  checkCount(shape.edits, 0, "edits");
  const document = new LoroDoc();
  document.setPeerId(7n);
  document.import(snapshot);
  const block = document.getMap("blocks").get(TABLE_BLOCK);
  const buckets = datasetBuckets(document) ?? 1;
  const sizes: number[] = [];
  for (let edit = 0; edit < shape.edits; edit++) {
    const version = document.oplogVersion();
    const place = Math.floor(random() * shape.rows);
    const cell = {
      row: target === "dataset" ? datasetRow(place) : rowId(place),
      column: columnId(Math.floor(random() * shape.columns)),
      value: words(random, 2),
    };
    if (target === "dataset") setCell(document, buckets, cell);
    else if (block instanceof LoroMap) block.set(`table.v.${cell.row}.${cell.column}`, cell.value);
    document.commit();
    sizes.push(document.export({ mode: "update", from: version }).byteLength);
  }
  document.free();
  return sizes;
}
