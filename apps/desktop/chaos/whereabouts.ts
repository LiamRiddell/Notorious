/**
 * @module
 * Where a note is, read from the vault's own files at the end of a chaos run (#4096). A run that
 * finds a note missing, or a replica that differs, cannot tell from the core's board alone whether
 * the edit is safe: it may be in a chunk, in the crash journal, in the core's board or in a
 * writer's replica, and each says something else is wrong. This reads the files themselves, with no
 * help from the vault worker that wrote them, and says which of them hold each note.
 *
 * The vault worker may be running while the files are read, and it moves a note one way only: the
 * chunk is written first and the journal emptied after. So the journal is read first and the
 * chunks after it. A note that leaves the journal before it is read is in a chunk by then, and the
 * chunks are not read yet. Read the other way round, a note moved between the two reads is found in
 * neither while it is safe on the disk.
 *
 * ```mermaid
 * flowchart LR
 *   NOTE["a note told done"] --> CHUNK["a chunk or a snapshot"]
 *   NOTE --> JOURNAL["the crash journal"]
 *   NOTE --> CORE["the core's board"]
 *   NOTE --> CLIENT["a writer's replica"]
 *   CHUNK --> FRESH["a fresh start finds it"]
 *   JOURNAL --> FRESH
 * ```
 */
import { join } from "@std/path";
import { Board, CrdtDocument } from "@notorious/model";
import {
  boardFolder,
  decodeRecords,
  DocumentStore,
  JOURNAL_SUFFIX,
  LocalFolderStorage,
  newId,
  wholeLength,
} from "@notorious/vault";
import { fallbackWhenExpected } from "@notorious/validation/errors";
import { loggedFallback } from "@notorious/validation/errorReports";

/**
 * What a board's files hold at one moment.
 */
export interface BoardFiles {
  /**
   * The ids of the notes the board's chunks and snapshots hold.
   */
  readonly chunks: ReadonlySet<string>;
  /**
   * The ids of the notes the crash journal's records add to the chunks': edits kept only there.
   */
  readonly journal: ReadonlySet<string>;
  /**
   * The bytes at the journal's end that no whole record holds: a write that was cut off.
   */
  readonly tornBytes: number;
  /**
   * Why the files could not be read, or null when they were.
   */
  readonly unreadable: string | null;
}

/**
 * The files of a board that could not be read, with the reason.
 */
function unreadable(reason: string): BoardFiles {
  return { chunks: new Set(), journal: new Set(), tornBytes: 0, unreadable: reason };
}

/**
 * The ids of the notes a document's board holds.
 */
function noteIds(document: CrdtDocument): Set<string> {
  return new Set(Board.open(document).blockIds());
}

/**
 * The folder under `root` that holds a vault (the one with a `notorious.json`), or null.
 */
async function vaultFolderIn(root: string): Promise<string | null> {
  for await (const entry of Deno.readDir(root)) {
    if (!entry.isDirectory) continue;
    const manifest = join(root, entry.name, "notorious.json");
    const found = await Deno.stat(manifest).then(
      () => true,
      (error) => loggedFallback(error, false, "process", Deno.errors.NotFound),
    );
    if (found) return join(root, entry.name);
  }
  return null;
}

/**
 * The bytes of a board's crash journal under `journalFolder`, which keeps one folder for each
 * vault; empty when there is none. A journal that is there and cannot be read throws, since what
 * it holds is then not known and must never read as nothing.
 */
async function journalBytes(journalFolder: string, board: string): Promise<Uint8Array> {
  const none: Deno.DirEntry[] = [];
  const folders = await Array.fromAsync(Deno.readDir(journalFolder)).catch((error) =>
    fallbackWhenExpected(error, none, Deno.errors.NotFound)
  );
  for (const entry of folders) {
    if (!entry.isDirectory) continue;
    const path = join(journalFolder, entry.name, `${board}${JOURNAL_SUFFIX}`);
    const bytes = await Deno.readFile(path).catch((error) =>
      fallbackWhenExpected(error, null, Deno.errors.NotFound)
    );
    if (bytes !== null) return bytes;
  }
  return new Uint8Array();
}

/**
 * Reads a board's crash journal, then its chunks and snapshots, and answers the notes each holds.
 * The journal's notes are those its whole records add to what the chunks hold. Nothing is written,
 * and a failure to read is answered as `unreadable`, never thrown: this only explains a run.
 *
 * A note in neither was on the disk nowhere when the journal was read: not in the journal then, and
 * in no chunk even after. The order gives that, with no second read and no wait that could hide a
 * note that is really lost.
 */
export async function readBoardFiles(
  root: string,
  journalFolder: string,
  board: string,
): Promise<BoardFiles> {
  try {
    const vault = await vaultFolderIn(root);
    if (vault === null) return unreadable("no vault folder under the run's root");
    const storage = await LocalFolderStorage.open(vault);
    const folder = boardFolder(board);
    // The journal first and the chunks after: a note only ever moves from the one to the other.
    const bytes = await journalBytes(journalFolder, board);
    const store = await DocumentStore.open(storage, folder, newId());
    const chunks = noteIds(store.document);
    // The journal's records are changes on top of the chunks, so they are read on a copy of them.
    const scratch = CrdtDocument.create();
    scratch.import(store.document.exportSince(null));
    for (const record of decodeRecords(bytes)) scratch.import(record);
    const journal = new Set([...noteIds(scratch)].filter((id) => !chunks.has(id)));
    return { chunks, journal, tornBytes: bytes.byteLength - wholeLength(bytes), unreadable: null };
  } catch (error) {
    return loggedFallback(error, unreadable("the files could not be read"), "process");
  }
}

/**
 * Everything the run knows about where one note is.
 */
export interface NoteFacts {
  readonly note: string;
  /**
   * The writer whose note it is, or null for an id no writer made.
   */
  readonly writer: string | null;
  readonly toldDone: boolean;
  readonly inCore: boolean;
  /**
   * Whether a fresh start's board holds it, or null before one has been made.
   */
  readonly inFreshStart: boolean | null;
  readonly before: BoardFiles;
  readonly after: BoardFiles | null;
  /**
   * The writers whose live replica holds it.
   */
  readonly clients: readonly string[];
}

/**
 * Words for whether something holds the note.
 */
function yesNo(held: boolean): string {
  return held ? "yes" : "no";
}

/**
 * One line that says where a note is: told done or not, then the core's board, the chunks and the
 * journal as they were before the core closed, the chunks after it closed, a fresh start's board,
 * and the replicas that hold it.
 */
export function describeNote(facts: NoteFacts): string {
  const files = facts.before.unreadable === null
    ? `chunks ${yesNo(facts.before.chunks.has(facts.note))}, journal ${
      yesNo(facts.before.journal.has(facts.note))
    }`
    : `files unreadable (${facts.before.unreadable})`;
  const closed = facts.after === null
    ? ""
    : `; after the core closed, chunks ${yesNo(facts.after.chunks.has(facts.note))}`;
  const fresh = facts.inFreshStart === null ? "" : `; fresh start ${yesNo(facts.inFreshStart)}`;
  const author = facts.writer === null
    ? "no writer's"
    : `${facts.writer}'s, ${facts.toldDone ? "told done" : "never told done"}`;
  const clients = facts.clients.length === 0 ? "none" : facts.clients.join(" ");
  return `${facts.note} (${author}): core ${
    yesNo(facts.inCore)
  }; before the core closed, ${files}${closed}${fresh}; replicas holding it: ${clients}`;
}

/**
 * The most notes a report spells out for one kind of problem, so a run that went badly is still
 * a report a person can read.
 */
export const MOST_SPELLED_OUT = 12;

/**
 * Describes up to `MOST_SPELLED_OUT` of `notes`, and counts the rest.
 */
export function describeSome(
  notes: readonly string[],
  facts: (note: string) => NoteFacts,
): string[] {
  const lines = notes.slice(0, MOST_SPELLED_OUT).map((note) => describeNote(facts(note)));
  if (notes.length > MOST_SPELLED_OUT) {
    lines.push(`... and ${notes.length - MOST_SPELLED_OUT} more`);
  }
  return lines;
}
