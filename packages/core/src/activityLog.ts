/**
 * @module
 * A vault's activity stream (docs/architecture/core.md, step 10): every change a board actor
 * committed on one of the vault's boards, by anyone, with who made it, the thread it belongs
 * to, its note and the blocks it touched. Board workers report each batch's changes
 * (activityReport.ts in `@notorious/collaboration-server`); the core reads the report, numbers
 * each change and keeps the latest MAX_ACTIVITY, and the page follows them on the
 * `activity/<vault>` topic or asks for them filtered with `activity.list`.
 *
 * ```mermaid
 * flowchart LR
 *   BOARDS["Board workers"] -->|"board.activity"| READ["readActivityMessage"]
 *   READ --> LOG["ActivityLog (one per vault)"]
 *   LOG -->|"activity.added"| PAGE["activity/vault topic"]
 *   LOG -->|"activity.list"| FILTER["by board, thread, writer, name"]
 * ```
 *
 * The boundary: the stream holds what was committed while the core ran. Older changes are in
 * each board's history, which the history worker reads (step 11).
 */
import { ACTIVITY_MESSAGE_SCHEMA } from "@notorious/collaboration-server";
import type {
  ActivityChange,
  ActivityEntry,
  ThreadRecordView,
  WriterKind,
} from "@notorious/protocol";
import { check } from "@notorious/validation";

/**
 * The most entries a vault's stream keeps; the oldest go first.
 */
export const MAX_ACTIVITY = 10_000;

/**
 * How many of the latest entries the `activity/<vault>` topic's snapshot holds.
 */
export const ACTIVITY_SNAPSHOT_ENTRIES = 200;

/**
 * Which entries `activity.list` answers: each field left null matches every entry. `before`
 * pages back through the stream: only entries numbered below it are answered.
 */
export interface ActivityFilter {
  readonly board: string | null;
  readonly thread: string | null;
  readonly writer: WriterKind | null;
  readonly name: string | null;
  readonly before: number | null;
  readonly limit: number;
}

/**
 * Reads a board worker's report of the changes one batch committed on `board`, or null when
 * it is not one. A change reported for another board is refused with the rest, since a
 * worker reports only the board whose port it was given.
 */
export function readActivityMessage(
  value: unknown,
  board: string,
): readonly ActivityChange[] | null {
  const read = check(ACTIVITY_MESSAGE_SCHEMA, value, "activity");
  if (!read.ok || read.value.board !== board) return null;
  const { changes } = read.value;
  return changes.every((change) => change.board === board) ? changes : null;
}

/**
 * What the vault's thread index keeps of a batch of changes (ADR-0053): for each thread and
 * board, who made the changes and when the last one was. A person's own edits name no thread,
 * so they are left out.
 */
export function threadRecordsOf(changes: readonly ActivityChange[]): ThreadRecordView[] {
  const latest = new Map<string, ThreadRecordView>();
  for (const change of changes) {
    if (change.thread === null) continue;
    // Thread and board ids hold no space, so the pair is one key.
    const key = `${change.thread} ${change.board}`;
    const seen = latest.get(key);
    if (seen !== undefined && seen.at >= change.at) continue;
    const { thread, board, at, author } = change;
    latest.set(key, { thread, board, at, author: seen?.author ?? author });
  }
  return [...latest.values()];
}

/**
 * The threads to list: those of the stream first, as they are the latest, then those the
 * vault's thread index adds, without repeats and at most `limit`.
 */
export function mergeThreads(
  live: readonly string[],
  saved: readonly string[],
  limit: number,
): string[] {
  return [...new Set([...live, ...saved])].slice(0, Math.max(0, limit));
}

/**
 * True when `entry` matches every field `filter` sets.
 */
function matches(entry: ActivityEntry, filter: ActivityFilter): boolean {
  if (filter.before !== null && entry.id >= filter.before) return false;
  if (filter.board !== null && entry.board !== filter.board) return false;
  if (filter.thread !== null && entry.thread !== filter.thread) return false;
  if (filter.writer !== null && entry.author?.kind !== filter.writer) return false;
  return filter.name === null || entry.author?.name === filter.name;
}

/**
 * One vault's activity stream, held in memory while the core runs.
 */
export class ActivityLog {
  readonly limit: number;
  /**
   * The kept entries, oldest first.
   */
  readonly #entries: ActivityEntry[] = [];
  #nextId = 1;

  /**
   * A stream that keeps the latest `limit` entries (MAX_ACTIVITY unless a test says less).
   */
  constructor(limit: number = MAX_ACTIVITY) {
    this.limit = Number.isSafeInteger(limit) && limit > 0 ? limit : MAX_ACTIVITY;
  }

  /**
   * How many entries are kept.
   */
  get size(): number {
    return this.#entries.length;
  }

  /**
   * Numbers and keeps `changes`, oldest first, letting the oldest entries go past the limit,
   * and answers the new entries.
   */
  add(changes: readonly ActivityChange[]): ActivityEntry[] {
    const added = changes.map((change) => ({ ...change, id: this.#nextId++ }));
    this.#entries.push(...added);
    const over = this.#entries.length - this.limit;
    if (over > 0) this.#entries.splice(0, over);
    return added.slice(-this.limit);
  }

  /**
   * The latest `count` entries, newest last, as the topic's snapshot sends them.
   */
  latest(count: number = ACTIVITY_SNAPSHOT_ENTRIES): ActivityEntry[] {
    return count > 0 ? this.#entries.slice(-count) : [];
  }

  /**
   * The entries `filter` matches, newest first, at most `filter.limit` of them.
   */
  list(filter: ActivityFilter): ActivityEntry[] {
    const found: ActivityEntry[] = [];
    for (let index = this.#entries.length - 1; index >= 0 && found.length < filter.limit; index--) {
      const entry = this.#entries[index];
      if (entry !== undefined && matches(entry, filter)) found.push(entry);
    }
    return found;
  }

  /**
   * The threads that changed `board`, most recent first: the threads its activity log lists.
   * With no board, every thread in the stream.
   */
  threadsOn(board: string | null): string[] {
    const threads = new Set<string>();
    for (let index = this.#entries.length - 1; index >= 0; index--) {
      const entry = this.#entries[index];
      if (entry === undefined || entry.thread === null) continue;
      if (board === null || entry.board === board) threads.add(entry.thread);
    }
    return [...threads];
  }

  /**
   * The boards thread `thread` changed, most recent first, as far as the stream remembers.
   */
  boardsOf(thread: string): string[] {
    const boards = new Set<string>();
    for (let index = this.#entries.length - 1; index >= 0; index--) {
      const entry = this.#entries[index];
      if (entry !== undefined && entry.thread === thread) boards.add(entry.board);
    }
    return [...boards];
  }
}
