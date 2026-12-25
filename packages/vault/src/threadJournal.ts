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
 * Unlike a board's journal, which grows by one record per batch, a thread journal is replaced
 * whole by each write and holds two records: the journal's own name, so a journal moved under
 * another document's name is never read into it, then every change since the document's last
 * save. What the open document lacks of its journal follows in records of its own (#4342,
 * journalGaps.ts), since the unsaved changes do not hold it; an earlier build reads the first two
 * alone. The journal is written beside its place and then moved over it, so a crash in the middle of
 * a write leaves the previous journal whole. Each record is a board journal's record (journal.ts):
 * its length, an FNV-1a checksum, and its bytes.
 *
 * A journal that could not be read when its document opened is left as it is until it can be, and
 * what the file turns out to hold is then taken into the open document (`takeInLate`). Until then no
 * write reaches the file. `write` says so, and whoever answers for the change saves it first, since
 * done means that a file holds it (ADR-0317).
 *
 * ```mermaid
 * flowchart LR
 *   CHANGE["A decision, a record or a message"] --> DOCUMENT["The document in memory"]
 *   DOCUMENT -->|"unsaved changes, replacing the last"| JOURNAL[("journal/vault id/threads/name.journal")]
 *   JOURNAL --> ANSWER["The answer"]
 *   JOURNAL -->|"can't be written: saved now"| VAULT
 *   DOCUMENT -->|"one chunk, after 500 ms"| VAULT[("Vault folder")]
 *   VAULT -->|"saved, nothing new since"| CLEAR["Journal removed"]
 *   JOURNAL -.->|"next opening, after a crash"| DOCUMENT
 * ```
 *
 * The boundary: a journal is named only by a thread's vault id or by the index's own name,
 * so no name reaches outside its folder, and the board journal's pruning (which removes only
 * files in the folder above) never touches it.
 */
import { stopRequested } from "@notorious/protocol";
import {
  ArgumentError,
  fallbackWhenExpected,
  LimitExceededError,
} from "@notorious/validation/errors";
import { loggedFallback } from "@notorious/validation/errorReports";
import { join } from "@std/path";
import type { CrdtDocument } from "@notorious/model";
import { ID_PATTERN, newId } from "./ids.ts";
import {
  decodeRecords,
  encodeRecord,
  isJournalAbsent,
  JOURNAL_SUFFIX,
  MAX_JOURNAL_BYTES,
  replaceJournal,
  WRITING_SUFFIX,
} from "./journal.ts";
import { JournalGaps, type JournalRead, tryRead } from "./journalGaps.ts";

/**
 * The folder, inside a vault's journal folder, that holds its thread journals.
 */
export const THREAD_JOURNAL_FOLDER = "threads";

/**
 * The name of the thread index's journal. It is lowercase, so it can never be a vault id.
 */
export const THREAD_INDEX_JOURNAL = "index";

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
  waiting: Promise<boolean> | null;
}

/**
 * One vault's thread journals: a file for the thread index and one per thread with messages,
 * in the `threads` folder of the vault's journal folder.
 */
export class ThreadJournal {
  readonly folder: string;
  readonly #queues = new Map<string, JournalQueue>();
  /**
   * Names the files this worker writes beside a journal, so no other worker writes to them.
   */
  readonly #worker = newId();
  /**
   * What the open documents lack of their journals, which every write and clear keeps in the files.
   */
  readonly gaps: JournalGaps = new JournalGaps();
  /**
   * Why the last write (or a later clear) failed, a full disk say, or null once a write or a
   * removal goes through; the vault's health reports it.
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
   * left to keep. A failed write is remembered, never thrown, and the next one tries again. Answers
   * whether the journal holds the unsaved changes now: false when it could not be written, or can't
   * be while another program holds it.
   */
  write(name: string, unsaved: () => Uint8Array | null): Promise<boolean> {
    const path = this.pathOf(name);
    const queue = this.#queueOf(name);
    if (queue.waiting !== null) return queue.waiting;
    const written: Promise<boolean> = this.#enqueue(name, queue, () => {
      if (queue.waiting === written) queue.waiting = null;
      return this.#replace(name, path, unsaved);
    });
    queue.waiting = written;
    return written;
  }

  /**
   * The changes in a document's journal: a list of one, with what the document lacked before after
   * it, or none when there is no journal, when it was cut short or damaged, or when it names another
   * document. One that is there and cannot be read throws.
   */
  async read(name: string): Promise<Uint8Array[]> {
    const path = this.pathOf(name);
    await this.#queues.get(name)?.tail;
    return await updatesIn(name, path);
  }

  /**
   * What a document's journal holds as the document opens, or why it can't be read, which is logged.
   */
  tryRead(name: string): Promise<JournalRead> {
    return tryRead(() => this.read(name));
  }

  /**
   * Takes into `document`, the open one of `name`, what its journal held, once it can be read, when
   * it could not be as the document opened (`JournalGaps.takeInLate`). Answers whether the document
   * took any in, which its caller then saves.
   */
  async takeInLate(
    name: string,
    document: CrdtDocument,
    opens: (copy: CrdtDocument) => unknown,
  ): Promise<boolean> {
    const path = this.pathOf(name);
    if (this.gaps.isUnread(name)) {
      await this.#enqueue(name, this.#queueOf(name), () => this.#readAgain(name, path));
    }
    const taken = this.gaps.takeInLate(name, document, opens);
    // Every write of this journal holds what is unsaved, which what was taken in is until it is saved.
    this.gaps.settle(name, document);
    return taken;
  }

  /**
   * Notes that the document of `name` closed, once every write and clear asked for is done: what it
   * lacked of its journal is in the file, and is read when it next opens.
   */
  async release(name: string): Promise<void> {
    await this.#enqueue(name, this.#queueOf(name), () => {
      this.gaps.close(name);
      return Promise.resolve();
    });
  }

  /**
   * Removes what a crash left of journals being written. A journal is only ever moved into its place
   * whole, so nothing in these is missed.
   */
  async prune(): Promise<void> {
    const entries = await Array.fromAsync(Deno.readDir(this.folder)).catch((error) =>
      fallbackWhenExpected(error, [], Deno.errors.NotFound)
    );
    for (const entry of entries) {
      if (!entry.isFile || !entry.name.endsWith(WRITING_SUFFIX)) continue;
      await Deno.remove(join(this.folder, entry.name)).catch((error) =>
        loggedFallback(error, undefined, "vault-worker", Deno.errors.NotFound)
      );
    }
  }

  /**
   * Removes a document's journal once a save holds its changes, after the writes before it, but for
   * what the open document lacks. A journal that cannot be removed is remembered like a failed
   * write, never a failed save.
   */
  async clear(name: string): Promise<void> {
    const path = this.pathOf(name);
    const queue = this.#queueOf(name);
    // A write asked for after this clear must run after it, so none joins one before it.
    queue.waiting = null;
    await this.#enqueue(name, queue, () => this.#replace(name, path, () => null));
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
   * Runs `step`, which never throws, after the journal's earlier steps, and lets the queue go once
   * nothing follows it.
   */
  #enqueue<Done>(name: string, queue: JournalQueue, step: () => Promise<Done>): Promise<Done> {
    const next = queue.tail.then(step);
    const tail: Promise<void> = next.then(() => {
      if (queue.tail === tail && this.#queues.get(name) === queue) this.#queues.delete(name);
    });
    queue.tail = tail;
    return next;
  }

  /**
   * Replaces the journal of `name` with one holding what `unsaved` answers and what the open
   * document lacks, or removes it when there is neither, keeping why that failed. A journal that
   * still can't be read is left as it is, whatever is unsaved, and the vault's health says so. A
   * worker asked to stop leaves the journal to the one that takes its place (journal.ts). Answers
   * whether the journal is as it should be.
   */
  async #replace(
    name: string,
    path: string,
    unsaved: () => Uint8Array | null,
  ): Promise<boolean> {
    await this.#readAgain(name, path);
    if (this.gaps.isUnread(name) || stopRequested()) return false;
    try {
      // Both are read in one go, so a change taken in from the journal is in the one or the other.
      const [update, kept] = [unsaved(), this.gaps.kept(name)];
      const touched = await this.#put(name, path, update === null ? kept : [update, ...kept]);
      // A journal that was never there proves nothing. The save that follows each refused write
      // empties one, and would have the health forget the reason before anybody is told (#4524).
      if (touched) this.problem = null;
      return true;
    } catch (error) {
      this.problem = error instanceof Error ? error.message : String(error);
      return false;
    }
  }

  /**
   * Writes the journal of `name` with `updates` in it, or removes it when there are none. Answers
   * whether the disk took a change: false when there was no journal to remove.
   */
  async #put(name: string, path: string, updates: readonly Uint8Array[]): Promise<boolean> {
    if (updates.length === 0) return await removeJournal(path);
    const size = updates.reduce((total, one) => total + one.byteLength, 0);
    if (size > MAX_JOURNAL_BYTES) {
      throw new LimitExceededError({
        message: "the unsaved changes are larger than a journal holds",
        context: { bytes: size, limit: MAX_JOURNAL_BYTES },
      });
    }
    await Deno.mkdir(this.folder, { recursive: true });
    await replaceJournal(path, encodeThreadJournal(name, ...updates), this.#worker);
    return true;
  }

  /**
   * Reads the journal of `name` again when it could not be read as its document opened.
   */
  async #readAgain(name: string, path: string): Promise<void> {
    await this.gaps.readAgain(name, () => updatesIn(name, path));
  }
}

/**
 * The updates in the journal of `name` at `path`: none when there is no journal, when its first two
 * records are not whole, or when it names another document.
 */
async function updatesIn(name: string, path: string): Promise<Uint8Array[]> {
  const bytes = await Deno.readFile(path).catch((error) => {
    if (isJournalAbsent(error)) return new Uint8Array();
    throw error;
  });
  const [named, ...updates] = decodeRecords(bytes);
  if (named === undefined) return [];
  return new TextDecoder().decode(named) === name ? updates : [];
}

/**
 * The bytes of a thread journal: a record of its name, then one of the changes, then one of each
 * update the open document lacks.
 */
export function encodeThreadJournal(
  name: string,
  ...updates: readonly Uint8Array[]
): Uint8Array<ArrayBuffer> {
  const records = [new TextEncoder().encode(name), ...updates].map((part) => encodeRecord(part));
  const bytes = new Uint8Array(records.reduce((total, record) => total + record.byteLength, 0));
  let at = 0;
  for (const record of records) {
    bytes.set(record, at);
    at += record.byteLength;
  }
  return bytes;
}

/**
 * Removes a journal file, answering whether one was there; one that is not is already removed.
 */
async function removeJournal(path: string): Promise<boolean> {
  try {
    await Deno.remove(path);
    return true;
  } catch (error) {
    if (!isJournalAbsent(error)) throw error;
    return false;
  }
}
