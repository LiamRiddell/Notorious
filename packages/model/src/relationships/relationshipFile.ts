/**
 * @module
 *
 * A board's saved relationship index (#1270, ADR-0320 addendum): what the index held for one
 * board, written to `relationships/<vault id>/<board id>.relationships` in the app data folder so
 * the first relationship read after a start costs a load and a catch-up, not a read of the whole
 * board. It records the board version it was read at, so a load asks the CRDT only what changed
 * since (`boardChangesSince`), as the search index does (ADR-0154).
 *
 * The file is two lines of JSON. The header names the format, the board schema of the build that
 * wrote it, the board, the board version and CRDT version, the index's counters, and the length
 * and FNV-1a hash of the second line, which holds the entries: every block, every stored
 * connector, the blocks that do not read and the aliases of what was removed.
 *
 * ```mermaid
 * flowchart LR
 *   HEADER["header line<br/>format, schema, board, versions, length, hash"] --> ENTRIES["entries line<br/>blocks, connectors, unread, removed"]
 * ```
 *
 * Reading refuses, answering null, anything that is not a whole file of this format for the board
 * asked for and this build's board schema: a header or entries that do not read through their
 * schemas, entries whose length or hash differ from the header's, or the same id or alias twice.
 * A refused file is built again from the board, never trusted in part.
 */
import {
  BLOCK_KINDS,
  BOARD_ID_PATTERN,
  ITEM_ID_PATTERN,
  MAX_READ_BLOCKS,
} from "@notorious/protocol";
import {
  boolean,
  checkJson,
  dictionary,
  type Infer,
  list,
  literal,
  nullable,
  number,
  object,
  oneOf,
  refine,
  text,
} from "@notorious/validation";
import { UnexpectedError } from "@notorious/validation/errors";
import type { RelationshipIndexState } from "./relationshipIndex.ts";
import { isAlias, MAX_LABEL_CHARACTERS } from "./relationshipText.ts";

/**
 * The format this build writes and reads. A change to what the file holds, or to how a block or
 * connector is read into it, takes the next number, and every board's index is built again once.
 */
export const RELATIONSHIP_FORMAT = 1;

/**
 * The largest file read.
 */
export const MAX_RELATIONSHIP_FILE_BYTES = 256 * 1024 * 1024;

/**
 * The most blocks, connectors or removals one file holds.
 */
const MAX_ITEMS = 10 * MAX_READ_BLOCKS;

/**
 * The longest header line, in bytes: its CRDT version names a counter for every writer.
 */
const MAX_HEADER_BYTES = 8 * 1024 * 1024;

const ITEM = text({ max: 64, pattern: ITEM_ID_PATTERN });
const VERSION = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });
const COORDINATE = number({ min: -1e15, max: 1e15 });
const ALIAS = refine(text({ max: 12 }), isAlias, "is not an alias");
/**
 * A label as the index keeps it: cut at MAX_LABEL_CHARACTERS characters, each of which may take
 * two code units.
 */
const LABEL = text({ max: 2 * MAX_LABEL_CHARACTERS });

const FILE_HEADER = object({
  format: literal(RELATIONSHIP_FORMAT),
  schema: number({ min: 0, max: 1_000_000, whole: true }),
  board: text({ max: 26, pattern: BOARD_ID_PATTERN }),
  version: VERSION,
  crdt: dictionary(number({ min: 1, max: Number.MAX_SAFE_INTEGER, whole: true }), {
    max: 100_000,
    names: /^(0|[1-9][0-9]{0,19})$/,
  }),
  builtAt: VERSION,
  forgottenBefore: VERSION,
  nextAlias: VERSION,
  length: number({ min: 0, max: MAX_RELATIONSHIP_FILE_BYTES, whole: true }),
  hash: text({ max: 8, pattern: /^[0-9a-f]{8}$/ }),
});

const FILE_BLOCK = object({
  id: ITEM,
  alias: ALIAS,
  kind: oneOf(BLOCK_KINDS),
  label: LABEL,
  parent: nullable(ITEM),
  storedParent: nullable(ITEM),
  x: COORDINATE,
  y: COORDINATE,
  w: COORDINATE,
  h: COORDINATE,
  changed: VERSION,
  moved: VERSION,
});

const FILE_CONNECTOR = object({
  id: ITEM,
  from: nullable(ITEM),
  to: nullable(ITEM),
  state: oneOf(["link", "free", "hidden"] as const),
  alias: nullable(ALIAS),
  direction: oneOf(["forward", "backward", "both", "none"] as const),
  dashed: boolean(),
  label: LABEL,
  changed: VERSION,
});

const FILE_ENTRIES = object({
  blocks: list(FILE_BLOCK, { max: MAX_ITEMS }),
  connectors: list(FILE_CONNECTOR, { max: MAX_ITEMS }),
  unread: list(ITEM, { max: MAX_ITEMS }),
  removed: list(object({ id: ITEM, alias: ALIAS, at: VERSION }), { max: MAX_ITEMS }),
});

type FileHeader = Infer<typeof FILE_HEADER>;

/**
 * The FNV-1a hash of `bytes`, as eight hex digits.
 */
export function fnvHash(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * The bytes of the file saving `state`, written by a build of board schema `schema`.
 */
export function encodeRelationships(state: RelationshipIndexState, schema: number): Uint8Array {
  // The entries are written first, so the header can carry their length and hash.
  const encoder = new TextEncoder();
  const entries = encoder.encode(JSON.stringify({
    blocks: state.blocks,
    connectors: state.connectors,
    unread: state.unread,
    removed: state.removed,
  }));
  const header: FileHeader = {
    format: RELATIONSHIP_FORMAT,
    schema,
    board: state.board,
    version: state.version,
    crdt: { ...state.crdt },
    builtAt: state.builtAt,
    forgottenBefore: state.forgottenBefore,
    nextAlias: state.nextAlias,
    length: entries.length,
    hash: fnvHash(entries),
  };
  const head = encoder.encode(`${JSON.stringify(header)}\n`);
  const bytes = new Uint8Array(head.length + entries.length);
  bytes.set(head);
  bytes.set(entries, head.length);
  return bytes;
}

/**
 * `bytes` as UTF-8 text, or null when they are not.
 */
function utf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (error) {
    // Bytes that are not UTF-8 are a damaged file, which the decoder refuses with a TypeError.
    if (error instanceof TypeError) return null;
    throw UnexpectedError.from(error, "board-worker");
  }
}

/**
 * Whether no id and no alias is held twice, among the entries and the removals.
 */
function distinct(entries: Infer<typeof FILE_ENTRIES>): boolean {
  const ids = new Set<string>();
  const aliases = new Set<string>();
  const take = (set: Set<string>, value: string): boolean => !set.has(value) && !!set.add(value);
  for (const block of entries.blocks) {
    if (!take(ids, block.id) || !take(aliases, block.alias)) return false;
  }
  for (const connector of entries.connectors) {
    if (!take(ids, `connector ${connector.id}`)) return false;
    if (connector.alias !== null && !take(aliases, connector.alias)) return false;
    const joins = connector.from !== null && connector.to !== null && connector.alias !== null;
    if (connector.state === "link" && !joins) return false;
  }
  for (const entry of entries.removed) if (!take(aliases, entry.alias)) return false;
  return entries.unread.every((id) => take(ids, id));
}

/**
 * The index state `bytes` hold for `board`, or null when they are not a whole file of this format
 * for this board and board schema `schema`.
 */
export function decodeRelationships(
  bytes: Uint8Array,
  board: string,
  schema: number,
): RelationshipIndexState | null {
  if (bytes.length > MAX_RELATIONSHIP_FILE_BYTES) return null;
  const end = bytes.subarray(0, MAX_HEADER_BYTES).indexOf(0x0a);
  if (end < 0) return null;
  const headText = utf8(bytes.subarray(0, end));
  const header = headText === null ? null : checkJson(FILE_HEADER, headText, "relationships");
  if (header === null || !header.ok) return null;
  const { value } = header;
  if (value.board !== board || value.schema !== schema) return null;
  const body = bytes.subarray(end + 1);
  if (body.length !== value.length || fnvHash(body) !== value.hash) return null;
  const bodyText = utf8(body);
  const entries = bodyText === null ? null : checkJson(FILE_ENTRIES, bodyText, "relationships");
  if (entries === null || !entries.ok || !distinct(entries.value)) return null;
  return {
    board,
    version: value.version,
    crdt: value.crdt,
    builtAt: value.builtAt,
    forgottenBefore: value.forgottenBefore,
    nextAlias: value.nextAlias,
    ...entries.value,
  };
}
