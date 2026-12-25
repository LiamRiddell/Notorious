/**
 * @module
 * What the documents open now lack of their crash journals (#4342). A journal may be emptied of a
 * change only when a chunk holds it, and a save writes what the document holds, so a change the
 * journal holds and the document lacks has to stay in the file whatever is saved. Boards, content
 * documents (journal.ts) and threads (threadJournal.ts) keep this one book, each by its journal's
 * name. A document lacks something of its journal in three ways:
 *
 * - **Unread.** Another program holds the file as the document opens. Nothing says what is in it, so
 *   the file is left as it is until it can be read.
 * - **Read late.** The file could be read only after the document opened. A board and a thread take it
 *   in as they are, as a change from another device would come in (`takeInLate`); a content document,
 *   which this worker holds no copy of, has it the next time it opens (#4392).
 * - **Not placed.** A change builds on one that is not here, in a chunk a sync has not brought back
 *   or in history another device thinned away (#4349). It waits for the next opening.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Whole: opened, everything taken in
 *   [*] --> Unread: opened, the file is held
 *   [*] --> NotPlaced: opened, a change can't be placed
 *   Unread --> ReadLate: the file is let go of
 *   ReadLate --> Whole: taken in, or opened again
 *   NotPlaced --> Whole: opened again, the change can be placed
 * ```
 */
import { CrdtDocument, CrdtError, freeInTurn } from "@notorious/model";
import { ignoreExpected, NotFoundError, toNotoriousError } from "@notorious/validation/errors";
import { logError, logFailure } from "@notorious/validation/errorReports";

/**
 * What reading a journal gave: its records, or why it could not be read, with none.
 */
export interface JournalRead {
  readonly records: readonly Uint8Array[];
  readonly unread: string | null;
}

/**
 * A journal that is not there, or that holds nothing.
 */
export const NOTHING_READ: JournalRead = Object.freeze({ records: [], unread: null });

/**
 * What one open document lacks of its journal.
 */
interface JournalGap {
  /**
   * Why the journal could not be read, or null once it was.
   */
  readonly unread: string | null;
  /**
   * The records the document lacks, as far as they are known.
   */
  readonly records: readonly Uint8Array[];
  /**
   * Whether they were read only after the document opened, and it has not taken them in.
   */
  readonly late: boolean;
}

/**
 * What the open documents of one vault lack of their crash journals, by the journal's name.
 */
export class JournalGaps {
  readonly #gaps = new Map<string, JournalGap>();

  /**
   * The document of journal `name` opened with what `read` gave, read before its chunks. It took in
   * all of it but the records in `lacking`.
   */
  opened(name: string, read: JournalRead, lacking: readonly Uint8Array[]): void {
    if (read.unread === null) this.lacks(name, lacking);
    else this.#gaps.set(name, { unread: read.unread, records: [], late: false });
  }

  /**
   * The open document of `name` lacks `records` of its journal and nothing else of it.
   */
  lacks(name: string, records: readonly Uint8Array[]): void {
    this.#keep(name, records, false);
  }

  /**
   * Reads the journal of `name` again when it could not be read as its document opened. What it holds
   * is noted as read late. A journal that still can't be read stays as it is, logged only when the
   * reason is another one.
   */
  async readAgain(name: string, read: () => Promise<readonly Uint8Array[]>): Promise<void> {
    const before = this.#gaps.get(name);
    if (before === undefined || before.unread === null) return;
    try {
      this.#keep(name, await read(), true);
    } catch (error) {
      const why = reasonOf(error);
      if (why !== before.unread) logFailure(error, "vault-worker");
      this.#gaps.set(name, { ...before, unread: why });
    }
  }

  /**
   * Takes into `document`, the open one of `name`, what was read late of its journal, but for what
   * this build can't read it with (`takeInReadable`) or can't place, as at an opening. Answers
   * whether the document has anything now that it lacked, which its caller then saves. All of it stays
   * in the journal until `settle`: a save already on its way holds none of it, and its clear may run
   * after this.
   */
  takeInLate(
    name: string,
    document: CrdtDocument,
    opens: (copy: CrdtDocument) => unknown,
  ): boolean {
    const late = this.#gaps.get(name);
    if (late?.late !== true) return false;
    const lacked = recordsLackedBy(document, late.records);
    const lacking = takeInReadable(document, lacked, opens);
    this.lacks(name, lacked);
    return lacking.length < lacked.length;
  }

  /**
   * What `document`, the open one of `name`, holds needs that journal no longer, since a chunk holds
   * it, or the journal's next write does: only what the document lacks stays in the file. A journal
   * not taken in yet stays whole.
   */
  settle(name: string, document: CrdtDocument): void {
    const gap = this.#gaps.get(name);
    if (gap === undefined || gap.unread !== null || gap.late) return;
    this.lacks(name, recordsLackedBy(document, gap.records));
  }

  /**
   * The document of `name` closed, so nothing is open that lacks anything.
   */
  close(name: string): void {
    this.#gaps.delete(name);
  }

  /**
   * Whether the document of `name` is open without its journal, which could not be read.
   */
  isUnread(name: string): boolean {
    return (this.#gaps.get(name)?.unread ?? null) !== null;
  }

  /**
   * The names of the journals that could not be read.
   */
  get unreadNames(): string[] {
    return [...this.#gaps].filter(([, gap]) => gap.unread !== null).map(([name]) => name);
  }

  /**
   * The names of the journals read only after their document opened, which has not taken them in.
   */
  get lateNames(): string[] {
    return [...this.#gaps].filter(([, gap]) => gap.late).map(([name]) => name);
  }

  /**
   * The records the open document of `name` lacks, which its journal keeps whatever a save holds.
   */
  kept(name: string): readonly Uint8Array[] {
    return this.#gaps.get(name)?.records ?? [];
  }

  /**
   * Notes the records the document lacks, or that it lacks none.
   */
  #keep(name: string, records: readonly Uint8Array[], late: boolean): void {
    if (records.length === 0) this.#gaps.delete(name);
    else this.#gaps.set(name, { unread: null, records, late });
  }
}

/**
 * What `read` gives of a journal; one that is there and can't be read is logged, and never taken for
 * one that is empty.
 */
export async function tryRead(
  read: () => Promise<readonly Uint8Array[]>,
): Promise<JournalRead> {
  try {
    return { records: await read(), unread: null };
  } catch (error) {
    logFailure(error, "vault-worker");
    return { records: [], unread: reasonOf(error) };
  }
}

/**
 * An error's message, which tells one reason a file can't be read from another.
 */
function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Takes a journal's records into `document`, in order, and answers the ones it can't place now: they
 * build on a change that is not here, or on history that was thinned away. One that is no Loro update
 * at all is skipped, since no document ever takes it. Each is logged, and the rest still count.
 */
export function takeInRecords(
  document: CrdtDocument,
  records: readonly Uint8Array[],
): Uint8Array[] {
  const waiting: Uint8Array[] = [];
  for (const record of records) {
    try {
      if (document.import(record).pending) waiting.push(record);
    } catch (error) {
      logError(toNotoriousError(error, "vault-worker"));
      if (error instanceof CrdtError && error.problem === "history_trimmed") waiting.push(record);
    }
  }
  // What waited only for a later record of the same journal is in the document by now.
  const lacking = recordsLackedBy(document, waiting);
  if (lacking.length > 0) {
    logError(
      new NotFoundError({
        message: "a crash journal holds changes that build on ones not here; they stay in it",
        context: { records: lacking.length },
      }),
    );
  }
  return lacking;
}

/**
 * Takes a journal's records into `document` but for those it can't be read with, such as one a newer
 * build wrote before this one took its place, and answers what `document` lacks after it: those, and
 * the ones it can't place (`takeInRecords`). `opens` reads a copy that has the records, and throws
 * when it can't. When it can't read them all together they are taken one by one, so one record this
 * build can't read never hides the others in the same journal.
 */
export function takeInReadable(
  document: CrdtDocument,
  records: readonly Uint8Array[],
  opens: (copy: CrdtDocument) => unknown,
): Uint8Array[] {
  if (records.length === 0) return [];
  let readable = records;
  if (!readableWith(document, records, opens)) {
    readable = [];
    for (const record of records) {
      const more = [...readable, record];
      if (readableWith(document, more, opens)) readable = more;
    }
  }
  takeInRecords(document, readable);
  return recordsLackedBy(document, records);
}

/**
 * Whether `opens` can read a copy of `document` that has `records` too. Why it can't is logged.
 */
function readableWith(
  document: CrdtDocument,
  records: readonly Uint8Array[],
  opens: (copy: CrdtDocument) => unknown,
): boolean {
  const copy = CrdtDocument.create();
  copy.import(document.exportSnapshot());
  try {
    for (const record of records) importIfItCan(copy, record);
    opens(copy);
    return true;
  } catch (error) {
    // Whatever stops the reading, the records stay in the journal and the document as it is.
    logError(toNotoriousError(error, "vault-worker"));
    return false;
  } finally {
    freeInTurn(copy);
  }
}

/**
 * Imports `record` into a copy that is only looked at. One the copy can't take is left out here, and
 * logged as the records are taken into the document itself.
 */
function importIfItCan(copy: CrdtDocument, record: Uint8Array): void {
  try {
    copy.import(record);
  } catch (error) {
    ignoreExpected(error, CrdtError);
  }
}

/**
 * The records that hold a change `document` lacks. One that is no Loro update holds none.
 */
export function recordsLackedBy(
  document: CrdtDocument,
  records: readonly Uint8Array[],
): Uint8Array[] {
  return records.filter((record) => {
    try {
      return !document.includes(record);
    } catch (error) {
      if (!(error instanceof CrdtError)) throw error;
      return false;
    }
  });
}
