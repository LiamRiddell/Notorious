/**
 * @module
 * Splits a picture compare into chunks that each fit one heavy job (ADR-0560): a story belongs to
 * one chunk by a stable hash of its id, so adding or removing a story elsewhere never moves it to
 * another chunk. `--chunk 3/12` is the third of twelve.
 */

import { ArgumentError } from "../../packages/validation/errors.ts";

/**
 * The most chunks a run may be split into: a handful per hundred stories is plenty.
 */
export const MAX_CHUNKS = 200;

/**
 * Which chunk of how many: `index` counts from 1.
 */
export interface ChunkSelection {
  readonly index: number;
  readonly count: number;
}

/**
 * Reads `3/12` as the third chunk of twelve, or answers why it is not one: both numbers whole,
 * the count from 1 to `MAX_CHUNKS`, the index from 1 to the count. Nothing else is accepted, so
 * `0/4`, `5/4`, `1/0`, `1.5/4` and `3/12/1` are each refused by name.
 */
export function parseChunk(text: string): ChunkSelection | string {
  const match = /^([0-9]{1,4})\/([0-9]{1,4})$/.exec(text);
  if (match === null) {
    return `the chunk ${JSON.stringify(text.slice(0, 40))} is not index/count, such as 3/12`;
  }
  const index = Number(match[1]);
  const count = Number(match[2]);
  if (count < 1 || count > MAX_CHUNKS) return `the chunk count ${count} is not 1 to ${MAX_CHUNKS}`;
  if (index < 1 || index > count) return `the chunk index ${index} is not 1 to ${count}`;
  return { index, count };
}

/**
 * The chunk a story id falls in, from 1 to `count`: the FNV-1a hash of its characters, which the
 * run, the tests and a later run on another machine all compute the same way.
 */
export function chunkOf(id: string, count: number): number {
  if (!Number.isInteger(count) || count < 1 || count > MAX_CHUNKS) {
    throw new ArgumentError({ message: `the chunk count ${count} is not 1 to ${MAX_CHUNKS}` });
  }
  let hash = 0x811c9dc5;
  for (let position = 0; position < id.length; position++) {
    hash ^= id.charCodeAt(position);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return (hash % count) + 1;
}

/**
 * The ids of `ids` that fall in `chunk`, in their order.
 */
export function inChunk(ids: readonly string[], chunk: ChunkSelection): string[] {
  return ids.filter((id) => chunkOf(id, chunk.count) === chunk.index);
}
