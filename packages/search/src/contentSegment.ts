/**
 * @module
 * An asset's saved search entries (ADR-0414 §8): a content document's rows, or a text file's
 * pages, each an entry of its own, kept in a file of the asset's own in the search index folder
 * and loaded only when a query needs it. A vault's versions file says, for every asset it holds
 * entries for, the version they were read at (a hash of the document's chunk names, or the file's
 * blob name), so which assets need reading again is told from one small file, never by opening
 * the documents or the entries.
 *
 * An asset's file is framed as a board's is (`segment.ts`): four bytes `NTCS`, the format and the
 * header's length, then a JSON header naming the asset, its version, its words, each entry's key
 * and how many characters of text it was read from, then each entry's words as 32-bit numbers. A
 * versions file is `NTCV`, the format and a JSON header of the vault and its assets' versions.
 *
 * ```mermaid
 * flowchart LR
 *   CONTENT["asset.content<br/>NTCS: asset, version,<br/>words, keys, characters"] --> ENTRIES["Entries, 32-bit<br/>per entry: n, then n pairs"]
 *   VERSIONS["vault.versions<br/>NTCV: each asset's version"] -->|"stale?"| CONTENT
 * ```
 *
 * Reading refuses, answering null, anything that is not a whole file of this format for the
 * asset or vault asked for. A refused file is an asset read again, never trusted in part.
 */
import { BOARD_ID_PATTERN, ITEM_ID_PATTERN } from "@notorious/protocol";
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
import { isPlainSegment, MAX_SEGMENT_BYTES, MAX_SEGMENT_ITEMS } from "./segment.ts";
import { UnexpectedError } from "@notorious/validation/errors";
import { MAX_WORD_LENGTH } from "./words.ts";

/**
 * The format this build writes and reads, for an asset's file and a versions file.
 */
export const CONTENT_SEGMENT_FORMAT = 1;

/**
 * The kind every entry is kept under in an asset's index.
 */
export const ENTRY_KIND = "entry";

/**
 * The most assets one vault's versions file names.
 */
export const MAX_VERSIONED_ASSETS = 1_000_000;

/**
 * The magic, the format and the header's length, as a board's file frames them.
 */
const FRAME_BYTES = 12;

const CONTENT_MAGIC = [0x4e, 0x54, 0x43, 0x53];
const VERSIONS_MAGIC = [0x4e, 0x54, 0x43, 0x56];

const ASSET = text({ max: 26, pattern: BOARD_ID_PATTERN });
const VERSION = text({ min: 1, max: 256, pattern: /^[A-Za-z0-9._:-]+$/ });

const CONTENT_HEADER = object({
  format: literal(CONTENT_SEGMENT_FORMAT),
  asset: ASSET,
  version: VERSION,
  words: list(text({ min: 1, max: MAX_WORD_LENGTH }), { max: MAX_SEGMENT_ITEMS }),
  keys: list(text({ max: 64, pattern: ITEM_ID_PATTERN }), { max: MAX_SEGMENT_ITEMS }),
  characters: list(number({ min: 0, max: 1_000_000, whole: true }), { max: MAX_SEGMENT_ITEMS }),
});

type ContentHeader = Infer<typeof CONTENT_HEADER>;

const VERSIONS_HEADER = object({
  format: literal(CONTENT_SEGMENT_FORMAT),
  vault: ASSET,
  assets: dictionary(VERSION, { max: MAX_VERSIONED_ASSETS, names: BOARD_ID_PATTERN }),
});

/**
 * What an asset's file holds: the version it was read at, and each entry with how many
 * characters of text it was read from.
 */
export interface ContentSegment {
  readonly asset: string;
  readonly version: string;
  readonly entries: readonly BlockEntries[];
  readonly characters: readonly number[];
}

/**
 * The bytes of `segment`'s file.
 */
export function encodeContentSegment(segment: ContentSegment): Uint8Array {
  const packed = packEntries(segment.entries);
  const header: ContentHeader = {
    format: CONTENT_SEGMENT_FORMAT,
    asset: segment.asset,
    version: segment.version,
    words: packed.words,
    keys: segment.entries.map((entry) => entry.id),
    characters: [...segment.characters],
  };
  return frameBytes(CONTENT_MAGIC, CONTENT_SEGMENT_FORMAT, header, packed.numbers);
}

/**
 * The segment `bytes` hold for `asset`, or null when they are not a whole file of this format
 * for that asset.
 */
export function decodeContentSegment(bytes: Uint8Array, asset: string): ContentSegment | null {
  const framed = readFrame(bytes, CONTENT_MAGIC, CONTENT_SEGMENT_FORMAT);
  const read = framed === null ? null : checkJson(CONTENT_HEADER, framed.json, "content segment");
  if (framed === null || read === null || !read.ok) return null;
  const header = read.value;
  if (header.asset !== asset || header.keys.length !== header.characters.length) return null;
  if (new Set(header.keys).size !== header.keys.length) return null;
  const kinds = header.keys.map(() => ENTRY_KIND);
  const entries = unpackEntries(header.words, header.keys, kinds, framed.body);
  if (entries === null) return null;
  return { asset, version: header.version, entries, characters: header.characters };
}

/**
 * The bytes of `vault`'s versions file.
 */
export function encodeVersions(vault: string, versions: ReadonlyMap<string, string>): Uint8Array {
  // Sorted, so one set of versions is always the same bytes.
  const assets = Object.fromEntries(
    [...versions].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0),
  );
  const header = { format: CONTENT_SEGMENT_FORMAT, vault, assets };
  return frameBytes(VERSIONS_MAGIC, CONTENT_SEGMENT_FORMAT, header, new Uint32Array(0));
}

/**
 * The versions `bytes` hold for `vault`, by asset, or null when they are not a whole versions
 * file of this format for that vault.
 */
export function decodeVersions(bytes: Uint8Array, vault: string): Map<string, string> | null {
  const framed = readFrame(bytes, VERSIONS_MAGIC, CONTENT_SEGMENT_FORMAT);
  if (framed === null || framed.body.byteLength !== 0) return null;
  const read = checkJson(VERSIONS_HEADER, framed.json, "search versions");
  if (!read.ok || read.value.vault !== vault) return null;
  return new Map(Object.entries(read.value.assets));
}

/**
 * True when `bytes` start like a plain file of the search index folder: a board's, an asset's or
 * a versions file. A sealed file starts with another magic, so a plain one in an encrypted
 * vault's folder is told apart without reading all of it.
 */
export function isPlainSearchFile(bytes: Uint8Array): boolean {
  if (isPlainSegment(bytes)) return true;
  return [CONTENT_MAGIC, VERSIONS_MAGIC].some((magic) =>
    bytes.length >= magic.length && magic.every((byte, index) => bytes[index] === byte)
  );
}

/**
 * Entries packed as a file keeps them: every word once, and for each entry how many words it
 * has, then each word's place in the list and how often it counts.
 */
interface PackedEntries {
  readonly words: string[];
  readonly numbers: Uint32Array;
}

/**
 * `blocks`' entries packed for a file.
 */
function packEntries(blocks: readonly BlockEntries[]): PackedEntries {
  // Each word is written once, and the entries name it by its place in the list.
  const places = new Map<string, number>();
  let count = 0;
  for (const block of blocks) {
    count += 1 + block.words.length * 2;
    for (const word of block.words) if (!places.has(word)) places.set(word, places.size);
  }
  const numbers = new Uint32Array(count);
  let at = 0;
  for (const block of blocks) {
    numbers[at++] = block.words.length;
    block.words.forEach((word, index) => {
      numbers[at++] = places.get(word) ?? 0;
      numbers[at++] = block.counts[index] ?? 0;
    });
  }
  return { words: [...places.keys()], numbers };
}

/**
 * The bytes of one file: `magic`, `format`, `header` as JSON and then `numbers`.
 */
function frameBytes(
  magic: readonly number[],
  format: number,
  header: unknown,
  numbers: Uint32Array,
): Uint8Array {
  const headerBytes = new TextEncoder().encode(JSON.stringify(header));
  const bytes = new Uint8Array(FRAME_BYTES + headerBytes.length + numbers.byteLength);
  const view = new DataView(bytes.buffer);
  magic.forEach((byte, index) => view.setUint8(index, byte));
  view.setUint32(4, format, true);
  view.setUint32(8, headerBytes.length, true);
  bytes.set(headerBytes, FRAME_BYTES);
  const body = new DataView(bytes.buffer, FRAME_BYTES + headerBytes.length);
  numbers.forEach((value, index) => body.setUint32(index * 4, value, true));
  return bytes;
}

/**
 * A file's header as JSON text and the numbers after it, or null when `bytes` are not a whole
 * file with `magic` and `format`: too short or too long, a header past the end or not UTF-8, or
 * numbers that are not whole 32-bit words.
 */
function readFrame(
  bytes: Uint8Array,
  magic: readonly number[],
  format: number,
): { readonly json: string; readonly body: DataView } | null {
  if (bytes.length < FRAME_BYTES || bytes.length > MAX_SEGMENT_BYTES) return null;
  if (magic.some((byte, index) => bytes[index] !== byte)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  if (view.getUint32(4, true) !== format) return null;
  const length = view.getUint32(8, true);
  if (length > bytes.length - FRAME_BYTES) return null;
  const start = FRAME_BYTES + length;
  if ((bytes.length - start) % 4 !== 0) return null;
  let json: string;
  try {
    json = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(FRAME_BYTES, start));
  } catch (error) {
    // A header that is not UTF-8 is a damaged file, which the decoder refuses with a TypeError:
    // it reads as no file. Anything else is not the file's fault and is passed on.
    if (error instanceof TypeError) return null;
    throw UnexpectedError.from(error, "search-worker");
  }
  return { json, body: new DataView(bytes.buffer, bytes.byteOffset + start, bytes.length - start) };
}

/**
 * Each entry from the numbers after a header, named by `ids` with `kinds`, or null when they do
 * not agree with it: an entry with no words left to read, a word place past `words`, a count of
 * zero, a word twice in one entry, or numbers left over.
 */
function unpackEntries(
  words: readonly string[],
  ids: readonly string[],
  kinds: readonly string[],
  body: DataView,
): BlockEntries[] | null {
  const total = body.byteLength / 4;
  const blocks: BlockEntries[] = [];
  let at = 0;
  for (let block = 0; block < ids.length; block++) {
    const size = at < total ? body.getUint32(at++ * 4, true) : -1;
    if (size < 0 || at + size * 2 > total) return null;
    const held: string[] = [];
    const counts: number[] = [];
    for (let index = 0; index < size; index++) {
      const word = words[body.getUint32(at++ * 4, true)];
      const count = body.getUint32(at++ * 4, true);
      if (word === undefined || count === 0) return null;
      held.push(word);
      counts.push(count);
    }
    if (new Set(held).size !== held.length) return null;
    blocks.push({ id: ids[block] ?? "", kind: kinds[block] ?? "", words: held, counts });
  }
  return at === total ? blocks : null;
}
