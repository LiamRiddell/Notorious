/**
 * @module
 * The history archive (ADR-0064, #352): a board's history before a cut, kept as hourly
 * checkpoints once the changes themselves are thinned. A piece runs from one version of the
 * board to a later one and holds a checkpoint for each hour that had changes: every block, text
 * (with its marks and list lines, ADR-0121) and connector the hour touched, as it was at the hour's
 * end, and every change of the hour with its time and message, so who did what is kept in full.
 *
 * A piece is a write-once file, `docs/<id>/history/<sha256>.hist`, named by the hash of its
 * bytes. Its bytes are JSON with every object's keys sorted and every list in a fixed order, so
 * two devices building a piece from the same changes write the same file.
 *
 * ```mermaid
 * flowchart LR
 *   HISTORY["The board's changes,<br/>in the reader's order"] --> HOURS["Grouped by the hour<br/>they were made"]
 *   HOURS --> PIECE["A piece: from, to,<br/>one checkpoint an hour"]
 *   PIECE --> FILE["history/&lt;sha256&gt;.hist"]
 * ```
 */
import { ArgumentError, NotSupportedError } from "@notorious/validation/errors";
import {
  BoardHistoryReader,
  type HistoryBlock,
  type HistoryChange,
  type HistoryConnector,
  isPlainStyle,
  readArchivedBlock,
  readArchivedFormat,
} from "@notorious/model";
import type { TextFormat } from "@notorious/model/blocks";
import {
  BLOCK_REACTIONS,
  BLOCK_STYLE,
  BLOCK_TAGS,
  BOARD_ID_PATTERN,
  CONNECTOR_ANCHOR,
  CONNECTOR_LABELS,
  CONNECTOR_STYLE,
  CONNECTOR_WAYPOINTS,
  FRAME_PRESET,
  FREE_END,
  HREF,
  IMAGE_ASSET,
  ITEM_ID_PATTERN,
  LAYER_ID,
  LOCK_OWNER,
  MAX_REPLAY_BYTES,
  type ReplayArchive,
  ROTATION_VIEW,
  STACK_KEY_VIEW,
  STROKE_POINTS,
  TEXT_LINES,
  TEXT_MARKS,
} from "@notorious/protocol";
import {
  boolean,
  checkJson,
  dictionary,
  type Infer,
  list,
  nullable,
  number,
  object,
  optional,
  ownField,
  refine,
  text,
  union,
} from "@notorious/validation";
import { FORMAT_VERSIONS } from "@notorious/protocol";
import { sha256Hex, VaultFileError } from "./files.ts";
import { StorageExistsError, StorageMissingError, type VaultStorage } from "@notorious/storage";

/**
 * The newest archive format this build writes and reads; a piece with a higher one was written by a
 * newer Notorious and is refused by name. Vault format 3 started it again at 1 (ADR-0404 §1): a
 * piece of format 1 may hold every field below but a text's marks and lines, each left out when the
 * block had none. Format 2 adds those two (ADR-0121).
 */
export const ARCHIVE_FORMAT = FORMAT_VERSIONS.archive;

/**
 * The format of a piece that holds no formatted text, which an older build reads whole.
 */
const PLAIN_TEXT_FORMAT = 1;

/**
 * The largest piece read, so a hostile file cannot exhaust memory.
 */
export const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;

/**
 * An hour, in milliseconds: the span one checkpoint covers.
 */
export const CHECKPOINT_MS = 3_600_000;

/**
 * The most changes, blocks or connectors one checkpoint lists, and the most checkpoints in a
 * piece (one an hour for more than eleven years).
 */
const MAX_ENTRIES = 1_000_000;

/**
 * The longest change message kept, as a commit keeps it.
 */
const MAX_MESSAGE = 1_000;
const MAX_CHECKPOINTS = 100_000;

/**
 * A writer's peer id, as Loro gives it: a 64-bit number in decimal.
 */
const PEER_ID = /^(0|[1-9][0-9]{0,19})$/;

const ITEM_ID = text({ max: 64, pattern: ITEM_ID_PATTERN });
const COUNT = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });
// Any finite number, as a board keeps it.
const COORDINATE = number({ min: -Number.MAX_VALUE, max: Number.MAX_VALUE });
const LONG_TEXT = text({ max: MAX_ARCHIVE_BYTES });

/**
 * A version of a board: for each writer (its peer id as decimal text), how many of its
 * operations the version holds.
 */
const VERSION = refine(
  dictionary(COUNT, { max: 100_000 }),
  (version) => Object.keys(version).every((peer) => PEER_ID.test(peer)),
  "names a writer by something other than its peer id",
);

/**
 * A block kind's name as a piece holds it: a lowercase letter, then letters, digits and `-`, so
 * `boardLink` and `textBlock` read as the board writes them (ADR-0175).
 */
const ARCHIVE_KIND_PATTERN = /^[a-z][A-Za-z0-9-]{0,63}$/;

/**
 * A block's fields at a checkpoint, its text apart. Its kind is read as text, so a kind a newer
 * Notorious added is kept and read as no block, not a refusal of the whole piece. Every field the
 * block had none of is left out: its stacking key (#187) then reads as `""`, its lock (#132,
 * ADR-0071) as unlocked, a frame's preset, hidden content and clipping (ADR-0090) as `custom`,
 * shown and not clipped, its rotation (ADR-0104) as not turned, its flips (ADR-0218) as not
 * flipped, a drawing's points (ADR-0106) and an image's picture (ADR-0117) as none, its link (#226,
 * ADR-0119) as linking nowhere, its fold (ADR-0139) as shown, a board link's `target`, its `layer`
 * and its `tags` (ADR-0175) as no target, Default and no tags, and its `reactions` (#894) as none.
 */
const ARCHIVE_BLOCK = object({
  id: ITEM_ID,
  kind: text({ max: 64, pattern: ARCHIVE_KIND_PATTERN }),
  x: COORDINATE,
  y: COORDINATE,
  w: COORDINATE,
  h: COORDINATE,
  title: LONG_TEXT,
  parent: nullable(ITEM_ID),
  collapsed: boolean(),
  style: BLOCK_STYLE,
  z: optional(STACK_KEY_VIEW),
  locked: optional(boolean()),
  lockedBy: optional(nullable(LOCK_OWNER)),
  preset: optional(FRAME_PRESET),
  contentHidden: optional(boolean()),
  clip: optional(boolean()),
  rotation: optional(ROTATION_VIEW),
  flipX: optional(boolean()),
  flipY: optional(boolean()),
  href: optional(HREF),
  folded: optional(boolean()),
  frameOrder: optional(STACK_KEY_VIEW),
  points: optional(STROKE_POINTS),
  image: optional(IMAGE_ASSET),
  target: optional(text({ max: 26, pattern: BOARD_ID_PATTERN })),
  layer: optional(LAYER_ID),
  tags: optional(BLOCK_TAGS),
  reactions: optional(BLOCK_REACTIONS),
});

/**
 * A connector's fields at a checkpoint. Its stacking key may be left out by a piece written
 * before connectors had one, and reads as `""`. Each end is a block's id, or a free end's point
 * on the board (ADR-0089).
 */
const ARCHIVE_CONNECTOR = object({
  from: union([ITEM_ID, FREE_END]),
  to: union([ITEM_ID, FREE_END]),
  label: LONG_TEXT,
  /**
   * Its labels along the line (ADR-0176); left out when it has none, and by a piece written
   * before labels had places.
   */
  labels: optional(CONNECTOR_LABELS),
  /**
   * The points its line bends through (ADR-0198); left out when it has none, and by a piece
   * written before waypoints.
   */
  waypoints: optional(CONNECTOR_WAYPOINTS),
  z: optional(STACK_KEY_VIEW),
  fromAnchor: optional(CONNECTOR_ANCHOR),
  toAnchor: optional(CONNECTOR_ANCHOR),
  /**
   * How it is drawn (ADR-0100); left out when it sets no field, and by a piece written before
   * connectors had styles.
   */
  style: optional(CONNECTOR_STYLE),
});

/**
 * A block's text at a checkpoint with its marks and the lines that are list items (ADR-0121), each
 * left out when it had none, and by a piece of format 1, whose texts then read as plain.
 */
const ARCHIVE_TEXT = object({
  id: ITEM_ID,
  text: LONG_TEXT,
  marks: optional(TEXT_MARKS),
  lines: optional(TEXT_LINES),
});

/**
 * One checkpoint: the hour it closes, what the hour touched as it was at the hour's end (null
 * for a block or connector gone by then), and every change made in it. A connector's anchors
 * (ADR-0083) are left out for an `auto` end, and by a piece written before connectors had them,
 * and read as `auto`.
 */
const CHECKPOINT = object({
  hour: COUNT,
  blocks: list(object({ id: ITEM_ID, block: nullable(ARCHIVE_BLOCK) }), { max: MAX_ENTRIES }),
  texts: list(ARCHIVE_TEXT, { max: MAX_ENTRIES }),
  connectors: list(
    object({
      id: ITEM_ID,
      connector: nullable(
        ARCHIVE_CONNECTOR,
      ),
    }),
    { max: MAX_ENTRIES },
  ),
  changes: list(
    object({ time: COUNT, message: nullable(text({ max: MAX_MESSAGE })) }),
    { max: MAX_ENTRIES },
  ),
});

/**
 * A piece of the archive, as its file holds it.
 */
const ARCHIVE_PIECE = object({
  format: number({ min: 1, max: 1_000, whole: true }),
  from: VERSION,
  to: VERSION,
  checkpoints: list(CHECKPOINT, { max: MAX_CHECKPOINTS }),
});

/**
 * A version of a board, per writer.
 */
export type HistoryVersion = Readonly<Record<string, number>>;

/**
 * One checkpoint of the archive.
 */
export type Checkpoint = Infer<typeof CHECKPOINT>;

/**
 * A piece of the archive.
 */
export type ArchivePiece = Infer<typeof ARCHIVE_PIECE>;

/**
 * The start of the hour `time` falls in; a change with no recorded time falls in hour 0.
 */
export function hourOf(time: number): number {
  if (!Number.isFinite(time) || time <= 0) return 0;
  return Math.floor(time / CHECKPOINT_MS) * CHECKPOINT_MS;
}

/**
 * Groups changes, in the reader's order, into one checkpoint per hour. A change stamped earlier
 * than the hour before it (a writer whose clock was behind) joins that hour, so the checkpoints
 * keep the reader's order and every change is in exactly one.
 */
export function checkpointsOf(changes: Iterable<HistoryChange>): Checkpoint[] {
  const checkpoints: Checkpoint[] = [];
  let open: OpenCheckpoint | null = null;
  for (const change of changes) {
    const hour = hourOf(change.time);
    if (open === null || hour > open.hour) {
      if (open !== null) checkpoints.push(closeCheckpoint(open));
      open = { hour, blocks: new Map(), texts: new Map(), connectors: new Map(), changes: [] };
    }
    // Later changes in the hour replace what earlier ones left, so the hour's end is kept.
    for (const [id, block] of change.blocks) open.blocks.set(id, block);
    for (const [id, body] of change.texts) {
      open.texts.set(id, archivedText(id, body, change.formats?.get(id)));
    }
    for (const [id, connector] of change.connectors) {
      open.connectors.set(
        id,
        connector === null ? null : wellFormedConnector(connector),
      );
    }
    const time = Number.isFinite(change.time) && change.time > 0 ? Math.floor(change.time) : 0;
    const message = change.message === null
      ? null
      : wellFormed(change.message.slice(0, MAX_MESSAGE));
    open.changes.push({ time, message });
  }
  if (open !== null) checkpoints.push(closeCheckpoint(open));
  return checkpoints;
}

/**
 * A checkpoint while its hour's changes are still being read.
 */
interface OpenCheckpoint {
  readonly hour: number;
  readonly blocks: Map<string, HistoryBlock | null>;
  readonly texts: Map<string, Infer<typeof ARCHIVE_TEXT>>;
  readonly connectors: Map<string, HistoryConnector | null>;
  readonly changes: { time: number; message: string | null }[];
}

/**
 * A connector with its label and each of its labels' text well formed.
 */
function wellFormedConnector(connector: HistoryConnector): HistoryConnector {
  const { labels } = connector;
  return {
    ...connector,
    label: wellFormed(connector.label),
    ...(labels === undefined
      ? {}
      : { labels: labels.map((each) => ({ ...each, text: wellFormed(each.text) })) }),
  };
}

/**
 * A connector as a checkpoint holds it: an `auto` end's anchor left out.
 */
function archivedConnector(connector: HistoryConnector): Infer<typeof ARCHIVE_CONNECTOR> {
  const { fromAnchor, toAnchor, style, ...fields } = connector;
  return {
    ...fields,
    ...(fromAnchor === "auto" ? {} : { fromAnchor }),
    ...(toAnchor === "auto" ? {} : { toAnchor }),
    ...(isPlainStyle(style) ? {} : { style }),
  };
}

/**
 * A block as a checkpoint holds it: its title well formed, and its style and tags plain copies.
 */
function archivedBlock(block: HistoryBlock): Infer<typeof ARCHIVE_BLOCK> {
  const { tags, reactions, ...fields } = block;
  return {
    ...fields,
    title: wellFormed(block.title),
    style: { ...block.style },
    ...(tags === undefined ? {} : { tags: [...tags] }),
    ...(reactions === undefined ? {} : {
      reactions: reactions.map(({ emoji, by }) => ({ emoji, by: by.map((who) => ({ ...who })) })),
    }),
  };
}

/**
 * Block `id`'s text as a checkpoint holds it: well formed, with plain copies of its marks and lines
 * when it has any.
 */
function archivedText(
  id: string,
  body: string,
  format: TextFormat | undefined,
): Infer<typeof ARCHIVE_TEXT> {
  const { marks, lines } = format ?? {};
  return {
    id,
    text: wellFormed(body),
    ...(marks === undefined ? {} : { marks: marks.map((mark) => ({ ...mark })) }),
    ...(lines === undefined ? {} : { lines: lines.map((line) => ({ ...line })) }),
  };
}

/**
 * The format a piece of `checkpoints` is written in: the lowest that holds them (ADR-0175), so an
 * older build goes on reading a piece with no formatted text.
 */
export function archiveFormatOf(checkpoints: readonly Checkpoint[]): number {
  const formatted = checkpoints.some(({ texts }) =>
    texts.some(({ marks, lines }) => marks !== undefined || lines !== undefined)
  );
  return formatted ? ARCHIVE_FORMAT : PLAIN_TEXT_FORMAT;
}

/**
 * A checkpoint in its fixed order: entries sorted by id, changes in the order they were read.
 */
function closeCheckpoint(open: OpenCheckpoint): Checkpoint {
  return {
    hour: open.hour,
    blocks: sortedById(open.blocks).map(([id, block]) => ({
      id,
      block: block === null ? null : archivedBlock(block),
    })),
    texts: sortedById(open.texts).map(([, text]) => text),
    connectors: sortedById(open.connectors).map(([id, connector]) => ({
      id,
      connector: connector === null ? null : archivedConnector(connector),
    })),
    changes: open.changes,
  };
}

/**
 * Text with any lone surrogate (half a character, which no file should hold) replaced by the
 * replacement character, as the archive's reader requires.
 */
function wellFormed(value: string): string {
  return value.toWellFormed();
}

/**
 * A map's entries, sorted by key in string order.
 */
function sortedById<Value>(entries: ReadonlyMap<string, Value>): [string, Value][] {
  return [...entries].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
}

/**
 * The version after a run of changes, starting from `start`: per writer, the highest
 * `counter + length` among them.
 */
export function versionAfter(
  start: HistoryVersion,
  changes: Iterable<Pick<HistoryChange, "peer" | "counter" | "length">>,
): HistoryVersion {
  const version = new Map<string, number>(Object.entries(start));
  for (const change of changes) {
    const end = change.counter + change.length;
    if (end > (version.get(change.peer) ?? 0)) version.set(change.peer, end);
  }
  return Object.fromEntries(sortedById(version));
}

/**
 * Builds the piece holding a board's first `end` changes, in the reader's order, from its
 * history (Loro snapshot or update bytes). A piece runs from where the history starts (the
 * empty board, or the last cut of a thinned one) to the version after those changes, or to
 * `to` when given: the start of the thinned snapshot that replaces them, which Loro may put
 * a little before them. Then only the changes `to` reaches are kept.
 */
export function buildArchivePiece(
  history: Uint8Array,
  end: number,
  to: HistoryVersion | null = null,
): ArchivePiece {
  const reader = BoardHistoryReader.open(history);
  try {
    // A count that is not a number reads none; one past the end reads them all.
    const count = Number.isNaN(end) ? 0 : Math.max(0, Math.min(Math.floor(end), reader.total));
    const changes: HistoryChange[] = [];
    // Read in batches, so a long history never holds two copies of every change at once.
    while (changes.length < count) changes.push(...reader.read(count - changes.length));
    const start = reader.start;
    const kept = to === null ? changes : changes.filter((change) => reaches(to, change));
    const checkpoints = checkpointsOf(kept);
    return {
      format: archiveFormatOf(checkpoints),
      from: versionAfter(start, []),
      to: to === null ? versionAfter(start, changes) : versionAfter(to, []),
      checkpoints,
    };
  } finally {
    reader.free();
  }
}

/**
 * True when `version` holds some of a change's operations.
 */
function reaches(version: HistoryVersion, change: HistoryChange): boolean {
  return change.counter < (Object.hasOwn(version, change.peer) ? version[change.peer] ?? 0 : 0);
}

/**
 * The piece's file: its bytes, JSON with sorted keys, and its name, the hash of those bytes.
 */
export async function encodeArchivePiece(
  piece: ArchivePiece,
): Promise<{ name: string; bytes: Uint8Array }> {
  const bytes = new TextEncoder().encode(canonicalJson(piece));
  return { name: `${await sha256Hex(bytes)}.hist`, bytes };
}

/**
 * JSON with every object's keys in string order and no spacing, so the same value always
 * gives the same text. Only plain data (text, finite numbers, booleans, null, lists and
 * objects) is written; anything else is refused.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new ArgumentError({ message: "a number in the archive is not finite" });
    }
    // Negative zero is written as 0, as JSON reads it back.
    return JSON.stringify(Object.is(value, -0) ? 0 : value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object") {
    // A field holding undefined is left out, as JSON leaves it out.
    const keys = Object.keys(value).filter((key) => Reflect.get(value, key) !== undefined).sort();
    const fields = keys.map((key) =>
      `${JSON.stringify(key)}:${canonicalJson(Reflect.get(value, key))}`
    );
    return `{${fields.join(",")}}`;
  }
  throw new NotSupportedError({ message: `a ${typeof value} cannot be written to the archive` });
}

/**
 * Reads a piece from its file, checking its name is the hash of its bytes, its format is one
 * this build reads, and every field.
 */
export async function decodeArchivePiece(bytes: Uint8Array, name: string): Promise<ArchivePiece> {
  const match = /^([0-9a-f]{64})\.hist$/.exec(name);
  if (match === null) throw new VaultFileError("bad_name", "not an archive file name");
  if (bytes.byteLength > MAX_ARCHIVE_BYTES) {
    throw new VaultFileError("too_large", "the archive piece is larger than any piece may be");
  }
  if (await sha256Hex(bytes) !== match[1]) {
    throw new VaultFileError("hash_mismatch", "the archive piece's bytes do not match its name");
  }
  const textValue = new TextDecoder().decode(bytes);
  // The format is read first, on its own, so a newer piece is refused as newer even when its
  // other fields changed shape.
  const format = formatOf(textValue);
  if (format !== null && format > ARCHIVE_FORMAT) {
    throw new VaultFileError(
      "newer_format",
      `archive format ${format} was written by a newer Notorious; this version reads ${ARCHIVE_FORMAT}`,
    );
  }
  const read = checkJson(ARCHIVE_PIECE, textValue, "piece");
  if (!read.ok) {
    throw new VaultFileError("bad_archive", `${read.problem.path} ${read.problem.message}`);
  }
  return read.value;
}

/**
 * Writes a piece into a document's `history/` folder, once: a piece already there (the same
 * bytes, from this device or another) is left as it is. Answers its vault path.
 */
export async function writeArchivePiece(
  storage: VaultStorage,
  folder: string,
  piece: ArchivePiece,
): Promise<string> {
  const { name, bytes } = await encodeArchivePiece(piece);
  const path = `${folder}/history/${name}`;
  try {
    await storage.create(path, bytes);
  } catch (error) {
    if (!(error instanceof StorageExistsError)) throw error;
  }
  return path;
}

/**
 * The `format` field of a piece's text, or null when it has none that is a whole number.
 */
function formatOf(textValue: string): number | null {
  try {
    const format = ownField(JSON.parse(textValue), "format");
    return typeof format === "number" && Number.isSafeInteger(format) ? format : null;
  } catch (error) {
    // Text that is not JSON has no format; the full read that follows says what is wrong.
    if (!(error instanceof SyntaxError)) throw error;
    return null;
  }
}

/**
 * A piece on disk: its file name and what it holds.
 */
export interface PieceOnDisk {
  readonly name: string;
  readonly piece: ArchivePiece;
}

/**
 * Every readable piece in a document's `history/` folder, by name. A damaged piece, or one a
 * newer Notorious wrote, is left out and reported in `skipped`.
 */
export async function listArchivePieces(
  storage: VaultStorage,
  folder: string,
  skipped: { path: string; problem: string }[] = [],
): Promise<PieceOnDisk[]> {
  const pieces: PieceOnDisk[] = [];
  // Only finished pieces: a file still being written ends in its temporary suffix, not .hist.
  const names = (await storage.list(`${folder}/history`))
    .filter((entry) => !entry.isFolder && /^[0-9a-f]{64}\.hist$/.test(entry.name))
    .map((entry) => entry.name);
  for (const name of names) {
    const path = `${folder}/history/${name}`;
    try {
      pieces.push({ name, piece: await decodeArchivePiece(await storage.read(path), name) });
    } catch (error) {
      if (!(error instanceof VaultFileError)) throw error;
      skipped.push({ path, problem: error.problem });
    }
  }
  return pieces;
}

/**
 * True when two versions hold the same operations of the same writers.
 */
export function sameVersion(left: HistoryVersion, right: HistoryVersion): boolean {
  const leftKeys = Object.keys(left).filter((key) => (left[key] ?? 0) > 0);
  const rightKeys = Object.keys(right).filter((key) => (right[key] ?? 0) > 0);
  return leftKeys.length === rightKeys.length &&
    leftKeys.every((key) => Object.hasOwn(right, key) && right[key] === left[key]);
}

/**
 * The pieces that lead from the empty board to `to`, in order, or null when the pieces on disk
 * do not reach it. Where two pieces end at the same version, the one reaching furthest back
 * (the fewest operations at its start) is taken, so a folded piece is chosen over the pieces it
 * replaces, then the one with the smaller name, so every device follows the same chain.
 */
export function archiveChain(
  pieces: readonly PieceOnDisk[],
  to: HistoryVersion,
): PieceOnDisk[] | null {
  const byName = [...pieces].sort((left, right) =>
    operationCount(left.piece.from) - operationCount(right.piece.from) ||
    (left.name < right.name ? -1 : left.name > right.name ? 1 : 0)
  );
  const chain: PieceOnDisk[] = [];
  let at = to;
  // Each step moves to an earlier version, so a chain is never longer than the pieces.
  while (Object.values(at).some((count) => count > 0)) {
    if (chain.length >= pieces.length) return null;
    const step = byName.find((candidate) => sameVersion(candidate.piece.to, at));
    if (step === undefined || sameVersion(step.piece.from, at)) return null;
    chain.unshift(step);
    at = step.piece.from;
  }
  return chain;
}

/**
 * How many operations a version holds, all writers together.
 */
function operationCount(version: HistoryVersion): number {
  return Object.values(version).reduce((sum, count) => sum + count, 0);
}

/**
 * The pieces a replay of a thinned board needs (ADR-0064): those leading from the empty board to
 * `start`, where the board's kept history begins, each as its file name and bytes, in order.
 * Empty for a board that keeps its whole history (an empty `start`), when the pieces on disk do
 * not reach `start`, or when together they are larger than a replay takes; the replay then
 * starts at the cut, with the board as it was there.
 */
export async function archiveFilesTo(
  storage: VaultStorage,
  folder: string,
  start: HistoryVersion,
): Promise<ReplayArchive> {
  if (!Object.values(start).some((count) => count > 0)) return [];
  // A piece a folded one replaced may be removed between the listing and the read; the chain
  // is then worked out again, through the folded piece.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await readChainTo(storage, folder, start);
    } catch (error) {
      if (!(error instanceof StorageMissingError)) throw error;
    }
  }
  return [];
}

/**
 * The files of the chain leading to `start`, or none when there is none or it is too large.
 */
async function readChainTo(
  storage: VaultStorage,
  folder: string,
  start: HistoryVersion,
): Promise<ReplayArchive> {
  const chain = archiveChain(await listArchivePieces(storage, folder), start);
  if (chain === null) return [];
  const files: { name: string; bytes: Uint8Array }[] = [];
  let total = 0;
  for (const { name } of chain) {
    const bytes = await storage.read(`${folder}/history/${name}`);
    total += bytes.byteLength;
    if (total > MAX_REPLAY_BYTES) return [];
    files.push({ name, bytes });
  }
  return files;
}

/**
 * The changes an archive holds, for a replay of a thinned board: the pieces read and checked
 * again (their names, hashes and fields), and their checkpoints turned into changes, in order.
 * Null when a piece cannot be read or the pieces do not lead from the empty board to `start`.
 */
export async function archivedChanges(
  files: ReplayArchive,
  start: HistoryVersion,
): Promise<HistoryChange[] | null> {
  const pieces: PieceOnDisk[] = [];
  for (const { name, bytes } of files) {
    try {
      pieces.push({ name, piece: await decodeArchivePiece(bytes, name) });
    } catch (error) {
      if (!(error instanceof VaultFileError)) throw error;
      return null;
    }
  }
  const chain = archiveChain(pieces, start);
  if (chain === null || chain.length !== pieces.length) return null;
  return chain.flatMap(({ piece }) => piece.checkpoints.flatMap(changesOfCheckpoint));
}

/**
 * A checkpoint as replay steps: one per change the hour had, with its time and message, the
 * last of them carrying what the hour touched as it was at the hour's end. So the timeline
 * still lists every change and who made it, and the board moves once an hour. A checkpoint
 * that lists no change still moves the board, as one change at the hour.
 */
export function changesOfCheckpoint(checkpoint: Checkpoint): HistoryChange[] {
  const blocks = new Map<string, HistoryBlock | null>();
  for (const { id, block } of checkpoint.blocks) {
    blocks.set(id, block === null ? null : readArchivedBlock(id, block));
  }
  const texts = new Map<string, string>();
  const formats = new Map<string, TextFormat>();
  for (const { id, text: body, ...kept } of checkpoint.texts) {
    texts.set(id, body);
    // What a text takes is its block's to say, which every checkpoint that holds the text holds too.
    const format = readArchivedFormat(blocks.get(id)?.kind, body, kept);
    if (format.marks !== undefined || format.lines !== undefined) formats.set(id, format);
  }
  const connectors = new Map<string, HistoryConnector | null>(
    checkpoint.connectors.map(({ id, connector }) => [
      id,
      connector === null ? null : {
        ...connector,
        z: connector.z ?? "",
        fromAnchor: connector.fromAnchor ?? "auto",
        toAnchor: connector.toAnchor ?? "auto",
      },
    ]),
  );
  const listed = checkpoint.changes.length > 0
    ? checkpoint.changes
    : [{ time: checkpoint.hour, message: null }];
  const last = listed.length - 1;
  // Archived changes name no operations: the version after them is the piece's `to`.
  return listed.map((change, index) => ({
    peer: "0",
    counter: 0,
    length: 0,
    time: change.time,
    message: change.message,
    blocks: index === last ? blocks : new Map<string, HistoryBlock | null>(),
    texts: index === last ? texts : new Map<string, string>(),
    ...(index === last && formats.size > 0 ? { formats } : {}),
    connectors: index === last ? connectors : new Map<string, HistoryConnector | null>(),
  }));
}
