/**
 * @module
 * A board's saved search entries (ADR-0154): what the index held for one board, written to the
 * app data folder so search answers right after launch, and the version of the board it was read
 * at, so a later read asks only what changed since. One file per board, replaced whole.
 *
 * The file is a short binary frame around a JSON header: four bytes `NTSG`, the format number and
 * the header's length (each a 32-bit little-endian number), the header, then every block's word
 * entries as 32-bit numbers. The header names the board, the board schema and version it was
 * read at, the board's tags and connectors as the index last read them, every word the board's
 * blocks hold, and each block's id and kind. For each block in order, the entries hold how many
 * words it has, then each word's place in the word list and how often it counts.
 *
 * ```mermaid
 * flowchart LR
 *   FRAME["NTSG, format, header length"] --> HEADER["JSON header<br/>board, schema, version,<br/>tags, connectors, words, ids, kinds"]
 *   HEADER --> ENTRIES["Entries, 32-bit<br/>per block: n, then n pairs<br/>(word, count)"]
 * ```
 *
 * Reading refuses, answering null, anything that is not a whole file of this format for the board
 * asked for: a file from another format, another board or another board schema, a header that
 * does not read through its schema, or entries that do not agree with it. A refused file is read
 * again from the board, never trusted in part.
 */
import {
  ASSET_ID_PATTERN,
  BOARD_SCHEMA,
  type CrdtVersion,
  MAX_BLOCK_POINTERS,
} from "@notorious/model";
import { BOARD_ID_PATTERN, ITEM_ID_PATTERN, SEARCH_KIND_PATTERN } from "@notorious/protocol";
import {
  checkJson,
  dictionary,
  type Infer,
  list,
  literal,
  number,
  object,
  text,
} from "@notorious/validation";
import type { BlockEntries } from "./searchIndex.ts";
import { MAX_WORD_LENGTH } from "./words.ts";
import { UnexpectedError } from "@notorious/validation/errors";

/**
 * The format this build writes and reads. A change to what the file holds, or to how text is
 * split into words, takes the next number, and every board is read again once.
 */
export const SEGMENT_FORMAT = 2;

/**
 * The largest file read: a board's history may be 256 MiB, and its words take less.
 */
export const MAX_SEGMENT_BYTES = 256 * 1024 * 1024;

/**
 * The most blocks, connectors and words one file holds.
 */
export const MAX_SEGMENT_ITEMS = 1_000_000;

/**
 * The four bytes every file starts with.
 */
const MAGIC = [0x4e, 0x54, 0x53, 0x47];

/**
 * How many bytes of a file tell it is a plain saved index: its magic.
 */
export const SEGMENT_MAGIC_BYTES = MAGIC.length;

/**
 * True when `bytes` start with the magic of a plain saved index. A sealed file starts with
 * another magic, so a plain file in an encrypted vault's folder (one a conversion left, or one
 * put there) is told from a sealed one without reading all of it.
 */
export function isPlainSegment(bytes: Uint8Array): boolean {
  return bytes.length >= MAGIC.length && MAGIC.every((byte, index) => bytes[index] === byte);
}

/**
 * The magic, the format and the header's length.
 */
const FRAME_BYTES = 12;

const ITEM = text({ max: 64, pattern: ITEM_ID_PATTERN });

/**
 * The header, read through its schema before anything in it is used.
 */
const SEGMENT_HEADER = object({
  format: literal(SEGMENT_FORMAT),
  schema: number({ min: 0, max: 1_000_000, whole: true }),
  board: text({ max: 26, pattern: BOARD_ID_PATTERN }),
  version: dictionary(number({ min: 1, max: Number.MAX_SAFE_INTEGER, whole: true }), {
    max: 100_000,
    names: /^(0|[1-9][0-9]{0,19})$/,
  }),
  tags: text({ max: 10_000_000 }),
  connectors: list(ITEM, { max: MAX_SEGMENT_ITEMS }),
  words: list(text({ min: 1, max: MAX_WORD_LENGTH }), { max: MAX_SEGMENT_ITEMS }),
  ids: list(ITEM, { max: MAX_SEGMENT_ITEMS }),
  kinds: list(text({ min: 1, max: 32, pattern: SEARCH_KIND_PATTERN }), {
    max: MAX_SEGMENT_ITEMS,
  }),
  // From format 2, the assets each block points at, by its place in `ids` (ADR-0435). Only
  // blocks that point at one are listed.
  assets: dictionary(
    list(text({ min: 26, max: 26, pattern: ASSET_ID_PATTERN }), { max: MAX_BLOCK_POINTERS }),
    { max: MAX_SEGMENT_ITEMS, names: /^(0|[1-9][0-9]{0,6})$/ },
  ),
});

type SegmentHeader = Infer<typeof SEGMENT_HEADER>;

/**
 * What a board's file holds: the version and schema of the board it was read at, the board's
 * tags as one text and the connectors the index held, and each block's entries.
 */
export interface BoardSegment {
  readonly board: string;
  readonly schema: number;
  readonly version: CrdtVersion;
  readonly tags: string;
  readonly connectors: readonly string[];
  readonly blocks: readonly BlockEntries[];
}

/**
 * The bytes of `segment`'s file.
 */
export function encodeSegment(segment: BoardSegment): Uint8Array {
  // Each word is written once, and the entries name it by its place in the list.
  const places = new Map<string, number>();
  let numbers = 0;
  for (const block of segment.blocks) {
    numbers += 1 + block.words.length * 2;
    for (const word of block.words) if (!places.has(word)) places.set(word, places.size);
  }
  const entries = new Uint32Array(numbers);
  let at = 0;
  for (const block of segment.blocks) {
    entries[at++] = block.words.length;
    block.words.forEach((word, index) => {
      entries[at++] = places.get(word) ?? 0;
      entries[at++] = block.counts[index] ?? 0;
    });
  }
  const header: SegmentHeader = {
    format: SEGMENT_FORMAT,
    schema: segment.schema,
    board: segment.board,
    version: { ...segment.version },
    tags: segment.tags,
    connectors: [...segment.connectors],
    words: [...places.keys()],
    ids: segment.blocks.map((block) => block.id),
    kinds: segment.blocks.map((block) => block.kind),
    assets: Object.fromEntries(
      segment.blocks.flatMap((block, index) =>
        block.assets === undefined || block.assets.length === 0
          ? []
          : [[String(index), [...block.assets]]]
      ),
    ),
  };
  const headerBytes = new TextEncoder().encode(JSON.stringify(header));
  const bytes = new Uint8Array(FRAME_BYTES + headerBytes.length + entries.byteLength);
  const view = new DataView(bytes.buffer);
  MAGIC.forEach((byte, index) => view.setUint8(index, byte));
  view.setUint32(4, SEGMENT_FORMAT, true);
  view.setUint32(8, headerBytes.length, true);
  bytes.set(headerBytes, FRAME_BYTES);
  const body = new DataView(bytes.buffer, FRAME_BYTES + headerBytes.length);
  entries.forEach((value, index) => body.setUint32(index * 4, value, true));
  return bytes;
}

/**
 * The segment `bytes` hold for `board`, or null when they are not a whole file of this format,
 * for this board and this build's board schema.
 */
export function decodeSegment(bytes: Uint8Array, board: string): BoardSegment | null {
  const header = readHeader(bytes);
  if (header === null || header.board !== board || header.schema !== BOARD_SCHEMA) return null;
  const start = FRAME_BYTES + new DataView(bytes.buffer, bytes.byteOffset).getUint32(8, true);
  if ((bytes.length - start) % 4 !== 0) return null;
  const body = new DataView(bytes.buffer, bytes.byteOffset + start, bytes.length - start);
  const blocks = readBlocks(header, body);
  if (blocks === null) return null;
  return {
    board,
    schema: header.schema,
    version: header.version,
    tags: header.tags,
    connectors: header.connectors,
    blocks,
  };
}

/**
 * The header of a file in this format, read through its schema, or null.
 */
function readHeader(bytes: Uint8Array): SegmentHeader | null {
  if (bytes.length < FRAME_BYTES || bytes.length > MAX_SEGMENT_BYTES) return null;
  if (MAGIC.some((byte, index) => bytes[index] !== byte)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  if (view.getUint32(4, true) !== SEGMENT_FORMAT) return null;
  const length = view.getUint32(8, true);
  if (length > bytes.length - FRAME_BYTES) return null;
  let json: string;
  try {
    json = new TextDecoder("utf-8", { fatal: true }).decode(
      bytes.subarray(FRAME_BYTES, FRAME_BYTES + length),
    );
  } catch (error) {
    // A header that is not UTF-8 is a damaged file, which the decoder refuses with a TypeError:
    // it reads as no file. Anything else is not the file's fault and is passed on.
    if (error instanceof TypeError) return null;
    throw UnexpectedError.from(error, "search-worker");
  }
  const read = checkJson(SEGMENT_HEADER, json, "segment");
  if (!read.ok || read.value.ids.length !== read.value.kinds.length) return null;
  return read.value;
}

/**
 * Each block's entries from the numbers after the header, or null when they do not agree with
 * it: a block with no words left to read, a word place past the list, a count of zero, a word
 * twice in one block, or numbers left over.
 */
function readBlocks(header: SegmentHeader, body: DataView): BlockEntries[] | null {
  const total = body.byteLength / 4;
  const blocks: BlockEntries[] = [];
  let at = 0;
  for (let block = 0; block < header.ids.length; block++) {
    // Each block's words: how many, then each word's place and count.
    const size = at < total ? body.getUint32(at++ * 4, true) : -1;
    if (size < 0 || at + size * 2 > total) return null;
    const words: string[] = [];
    const counts: number[] = [];
    for (let index = 0; index < size; index++) {
      const word = header.words[body.getUint32(at++ * 4, true)];
      const count = body.getUint32(at++ * 4, true);
      if (word === undefined || count === 0) return null;
      words.push(word);
      counts.push(count);
    }
    if (new Set(words).size !== words.length) return null;
    // The assets it points at, by its place, from format 2 (ADR-0435).
    const assets = Object.hasOwn(header.assets, String(block))
      ? header.assets[String(block)]
      : undefined;
    blocks.push({
      id: header.ids[block] ?? "",
      kind: header.kinds[block] ?? "",
      words,
      counts,
      ...(assets === undefined ? {} : { assets }),
    });
  }
  return at === total ? blocks : null;
}
