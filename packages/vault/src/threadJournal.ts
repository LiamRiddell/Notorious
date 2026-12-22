/**
 * @module
 * The crash journal of the vault's thread documents (docs/architecture/core.md, "Nothing is
 * lost when the app crashes", ADR-0032, #829). The thread index and each thread's messages
 * reach the vault as a chunk half a second after a burst, as boards do, but no other worker
 * holds a second copy of them while they wait. So after each write to one of them, the vault
 * worker writes that document's unsaved changes to a journal file for it in the app data
 * folder (`journal/<vault id>/threads/`, never inside the vault, so it never syncs), clears it
 * once a save holds them, and reads it back the next time the document opens.
 *
 * Unlike a board's journal, which grows by one record per batch, a thread journal holds two
 * records, replaced whole by each write: the journal's own name, so a journal moved under
 * another document's name is never read into it, then every change since the document's last
 * save. It is written beside its place and then moved over it, so a crash in the middle of a
 * write leaves the previous journal whole. Each record is a board journal's record
 * (journal.ts): its length, an FNV-1a checksum, and its bytes.
 *
 * ```mermaid
 * flowchart LR
 *   CHANGE["A decision, a record or a message"] --> DOCUMENT["The document in memory"]
 *   DOCUMENT -->|"unsaved changes, replacing the last"| JOURNAL[("journal/vault id/threads/name.journal")]
 *   JOURNAL --> ANSWER["The answer"]
 *   DOCUMENT -->|"one chunk, after 500 ms"| VAULT[("Vault folder")]
 *   VAULT -->|"saved, nothing new since"| CLEAR["Journal removed"]
 *   JOURNAL -.->|"next opening, after a crash"| DOCUMENT
 * ```
 *
 * The boundary: a journal is named only by a thread's vault id or by the index's own name,
 * so no name reaches outside its folder, and the board journal's pruning (which removes only
 * files in the folder above) never touches it.
 */
import { ArgumentError, LimitExceededError } from "@notorious/validation/errors";
import { join } from "@std/path";
import { type CrdtDocument, CrdtError } from "@notorious/model";
import { ID_PATTERN } from "./ids.ts";
import { decodeRecords, encodeRecord, JOURNAL_SUFFIX, MAX_JOURNAL_BYTES } from "./journal.ts";

/**
 * The folder, inside a vault's journal folder, that holds its thread journals.
 */
export const THREAD_JOURNAL_FOLDER = "threads";

/**
 * The name of the thread index's journal. It is lowercase, so it can never be a vault id.
 */
export const THREAD_INDEX_JOURNAL = "index";

/**
 * The ending of a journal being written, before it is moved over the journal it replaces.
 */
export const WRITING_SUFFIX = ".writing";

/**
 * One journal's writes and clears, run one after another.
 */
interface JournalQueue {
  /**
   * The last write or clear asked for, which the next one waits for.
   */
  tail: Promise<void>;
  /**
   * A write asked for that has not started, which later writes join: it reads the document's
   * unsaved changes when it starts, so it holds theirs too.
   */
  waiting: Promise<void> | null;
}

/**
 * Takes the records of a thread journal into `document`, and answers how many went in. A
 * record that is not a Loro update is skipped, so the rest still count.
 */
export function importRecovered(document: CrdtDocument, records: readonly Uint8Array[]): number {
  let imported = 0;
  for (const record of records) {
    try {
      document.import(record);
      imported++;
    } catch (error) {
      if (!(error instanceof CrdtError)) throw error;
    }
  }
  return imported;
}

/**
 * One vault's thread journals: a file for the thread index and one per thread with messages,
 * in the `threads` folder of the vault's journal folder.
 */
export class ThreadJournal {
  readonly folder: string;
  readonly #queues = new Map<string, JournalQueue>();
  /**
   * Why the last write (or a later clear) failed, a full disk say, or null once a write goes
   * through; the vault's health reports it.
   */
  problem: string | null = null;

  constructor(folder: string) {
    this.folder = folder;
  }

  /**
   * The journal file of a thread document, refusing any name that is not a thread's vault id
   * or the index's name.
   */
  pathOf(name: string): string {
    const known = typeof name === "string" &&
      (name === THREAD_INDEX_JOURNAL || ID_PATTERN.test(name));
    if (!known) {
      throw new ArgumentError({
        message: "a thread journal is named by a thread's vault id or the index",
        context: { argument: "name" },
      });
    }
    return join(this.folder, `${name}${JOURNAL_SUFFIX}`);
  }

  /**
   * Replaces a document's journal with its unsaved changes, read from `unsaved` when the write
   * starts, after the writes and clears before it; null removes the journal, since nothing is
   * left to keep. A failed write is remembered, never thrown, and the next one tries again.
   */
  write(name: string, unsaved: () => Uint8Array | null): Promise<void> {
    const path = this.pathOf(name);
    const queue = this.#queueOf(name);
    if (queue.waiting !== null) return queue.waiting;
    const written: Promise<void> = this.#enqueue(name, queue, () => {
      if (queue.waiting === written) queue.waiting = null;
      return this.#replace(name, path, unsaved());
    });
    queue.waiting = written;
    return written;
  }

  /**
   * The changes in a document's journal, as a list of one, or none when there is no journal,
   * when it was cut short or damaged, or when it names another document.
   */
  async read(name: string): Promise<Uint8Array[]> {
    const path = this.pathOf(name);
    await this.#queues.get(name)?.tail;
    let records: Uint8Array[];
    try {
      records = decodeRecords(await Deno.readFile(path));
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return [];
      throw error;
    }
    const [named, update] = records;
    if (named === undefined || update === undefined) return [];
    return new TextDecoder().decode(named) === name ? [update] : [];
  }

  /**
   * Removes a document's journal once a save holds its changes, after the writes before it. A
   * journal that cannot be removed is remembered like a failed write, never a failed save.
   */
  async clear(name: string): Promise<void> {
    const path = this.pathOf(name);
    const queue = this.#queueOf(name);
    // A write asked for after this clear must run after it, so none joins one before it.
    queue.waiting = null;
    await this.#enqueue(name, queue, () => removeJournal(path));
  }

  /**
   * The queue of one journal, made on first use.
   */
  #queueOf(name: string): JournalQueue {
    let queue = this.#queues.get(name);
    if (queue === undefined) {
      queue = { tail: Promise.resolve(), waiting: null };
      this.#queues.set(name, queue);
    }
    return queue;
  }

  /**
   * Runs `step` after the journal's earlier steps, keeping why it failed, and lets the queue go
   * once nothing follows it.
   */
  #enqueue(name: string, queue: JournalQueue, step: () => Promise<void>): Promise<void> {
    const next: Promise<void> = queue.tail.then(step).then(
      () => {
        this.problem = null;
      },
      (error) => {
        this.problem = error instanceof Error ? error.message : String(error);
      },
    ).finally(() => {
      if (queue.tail === next && this.#queues.get(name) === queue) this.#queues.delete(name);
    });
    queue.tail = next;
    return next;
  }

  /**
   * Writes the journal of `name` holding `update` beside its place and moves it over the one
   * there, or removes the journal when there is nothing unsaved.
   */
  async #replace(name: string, path: string, update: Uint8Array | null): Promise<void> {
    if (update === null) return await removeJournal(path);
    if (update.byteLength > MAX_JOURNAL_BYTES) {
      throw new LimitExceededError({
        message: "the unsaved changes are larger than a journal holds",
        context: { bytes: update.byteLength, limit: MAX_JOURNAL_BYTES },
      });
    }
    await Deno.mkdir(this.folder, { recursive: true });
    const writing = `${path}${WRITING_SUFFIX}`;
    await Deno.writeFile(writing, encodeThreadJournal(name, update));
    await Deno.rename(writing, path);
  }
}

/**
 * The bytes of a thread journal: a record of its name, then a record of the changes.
 */
export function encodeThreadJournal(name: string, update: Uint8Array): Uint8Array {
  const named = encodeRecord(new TextEncoder().encode(name));
  const changes = encodeRecord(update);
  const bytes = new Uint8Array(named.byteLength + changes.byteLength);
  bytes.set(named, 0);
  bytes.set(changes, named.byteLength);
  return bytes;
}

/**
 * Removes a journal file; one that is not there is already removed.
 */
async function removeJournal(path: string): Promise<void> {
  try {
    await Deno.remove(path);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
}
