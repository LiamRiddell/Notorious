/**
 * @module
 * Folding a board's archive after a year (ADR-0064, #352): checkpoints older than a year
 * before the board's latest change are merged into one a day. The archive pieces at the start of
 * the board's chain whose checkpoints are all that old are folded into one new piece, which
 * runs over the same versions, and the pieces it replaces are removed by the next compaction,
 * once the new piece has had an idle period to sync.
 *
 * ```mermaid
 * flowchart LR
 *   CHAIN["The chain: pieces from<br/>the empty board to the cut"] --> OLD["The leading pieces<br/>older than a year"]
 *   OLD --> FOLD["One piece, the same span,<br/>one checkpoint a day"]
 *   FOLD -->|"next run"| REMOVE["Remove the pieces<br/>it covers"]
 * ```
 *
 * A folded checkpoint keeps every change's time and message, so who did what is still kept in
 * full; only the board's steps within a day are merged, and its `hour` is the day's start.
 */
import { type Retention } from "@notorious/protocol";
import {
  archiveChain,
  archiveFormatOf,
  type ArchivePiece,
  type Checkpoint,
  type HistoryVersion,
  listArchivePieces,
  type PieceOnDisk,
  sameVersion,
  writeArchivePiece,
} from "./archive.ts";
import type { VaultStorage } from "@notorious/storage";
import { retentionMs } from "./thinning.ts";

/**
 * A day, in milliseconds: the span a folded checkpoint covers.
 */
export const FOLD_DAY_MS = 86_400_000;

/**
 * How old checkpoints grow, before the board's latest change, before they are folded.
 */
export const FOLD_AFTER_MS = 365 * FOLD_DAY_MS;

/**
 * The start of the day (UTC) `time` falls in; a time that is not one reads as day 0.
 */
export function dayOf(time: number): number {
  if (!Number.isFinite(time) || time <= 0) return 0;
  return Math.floor(time / FOLD_DAY_MS) * FOLD_DAY_MS;
}

/**
 * Merges checkpoints, in order, into one for each day: what the day touched as it was at the
 * day's end (a later checkpoint's entry replaces an earlier one's), and every change of the day
 * in order.
 */
export function foldCheckpoints(checkpoints: readonly Checkpoint[]): Checkpoint[] {
  const folded: Checkpoint[] = [];
  let day: { hour: number; parts: Checkpoint[] } | null = null;
  for (const checkpoint of checkpoints) {
    const start = dayOf(checkpoint.hour);
    // Checkpoints run in order, so a day's are next to each other.
    if (day !== null && day.hour === start) {
      day.parts.push(checkpoint);
      continue;
    }
    if (day !== null) folded.push(mergeDay(day.hour, day.parts));
    day = { hour: start, parts: [checkpoint] };
  }
  if (day !== null) folded.push(mergeDay(day.hour, day.parts));
  return folded;
}

/**
 * One day's checkpoints as one, its entries sorted by id as a checkpoint keeps them.
 */
function mergeDay(hour: number, parts: readonly Checkpoint[]): Checkpoint {
  const blocks = new Map<string, Checkpoint["blocks"][number]>();
  const texts = new Map<string, Checkpoint["texts"][number]>();
  const connectors = new Map<string, Checkpoint["connectors"][number]>();
  for (const part of parts) {
    for (const entry of part.blocks) blocks.set(entry.id, entry);
    for (const entry of part.texts) texts.set(entry.id, entry);
    for (const entry of part.connectors) connectors.set(entry.id, entry);
  }
  return {
    hour,
    blocks: byId(blocks),
    texts: byId(texts),
    connectors: byId(connectors),
    changes: parts.flatMap((part) => part.changes),
  };
}

/**
 * A map's values, sorted by key in string order.
 */
function byId<Value>(entries: ReadonlyMap<string, Value>): Value[] {
  return [...entries].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([, value]) => value);
}

/**
 * How many of a chain's leading pieces to fold: the longest run whose every checkpoint is in a
 * day that ended before `latest` less a year, when folding them changes something (two pieces
 * or more, or one with two checkpoints in a day). None otherwise.
 */
export function chooseFold(chain: readonly ArchivePiece[], latest: number): number {
  if (!Number.isFinite(latest)) return 0;
  const before = dayOf(latest - FOLD_AFTER_MS);
  let count = 0;
  for (const piece of chain) {
    const last = piece.checkpoints.at(-1);
    if (last === undefined || dayOf(last.hour) >= before) break;
    count++;
  }
  if (count >= 2) return count;
  const first = chain[0];
  if (count === 1 && first !== undefined) {
    return foldCheckpoints(first.checkpoints).length < first.checkpoints.length ? 1 : 0;
  }
  return 0;
}

/**
 * The pieces folded into one: from the first's start to the last's end, a checkpoint a day.
 */
export function foldPieces(pieces: readonly ArchivePiece[]): ArchivePiece | null {
  const first = pieces[0];
  const last = pieces.at(-1);
  if (first === undefined || last === undefined) return null;
  const checkpoints = foldCheckpoints(pieces.flatMap((piece) => piece.checkpoints));
  return { format: archiveFormatOf(checkpoints), from: first.from, to: last.to, checkpoints };
}

/**
 * True when `inner` holds no operation `outer` does not.
 */
export function versionWithin(inner: HistoryVersion, outer: HistoryVersion): boolean {
  return Object.entries(inner).every(([peer, count]) =>
    count <= (Object.hasOwn(outer, peer) ? outer[peer] ?? 0 : 0)
  );
}

/**
 * The pieces on `chain` that another piece on it runs over: they lead from and to versions
 * inside its span, so it says everything they do.
 */
export function coveredPieces(
  pieces: readonly PieceOnDisk[],
  chain: readonly PieceOnDisk[],
): PieceOnDisk[] {
  return pieces.filter((candidate) =>
    chain.some((cover) =>
      cover.name !== candidate.name &&
      versionWithin(cover.piece.from, candidate.piece.from) &&
      versionWithin(candidate.piece.to, cover.piece.to) &&
      !(sameVersion(cover.piece.from, candidate.piece.from) &&
        sameVersion(cover.piece.to, candidate.piece.to) && cover.name > candidate.name)
    )
  );
}

/**
 * What one folding run did.
 */
export interface FoldResult {
  /**
   * The folded piece written, as a vault path, or null when none was due.
   */
  readonly folded: string | null;
  /**
   * How many pieces a folded piece already on disk covers were removed.
   */
  readonly removedPieces: number;
}

/**
 * Folds a board's archive: removes the pieces that a piece on its chain, on disk before this
 * run (`pieces`), already covers, then writes the folded piece when one is due. `start` is
 * where the board's kept history starts and `latest` the time of its latest change.
 */
export async function foldArchive(
  storage: VaultStorage,
  folder: string,
  pieces: readonly PieceOnDisk[],
  start: HistoryVersion,
  latest: number,
): Promise<FoldResult> {
  const chain = archiveChain(pieces, start);
  if (chain === null) return { folded: null, removedPieces: 0 };
  // Only pieces this run found on disk decide, so a new piece always syncs before it replaces.
  let removedPieces = 0;
  for (const covered of coveredPieces(pieces, chain)) {
    if (await storage.remove(`${folder}/history/${covered.name}`)) removedPieces++;
  }
  const count = chooseFold(chain.map((link) => link.piece), latest);
  const folded = count === 0 ? null : foldPieces(chain.slice(0, count).map((link) => link.piece));
  if (folded === null) return { folded: null, removedPieces };
  return { folded: await writeArchivePiece(storage, folder, folded), removedPieces };
}

/**
 * The pieces a board's folding run starts from, or null when it is not to be folded: only a
 * board, under a setting that thins at all.
 */
export async function piecesToFold(
  storage: VaultStorage,
  folder: string,
  kind: string,
  retention: Retention | null,
): Promise<PieceOnDisk[] | null> {
  if (kind !== "board" || retention === null || retentionMs(retention) === null) return null;
  return await listArchivePieces(storage, folder);
}
