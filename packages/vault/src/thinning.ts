/**
 * @module
 * Thinning a board's history past the vault's retention setting (ADR-0064, #352). Compaction
 * calls on it when it writes a board's snapshot: the changes older than the setting allows are
 * kept as hourly checkpoints in an archive piece, and the snapshot keeps the board whole but
 * its changes only after the cut. Who did what, and when, stays in the piece.
 *
 * ```mermaid
 * flowchart LR
 *   SPANS["The board's changes,<br/>in the reader's order"] --> CUT["The cut: the longest prefix<br/>older than the setting,<br/>held back by every writer"]
 *   WRITERS["Each writer's last chunk:<br/>what it builds on"] --> CUT
 *   CUT --> THIN["Thinned snapshot at the cut<br/>(Loro may start it earlier)"]
 *   THIN -->|"its real start"| PIECE["Archive piece:<br/>from the last cut to this one"]
 *   PIECE -->|"written first"| SNAPSHOT["Then the snapshot"]
 * ```
 *
 * Everything here is plain code over the board's own changes: the clock is the board's latest
 * change, never the device's, so every device with the same changes and the same setting cuts
 * at the same place and writes the same files.
 *
 * A device holds the cut back while it may still send an edit built on what it has seen: its last
 * chunk does, and so does the seen mark of a device that only reads (ADR-0491). A hold does not
 * last for ever. One that is older than the retention and `AWAY_GRACE_DAYS` more is let go, as is
 * the hold of a device the ledger revoked or never admitted; the device that comes back past that
 * rebases its edits onto the thinned board (#1752) instead of having them refused.
 */
import { CrdtDocument, type CrdtVersion, type HistorySpan, historySpans } from "@notorious/model";
import { latestSeen } from "./seen.ts";
import { trustOf, type VaultTrust } from "./trust.ts";
import { type Retention, retentionDays } from "@notorious/protocol";
import {
  type ArchivePiece,
  buildArchivePiece,
  hourOf,
  sameVersion,
  versionAfter,
  writeArchivePiece,
} from "./archive.ts";
import { type DocumentStore, listChunkNumbers } from "./document.ts";
import { chunkName, decodeChunk, VaultFileError } from "./files.ts";
import { StorageMissingError } from "@notorious/storage";

/**
 * A day, in milliseconds.
 */
const DAY_MS = 86_400_000;

/**
 * How far past the last cut a new cut must be before a board is thinned again, so thinning
 * runs a few times a month rather than at every save.
 */
export const THIN_AT_MOST_EVERY_MS = DAY_MS;

/**
 * How many days beyond the vault's retention a device that is away holds the cut back (ADR-0491).
 * A busy board (1,500 edits a day) keeps about 15 KB of unthinned history a day, so the longest a
 * hold can cost is about 1.4 MB a board; a device away longer is rebased on its return. One name,
 * so a longer grace is a one line change.
 */
export const AWAY_GRACE_DAYS = 90;

/**
 * The grace, in milliseconds.
 */
export const AWAY_GRACE_MS = AWAY_GRACE_DAYS * DAY_MS;

/**
 * What stops the cut at a device's last view of the board: the version its next edit will build
 * on at least, and whether the hold lets go once the device has been away long enough. A hold of a
 * chunk that cannot be read never lets go, since nothing says how long ago it was.
 */
export interface Hold {
  readonly limit: CrdtVersion;
  readonly expires: boolean;
}

/**
 * A hold as `chooseCut` takes it: a `Hold`, or a plain version, which expires.
 */
export type HoldOrVersion = Hold | CrdtVersion;

/**
 * A hold, whichever way it was given.
 */
function asHold(given: HoldOrVersion): Hold {
  // Peers in a version are numbers in text, so these two names never collide with one.
  if (isHold(given)) return given;
  // A version of nothing says no more than an unreadable chunk does, so it never lets go.
  return { limit: given, expires: Object.keys(given).length > 0 };
}

/**
 * Whether a value is a `Hold` and not a plain version.
 */
function isHold(given: HoldOrVersion): given is Hold {
  return Object.hasOwn(given, "limit") && Object.hasOwn(given, "expires");
}

/**
 * The time of the newest change a version holds: the latest of what the board's start holds and of
 * each listed change the version includes.
 */
function heldAt(limit: CrdtVersion, order: readonly HistorySpan[], startTime: number): number {
  let newest = Number.isFinite(startTime) ? Math.max(0, startTime) : 0;
  for (const span of order) {
    if (
      !Number.isFinite(span.time) || span.counter + span.length > operationsOf(limit, span.peer)
    ) {
      continue;
    }
    newest = Math.max(newest, span.time);
  }
  return newest;
}

/**
 * How long a retention choice keeps every change, in milliseconds, or null for forever.
 */
export function retentionMs(retention: Retention): number | null {
  const days = retentionDays(retention);
  return days === null ? null : days * DAY_MS;
}

/**
 * How many of a board's changes, in the reader's order, to thin: the longest prefix in which
 * every change is older than the latest change's time less the retention, rounded down to the
 * hour, and which every device that still holds the cut builds on (`Hold`). None when the setting keeps every
 * change, or the cut would be less than a day past the last one (`startTime`, the latest time
 * the board's start holds).
 */
export function chooseCut(
  order: readonly HistorySpan[],
  startTime: number,
  retention: number | null,
  writers: readonly HoldOrVersion[],
  grace: number = AWAY_GRACE_MS,
): number {
  if (retention === null || !Number.isFinite(retention) || retention <= 0) return 0;
  let latest = Number.isFinite(startTime) ? Math.max(0, startTime) : 0;
  for (const span of order) if (Number.isFinite(span.time)) latest = Math.max(latest, span.time);
  const threshold = hourOf(latest - retention);
  if (threshold - Math.max(0, startTime) < THIN_AT_MOST_EVERY_MS) return 0;
  // A device away past the retention and the grace no longer holds the cut (ADR-0491).
  const holding = writers.map(asHold).filter((hold) =>
    !hold.expires || heldAt(hold.limit, order, startTime) >= threshold - grace
  );
  let count = 0;
  for (const span of order) {
    // A time that is not a real time is never older than the threshold.
    if (!Number.isFinite(span.time) || span.time >= threshold) break;
    // A writer whose next edit would build on less than this change holds the cut before it.
    const end = span.counter + span.length;
    if (holding.some((hold) => end > operationsOf(hold.limit, span.peer))) break;
    count++;
  }
  return count;
}

/**
 * How many of a writer's operations a version holds, reading only the version's own fields.
 */
function operationsOf(version: CrdtVersion, peer: string): number {
  return Object.hasOwn(version, peer) ? version[peer] ?? 0 : 0;
}

/**
 * The time of a document's latest change, the clock thinning and folding go by: never the
 * device's, so devices agree. 0 for a document with no recorded time.
 */
export function latestChangeTime(document: CrdtDocument): number {
  const { order, startTime } = historySpans(document);
  let latest = Number.isFinite(startTime) ? Math.max(0, startTime) : 0;
  for (const span of order) if (Number.isFinite(span.time)) latest = Math.max(latest, span.time);
  return latest;
}

/**
 * What each device of a board builds on (ADR-0491): for every admitted, unrevoked replica with a
 * change folder, the version its last chunk's changes depend on, read from the document that
 * holds them; and for every other one that leaves seen marks, the version of its newest mark, so a
 * device that only reads holds the cut as one that writes does. A device the ledger revoked or
 * never admitted holds nothing: its late chunks are refused by name. A writer whose last chunk
 * cannot be read holds the cut at nothing, for good, so it is never thinned past.
 */
export async function writerHolds(store: DocumentStore): Promise<Hold[]> {
  const trust = trustOf(store.storage);
  const holds: Hold[] = [];
  for (const entry of await store.storage.list(`${store.folder}/changes`)) {
    if (!entry.isFolder || !mayHold(trust, entry.name)) continue;
    const numbers = await listChunkNumbers(store.storage, store.folder, entry.name);
    const last = numbers.at(-1);
    if (last === undefined) continue;
    holds.push(await lastChunkHold(store, entry.name, last));
  }
  for (const entry of await store.storage.list(`${store.folder}/seen`)) {
    if (!entry.isFolder || entry.name === store.replica || !mayHold(trust, entry.name)) continue;
    const mark = await latestSeen(store.storage, store.folder, entry.name);
    // A mark that names no version holds nothing: it only ever adds to what chunks hold.
    const limit = mark === null ? null : CrdtDocument.recordOfVersion(mark.version);
    if (limit !== null) holds.push({ limit, expires: true });
  }
  return holds;
}

/**
 * Whether a device's last view holds the cut: the ledger admits it and has not revoked it. A
 * vault with no ledger (an older one, or a test's) holds for every device it finds.
 */
function mayHold(trust: VaultTrust | null, replica: string): boolean {
  return trust === null || trust.ledger.writes(replica);
}

/**
 * What each writer of a board builds on, as plain versions: `writerHolds`' limits.
 */
export async function writerLimits(store: DocumentStore): Promise<CrdtVersion[]> {
  return (await writerHolds(store)).map((hold) => hold.limit);
}

/**
 * The hold of one writer's last chunk: the version it builds on, which lets go after the grace; or
 * the empty version that never lets go when the chunk cannot be read.
 */
async function lastChunkHold(
  store: DocumentStore,
  replica: string,
  number: number,
): Promise<Hold> {
  try {
    const path = `${store.folder}/changes/${replica}/${chunkName(number)}`;
    const bytes = await decodeChunk(await store.storage.read(path), { replica, number });
    const limit = store.document.dependenciesOf(bytes);
    return limit === null ? { limit: {}, expires: false } : { limit, expires: true };
  } catch (error) {
    if (error instanceof VaultFileError || error instanceof StorageMissingError) {
      return { limit: {}, expires: false };
    }
    throw error;
  }
}

/**
 * A board's history thinned: the thinned snapshot's bytes, and the archive piece that keeps
 * what it dropped.
 */
export interface ThinnedHistory {
  readonly state: Uint8Array;
  readonly piece: ArchivePiece;
}

/**
 * Thins a board's state (snapshot bytes) to the cut its changes, the setting and its writers
 * give, or answers null when nothing is to be thinned. Loro may start the thinned snapshot a
 * little earlier than the cut asked for, so the piece runs to where it really starts.
 */
export function thinHistory(
  state: Uint8Array,
  retention: number | null,
  writers: readonly HoldOrVersion[],
): ThinnedHistory | null {
  const document = CrdtDocument.create();
  document.import(state);
  const { start, order, startTime } = historySpans(document);
  const count = chooseCut(order, startTime, retention, writers);
  if (count === 0) return null;
  const thinned = document.exportThinnedSnapshot(versionAfter(start, order.slice(0, count)));
  const reopened = CrdtDocument.create();
  reopened.import(thinned);
  const cut = reopened.historyStart();
  if (sameVersion(cut, start)) return null;
  return { state: thinned, piece: buildArchivePiece(state, count, cut) };
}

/**
 * A content document's state (snapshot bytes) thinned to the cut its changes, the setting and its
 * writers give, or null when nothing is to be thinned. Its plain value is whole either way.
 */
export function thinnedState(
  state: Uint8Array,
  retention: number | null,
  writers: readonly HoldOrVersion[],
): Uint8Array | null {
  const document = CrdtDocument.create();
  document.import(state);
  const { start, order, startTime } = historySpans(document);
  const count = chooseCut(order, startTime, retention, writers);
  if (count === 0) return null;
  return document.exportThinnedSnapshot(versionAfter(start, order.slice(0, count)));
}

/**
 * The step compaction runs on a board's built state when a cut is due: the piece is written
 * first, then the thinned state is handed back for the snapshot, so no history is dropped
 * before its checkpoints are in the vault. Null when nothing is due.
 */
export async function thinningFor(
  store: DocumentStore,
  retention: Retention | null,
): Promise<((state: Uint8Array) => Promise<Uint8Array | null>) | null> {
  const span = retention === null ? null : retentionMs(retention);
  // A board and a content document are thinned (ADR-0404 §2); a board's dropped changes are kept
  // as checkpoints, and a content document's stay in its last snapshot before the cut, until
  // restore by frontiers (#1673) reads content history.
  const kind = store.manifest.kind;
  if (span === null || (kind !== "board" && kind !== "content")) return null;
  const writers = await writerHolds(store);
  // Worked out on the document as opened first, so a board with nothing to thin costs no
  // rebuild of its state.
  const { order, startTime } = historySpans(store.document);
  if (chooseCut(order, startTime, span, writers) === 0) return null;
  return async (state) => {
    if (kind === "content") return thinnedState(state, span, writers);
    const thinned = thinHistory(state, span, writers);
    if (thinned === null) return null;
    await writeArchivePiece(store.storage, store.folder, thinned.piece);
    return thinned.state;
  };
}
