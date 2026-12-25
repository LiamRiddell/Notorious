/**
 * @module
 * The crash journal (docs/architecture/core.md, "Nothing is lost when the app crashes",
 * ADR-0032). A board's changes reach the vault as a chunk half a second after a burst, so a
 * crash of the whole app could lose that half second. The vault worker therefore also appends
 * every batch it receives, as it arrives, to a journal for that board in the app data folder
 * (`journal/<vault id>/<board id>.journal`, never inside the vault, so it never syncs), clears
 * it once the batch is in a chunk, and reads it back into the board the next time it opens.
 *
 * Each record is the batch's length (4 bytes), an FNV-1a checksum of it (4 bytes) and the
 * batch's Loro update bytes. Reading stops at the first record that is cut short or does not
 * match its checksum, so a journal cut off by a crash in the middle of a write gives back every
 * whole record before it.
 *
 * Three rules keep a batch from being in neither place (#4342):
 *
 * - **A batch moves one way: the chunk is written first and the journal emptied after.** Whoever
 *   reads both reads the journal first and the chunks after it. A batch that has left the journal by
 *   then is in a chunk, and the chunks are not read yet. The other way round, a batch moved between
 *   the two reads is found in neither.
 * - **What the open document lacks stays in the journal.** A save writes what the document holds, so
 *   a batch the document could not take in, or a whole journal that could not be read as it opened,
 *   is in no chunk after it. Those are noted (`journalGaps.ts`), and `clear` leaves them.
 * - **A worker asked to stop changes no journal any more.** A busy worker runs on for a while after
 *   it is ended (ADR-0451), and the one that replaces it writes to the same journal. The board worker
 *   sends the new one every change it lacks, so what the old one leaves out is not missed.
 *
 * ```mermaid
 * flowchart LR
 *   BATCH["a batch arrives"] --> APPEND["journal record"] --> DONE["the writer is told done"]
 *   APPEND --> CHUNK["chunk written and flushed"] --> CLEAR["emptied, but for what is lacked"]
 *   OPEN["the board opens"] --> FIRST["1. read the journal"] --> SECOND["2. read the chunks"]
 * ```
 */
import { stopRequested } from "@notorious/protocol";
import { ArgumentError } from "@notorious/validation/errors";
import { loggedFallback } from "@notorious/validation/errorReports";
import { join } from "@std/path";
import { ID_PATTERN, newId } from "./ids.ts";
import { JournalGaps, type JournalRead, tryRead } from "./journalGaps.ts";

/**
 * The bytes before each record's update: its length and its checksum.
 */
export const RECORD_HEADER = 8;

/**
 * The most one board's journal holds before it refuses more; the chunks still save, and the
 * vault's health says the journal is full until a save clears it.
 */
export const MAX_JOURNAL_BYTES = 64 * 1024 * 1024;

/**
 * The ending of a journal file.
 */
export const JOURNAL_SUFFIX = ".journal";

/**
 * What the vault's health says while a board's journal is full.
 */
export const JOURNAL_FULL = "the crash journal is full";

/**
 * The ending of a journal being written, before it is moved over the journal it replaces.
 */
export const WRITING_SUFFIX = ".writing";

/**
 * How the vault's health words a crash journal's problem: a full journal says so, anything else
 * is a write that failed.
 */
export function journalProblem(problem: string | null): string | null {
  if (problem === null || problem === JOURNAL_FULL) return problem;
  return `the crash journal could not be written: ${problem}`;
}

/**
 * FNV-1a over `bytes`, as a 32-bit number.
 */
export function checksum(bytes: Uint8Array): number {
  let hash = 0x811c9dc5;
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return hash;
}

/**
 * One record: its header and the update.
 */
export function encodeRecord(update: Uint8Array): Uint8Array {
  const record = new Uint8Array(RECORD_HEADER + update.byteLength);
  const view = new DataView(record.buffer);
  view.setUint32(0, update.byteLength, true);
  view.setUint32(4, checksum(update), true);
  record.set(update, RECORD_HEADER);
  return record;
}

/**
 * Every whole record in a journal, in order, stopping at the first cut short or damaged.
 */
export function decodeRecords(bytes: Uint8Array): Uint8Array[] {
  const records: Uint8Array[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  while (at + RECORD_HEADER <= bytes.byteLength) {
    const length = view.getUint32(at, true);
    const sum = view.getUint32(at + 4, true);
    const end = at + RECORD_HEADER + length;
    if (end > bytes.byteLength) break;
    const update = bytes.subarray(at + RECORD_HEADER, end);
    if (checksum(update) !== sum) break;
    records.push(update.slice());
    at = end;
  }
  return records;
}

/**
 * How many bytes at the start of `bytes` are whole records: where the first record that is cut
 * short or does not match its checksum begins, or all of `bytes` when every record is whole.
 */
export function wholeLength(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  while (at + RECORD_HEADER <= bytes.byteLength) {
    const end = at + RECORD_HEADER + view.getUint32(at, true);
    if (end > bytes.byteLength) break;
    if (checksum(bytes.subarray(at + RECORD_HEADER, end)) !== view.getUint32(at + 4, true)) break;
    at = end;
  }
  return at;
}

/**
 * Adds bytes to the end of a journal file, making the file if it is not there. Tests stand a
 * disk that fills up partway in its place.
 */
export type AppendBytes = (path: string, bytes: Uint8Array) => Promise<void>;

/**
 * Records joined end to end, as one write.
 */
function joined(records: readonly Uint8Array[]): Uint8Array {
  if (records.length === 1 && records[0] !== undefined) return records[0];
  const bytes = new Uint8Array(records.reduce((total, record) => total + record.byteLength, 0));
  let at = 0;
  for (const record of records) {
    bytes.set(record, at);
    at += record.byteLength;
  }
  return bytes;
}

/**
 * Replaces the journal at `path` with `bytes`, written beside it and then moved over it, so a crash
 * in the middle of a write leaves the previous journal whole. The file beside it is named by
 * `worker`, so a vault worker that was replaced while it wrote never writes into the one of the
 * worker that took its place, and a worker asked to stop meanwhile moves nothing.
 */
export async function replaceJournal(
  path: string,
  bytes: Uint8Array,
  worker: string,
): Promise<void> {
  const writing = `${path}.${worker}${WRITING_SUFFIX}`;
  await Deno.writeFile(writing, bytes);
  if (stopRequested()) await Deno.remove(writing);
  else await Deno.rename(writing, path);
}

/**
 * Batches of one board waiting to be written together, and whether that write went through.
 */
interface JournalGroup {
  readonly records: Uint8Array[];
  cost: number;
  written: Promise<boolean>;
}

/**
 * Whether `error` says that no journal is there: the file is missing, or a file stands where its
 * folder should be, in which case there can't be one. Windows calls both a missing file, Linux and
 * macOS tell them apart. Neither is a journal that is there and can't be read (journalGaps.ts):
 * taken for one, it would keep back every write, and the vault's health would never say that the
 * journal can't be written (#4524).
 */
export function isJournalAbsent(error: unknown): boolean {
  return error instanceof Deno.errors.NotFound || error instanceof Deno.errors.NotADirectory;
}

/**
 * Every whole record in the journal at `path`, or none when there is no file.
 */
async function wholeRecords(path: string): Promise<Uint8Array[]> {
  try {
    return decodeRecords(await Deno.readFile(path));
  } catch (error) {
    if (isJournalAbsent(error)) return [];
    throw error;
  }
}

/**
 * One vault's crash journal: a file per board in the folder the core gave the vault worker.
 */
export class BoardJournal {
  readonly folder: string;
  /**
   * Each board's appends, in order, so two never interleave.
   */
  readonly #writes = new Map<string, Promise<void>>();
  /**
   * Each board's batches waiting for the write under way to finish, written next as one.
   */
  readonly #groups = new Map<string, JournalGroup>();
  /**
   * Whether the folder was made, so each write after the first is one file append.
   */
  #folderMade = false;
  readonly #sizes = new Map<string, number>();
  /**
   * Boards whose journal reached the cap and refused a batch, until a save clears them.
   */
  readonly #full = new Set<string>();
  /**
   * Why the last append (or a later clear) failed, a full disk say, or null once an append or a
   * removal goes through.
   */
  #failure: string | null = null;
  readonly #appendBytes: AppendBytes;
  /**
   * Boards whose journal file was checked, since the last failed append, to end in a whole record.
   * A record cut off by a crash or a full disk would hide every record written after it, because
   * reading stops at the first one that is cut short (#3934).
   */
  readonly #whole = new Set<string>();
  /**
   * Names the files this worker writes beside a journal, so no other worker writes to them.
   */
  readonly #worker = newId();
  /**
   * What the open documents lack of their journals, which `clear` leaves in the files.
   */
  readonly gaps: JournalGaps = new JournalGaps();

  /**
   * Why the journal is not protecting every batch: a write that failed (a full disk say), or
   * a board whose journal is full. Null when it is. The vault's health reports it.
   */
  get problem(): string | null {
    if (this.#failure !== null) return this.#failure;
    return this.#full.size > 0 ? JOURNAL_FULL : null;
  }

  /**
   * @param folder The folder of the vault's journals.
   * @param appendBytes Adds bytes to a file's end; the file system's own append when left out.
   */
  constructor(
    folder: string,
    appendBytes: AppendBytes = (path, bytes) =>
      Deno.writeFile(path, bytes, { append: true, create: true }),
  ) {
    this.folder = folder;
    this.#appendBytes = appendBytes;
  }

  /**
   * The journal file of a board, refusing anything that is not a vault id.
   */
  pathOf(board: string): string {
    if (!ID_PATTERN.test(board)) {
      throw new ArgumentError({
        message: "a journal is named by a board's vault id",
        context: { argument: "board" },
      });
    }
    return join(this.folder, `${board}${JOURNAL_SUFFIX}`);
  }

  /**
   * Appends a batch to a board's journal, after the batches before it. A failed append is
   * remembered and the next one tries again; the chunk saves either way. A batch that would
   * take the journal past its cap is refused honestly: the journal says it is full until a
   * save clears it, and the vault's health shows that (#1122). Answers true once the record is
   * in the file, and false for a batch that was refused or could not be written, and in a worker
   * asked to stop (ADR-0317).
   *
   * Batches that arrive while a write is under way go out together in the next write, one
   * file append for the group, so a writer's answer, which waits for its record, stays quick
   * when many writers edit at once.
   */
  append(board: string, update: Uint8Array): Promise<boolean> {
    const path = this.pathOf(board);
    const cost = RECORD_HEADER + update.byteLength;
    const size = (this.#sizes.get(board) ?? 0) + cost;
    if (size > MAX_JOURNAL_BYTES) {
      this.#full.add(board);
      return Promise.resolve(false);
    }
    this.#sizes.set(board, size);
    const waiting = this.#groups.get(board);
    if (waiting !== undefined) {
      waiting.records.push(encodeRecord(update));
      waiting.cost += cost;
      return waiting.written;
    }
    const group: JournalGroup = {
      records: [encodeRecord(update)],
      cost,
      written: Promise.resolve(false),
    };
    this.#groups.set(board, group);
    const previous = this.#writes.get(board) ?? Promise.resolve();
    group.written = previous.then(async () => {
      // From here on, a new batch starts the next group.
      if (this.#groups.get(board) === group) this.#groups.delete(board);
      // The folder is made once; a failure makes it again next time, in case it was removed.
      if (!this.#folderMade) await Deno.mkdir(this.folder, { recursive: true });
      this.#folderMade = true;
      await this.#cutOffTail(board, path);
      if (stopRequested()) return false;
      await this.#appendBytes(path, joined(group.records));
      this.#failure = null;
      return true;
    }).catch((error) => {
      this.#folderMade = false;
      // Part of the record may be on the disk; the next append looks before it adds more.
      this.#whole.delete(board);
      // Bytes that were never written do not count toward the cap.
      this.#sizes.set(board, Math.max(0, (this.#sizes.get(board) ?? 0) - group.cost));
      // A journal another program holds is known already, as one the document opened without.
      if (!this.gaps.isUnread(board)) {
        this.#failure = error instanceof Error ? error.message : String(error);
      }
      return false;
    });
    this.#writes.set(board, group.written.then(() => {}));
    return group.written;
  }

  /**
   * Cuts a record that a crash or a full disk left half written off the end of a board's journal,
   * once for each board and again after a failed append, so a record written after it is never
   * hidden behind it. The whole records before it are not touched. A worker asked to stop cuts
   * nothing: what it read may be the journal from before its replacement wrote to it.
   */
  async #cutOffTail(board: string, path: string): Promise<void> {
    if (this.#whole.has(board)) return;
    let bytes: Uint8Array;
    try {
      bytes = await Deno.readFile(path);
    } catch (error) {
      // No journal yet: nothing to cut off.
      if (!isJournalAbsent(error)) throw error;
      this.#whole.add(board);
      return;
    }
    const whole = wholeLength(bytes);
    if (stopRequested()) return;
    if (whole < bytes.byteLength) await Deno.truncate(path, whole);
    this.#whole.add(board);
  }

  /**
   * Every whole batch in a board's journal, or none.
   */
  async read(board: string): Promise<Uint8Array[]> {
    await this.#writes.get(board);
    return await wholeRecords(this.pathOf(board));
  }

  /**
   * What a board's journal holds as the board opens, or why it can't be read, which is logged.
   */
  tryRead(board: string): Promise<JournalRead> {
    return tryRead(() => this.read(board));
  }

  /**
   * Reads a journal again that could not be read as its document opened. What it holds is noted as
   * read late (`gaps`), for an open board to take in.
   */
  readAgain(board: string): Promise<void> {
    const path = this.pathOf(board);
    return this.#inTurn(board, () => this.gaps.readAgain(board, () => wholeRecords(path)));
  }

  /**
   * Notes that `board` closed, once every write and clear asked for is done: what it lacked of its
   * journal is in the file, and is read when it next opens.
   */
  release(board: string): Promise<void> {
    return this.#inTurn(board, () => {
      this.gaps.close(board);
      return Promise.resolve();
    });
  }

  /**
   * Empties a board's journal once its batches are in a chunk, and lifts the cap. The removal
   * joins the board's chain of writes, so a batch appended after this call is written after the
   * removal and is never deleted with the batches it was not saved with (#1120); the caller
   * clears only when no batch came in after the save began. A journal that cannot be removed is
   * remembered like a failed append, never a failed save: its batches are in the chunk, and
   * reading them back again changes nothing. What the open board lacks of its journal is in no
   * chunk, so it stays: a journal that could not be read as it is, and one that was read with the
   * records the board could not take in.
   */
  clear(board: string): Promise<void> {
    const path = this.pathOf(board);
    // Batches waiting now are written before the removal; any after it start a new group.
    this.#groups.delete(board);
    this.#sizes.delete(board);
    this.#full.delete(board);
    return this.#inTurn(board, async () => {
      // The worker that takes this one's place may have written to the journal already. Left as it
      // is, it is read back the next time the board opens, which changes nothing.
      if (stopRequested() || this.gaps.isUnread(board)) return;
      const kept = this.gaps.kept(board);
      try {
        if (kept.length === 0) await Deno.remove(path);
        else await replaceJournal(path, joined(kept.map(encodeRecord)), this.#worker);
        this.#failure = null;
      } catch (error) {
        if (kept.length === 0 && isJournalAbsent(error)) return;
        this.#failure = error instanceof Error ? error.message : String(error);
      }
    });
  }

  /**
   * Runs `step` after every write, clear and reading asked for before it on `board`'s journal.
   */
  #inTurn(board: string, step: () => Promise<void>): Promise<void> {
    const next = (this.#writes.get(board) ?? Promise.resolve()).then(step);
    this.#writes.set(board, next);
    return next;
  }

  /**
   * Removes the journals of boards no longer in the vault, and anything else that is not a
   * board's journal.
   */
  async prune(known: ReadonlySet<string>): Promise<void> {
    let entries: Deno.DirEntry[];
    try {
      entries = await Array.fromAsync(Deno.readDir(this.folder));
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return;
      throw error;
    }
    for (const entry of entries) {
      const board = entry.name.endsWith(JOURNAL_SUFFIX)
        ? entry.name.slice(0, -JOURNAL_SUFFIX.length)
        : "";
      if (entry.isFile && ID_PATTERN.test(board) && known.has(board)) continue;
      // Only plain files are removed; a folder or a link someone put here is left alone.
      // A file already gone is passed over; any other failure to remove it is logged.
      if (entry.isFile) {
        await Deno.remove(join(this.folder, entry.name)).catch((error) =>
          loggedFallback(error, undefined, "vault-worker", Deno.errors.NotFound)
        );
      }
    }
  }
}
