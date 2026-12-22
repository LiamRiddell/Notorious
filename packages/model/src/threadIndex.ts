/**
 * @module
 * The vault's thread index (docs/architecture/vault-format.md, ADR-0053): every thread that
 * changed a board in the vault, who works in it, when it started and last changed something,
 * and the boards it touched. It is one CRDT document at the vault's `threads/` folder, so a
 * thread outlives the core that recorded it and an agent's work across several boards is
 * found from any of them.
 *
 * ```mermaid
 * flowchart LR
 *   CHANGE["A change in a thread"] --> RECORD["record: thread, author, board, time"]
 *   RECORD --> INDEX["threads map: one entry per thread"]
 *   INDEX --> LIST["list: the threads on a board, latest first"]
 * ```
 *
 * The document holds a `meta` map (its kind and schema). Each thread (ADR-0174) has a root map
 * of its own, `thread:<thread id>`, with flat keys: each time under a key of the
 * replica that wrote it (`startedAt@<replica>`, `lastAt@`, `acceptedAt@`, `discardedAt@`), each
 * board under `board@<board id>` at the last time the thread changed it, and the author under
 * `author` as `kind:name`; a root map `threadIds` names every thread. Root maps are named, not
 * made, and no two replicas write the same time key, so two replicas that record or decide the
 * same thread at once merge field by field and lose nothing (a map made under a thread's id lost
 * one of two replicas' maps whole, #832). Everything read back is checked, since a vault file is
 * input like any other: a field not in its form counts as absent, and a thread with no start or last time is
 * left out of every list.
 *
 * A thread's state is read from its two decision times, not kept as one field, so two devices
 * that disagree merge to one answer whichever order their changes arrive in: a discard took the
 * work back off the boards, so a thread with `discardedAt` reads as discarded even when another
 * device accepted it meanwhile (ADR-0058).
 */
import { ArgumentError } from "@notorious/validation/errors";
import { LoroMap } from "loro-crdt";
import {
  BOARD_ID_PATTERN,
  FORMAT_VERSIONS,
  MAX_NAME,
  MAX_THREAD_SUMMARIES,
  MAX_THREAD_SUMMARY_BOARDS,
  THREAD_ID_PATTERN,
  THREAD_STATES,
  type ThreadRecordView,
  type ThreadSummaryView,
  withoutHiddenCharacters,
  WRITER_KINDS,
  type WriterKind,
} from "@notorious/protocol";
import { CrdtDocument, loroOf } from "./crdt.ts";
import { type DocumentFamily, migrateDocument } from "./migrations/family.ts";
import { THREAD_INDEX_MIGRATIONS } from "./migrations/threadIndexRegistry.ts";
import type { Migration } from "./migrations/step.ts";

/**
 * The thread index schema this build writes and reads. Vault format 3 started it again at 1
 * (ADR-0404 §1), holding thread states (ADR-0058) and a root map per thread (ADR-0174).
 */
export const THREAD_INDEX_SCHEMA = FORMAT_VERSIONS.threadIndexSchema;

/**
 * Where a thread's work stands: open, accepted or discarded.
 */
export type ThreadState = (typeof THREAD_STATES)[number];

/**
 * The states a thread's work is moved to: it starts open and never goes back.
 */
export type ThreadDecision = Exclude<ThreadState, "open">;

/**
 * The field each decision's first time is kept in, the start of its keys in a thread's own map.
 */
const DECISION_FIELDS: Readonly<Record<ThreadDecision, string>> = Object.freeze({
  accepted: "acceptedAt",
  discarded: "discardedAt",
});

/**
 * The root map naming every thread, from its id to true.
 */
const THREAD_IDS = "threadIds";

/**
 * The root map that keeps one thread's fields (ADR-0174). Its times are kept
 * under a key of each replica's own (`startedAt@<replica>`), so two replicas never write the
 * same key and every time merges; its boards under `board@<board id>`, and its author under
 * `author` as `kind:name`.
 */
export function threadMap(thread: string): string {
  return `thread:${thread}`;
}

/**
 * The most threads one list answers, latest first: the protocol's `MAX_THREAD_SUMMARIES`.
 */
export const MAX_THREAD_LISTING = MAX_THREAD_SUMMARIES;

/**
 * The most boards one thread's summary names, latest first.
 */
export const MAX_THREAD_BOARDS = MAX_THREAD_SUMMARY_BOARDS;

/**
 * One change to record: the thread it was made in, who made it, the board and when. The
 * shared `THREAD_RECORD` model in `@notorious/protocol`, so the core that sends a record and
 * the index that keeps it hold one shape.
 */
export type ThreadRecord = ThreadRecordView;

/**
 * One thread as the index holds it, the shared `THREAD_SUMMARY` model.
 */
export type ThreadSummary = ThreadSummaryView;

/**
 * Why the index could not be read or a record could not be kept.
 */
export type ThreadIndexProblem =
  | "newer_schema"
  | "bad_schema"
  | "not_a_thread_index"
  | "bad_record"
  | "bad_decision"
  | "migration_failed";

/**
 * A thread index this build cannot read, or a record it refuses, with the reason.
 */
export class ThreadIndexError extends ArgumentError {
  readonly problem: ThreadIndexProblem;

  constructor(
    problem: ThreadIndexProblem,
    message: string,
    options: { readonly cause?: unknown } = {},
  ) {
    super({
      code: "thread.index-refused",
      message,
      context: { problem },
      cause: options.cause,
    });
    this.name = "ThreadIndexError";
    this.problem = problem;
  }
}

/**
 * A time as the index keeps it: a whole number of milliseconds, zero or more.
 */
function isTime(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Refuses a record that is not in its form, naming the field at fault.
 */
function checkRecord(record: ThreadRecord): void {
  if (typeof record.thread !== "string" || !THREAD_ID_PATTERN.test(record.thread)) {
    throw new ThreadIndexError("bad_record", "thread: must be a thread id");
  }
  if (typeof record.board !== "string" || !BOARD_ID_PATTERN.test(record.board)) {
    throw new ThreadIndexError("bad_record", "board: must be a board id");
  }
  if (!isTime(record.at)) throw new ThreadIndexError("bad_record", "at: must be a time");
  if (record.author !== null && readAuthor(record.author.kind, record.author.name) === null) {
    throw new ThreadIndexError("bad_record", "author: must be a person or an agent, by name");
  }
}

/**
 * An author read from the index, or null when the fields are not in their form.
 */
function readAuthor(
  kind: unknown,
  name: unknown,
): { readonly kind: WriterKind; readonly name: string } | null {
  const known = WRITER_KINDS.find((writer) => writer === kind);
  if (known === undefined || typeof name !== "string") return null;
  const clean = withoutHiddenCharacters(name.slice(0, MAX_NAME * 4), MAX_NAME);
  return clean === "" ? null : { kind: known, name: clean };
}

/**
 * The earlier of two times, either of which may be absent.
 */
function earlier(first: number | null, second: number | null): number | null {
  if (first === null) return second;
  return second === null ? first : Math.min(first, second);
}

/**
 * Boards by their latest time, most recent first, at most MAX_THREAD_BOARDS.
 */
function latestBoards(boards: ReadonlyMap<string, number>): string[] {
  const found = [...boards];
  found.sort((first, second) => second[1] - first[1] || (first[0] < second[0] ? -1 : 1));
  return found.slice(0, MAX_THREAD_BOARDS).map(([board]) => board);
}

/**
 * Where a thread's work stands, from its decision times: a discard wins over an accept, since
 * it took the work back off the boards.
 */
function stateOf(
  acceptedAt: number | null,
  discardedAt: number | null,
): { state: ThreadState; stateAt: number | null } {
  if (discardedAt !== null) return { state: "discarded", stateAt: discardedAt };
  if (acceptedAt !== null) return { state: "accepted", stateAt: acceptedAt };
  return { state: "open", stateAt: null };
}

/**
 * An author kept as `kind:name`, or null when it is not in its form.
 */
function readKeptAuthor(value: unknown): ReturnType<typeof readAuthor> {
  if (typeof value !== "string") return null;
  const colon = value.indexOf(":");
  return colon < 0 ? null : readAuthor(value.slice(0, colon), value.slice(colon + 1));
}

/**
 * One thread's fields as the index holds them, merged from its own map's keys: the earliest start
 * and decisions, the latest change, every board at its latest time, and the author.
 */
interface ThreadFields {
  startedAt: number | null;
  lastAt: number | null;
  author: ReturnType<typeof readAuthor>;
  acceptedAt: number | null;
  discardedAt: number | null;
  readonly boards: Map<string, number>;
}

/**
 * The later of two times, either of which may be absent.
 */
function later(first: number | null, second: number | null): number | null {
  if (first === null) return second;
  return second === null ? first : Math.max(first, second);
}

/**
 * Merges one key of a thread's own map into `fields`.
 */
function mergeKey(fields: ThreadFields, key: string, value: unknown): void {
  const at = key.indexOf("@");
  const field = at < 0 ? key : key.slice(0, at);
  if (field === "author") {
    fields.author ??= readKeptAuthor(value);
    return;
  }
  if (!isTime(value)) return;
  if (field === "board") {
    const board = key.slice(at + 1);
    if (BOARD_ID_PATTERN.test(board)) {
      fields.boards.set(board, later(fields.boards.get(board) ?? null, value) ?? value);
    }
  } else if (field === "startedAt") fields.startedAt = earlier(fields.startedAt, value);
  else if (field === "lastAt") fields.lastAt = later(fields.lastAt, value);
  else if (field === DECISION_FIELDS.accepted) {
    fields.acceptedAt = earlier(fields.acceptedAt, value);
  } else if (field === DECISION_FIELDS.discarded) {
    fields.discardedAt = earlier(fields.discardedAt, value);
  }
}

/**
 * The vault's thread index, read and written through its CRDT document.
 */
export class ThreadIndex {
  readonly document: CrdtDocument;

  private constructor(document: CrdtDocument) {
    this.document = document;
  }

  /**
   * The index over `document`: a new one when the document is empty (a vault whose
   * `threads/` folder was just made), and otherwise one this build can read.
   */
  static open(document: CrdtDocument = CrdtDocument.create()): ThreadIndex {
    const meta = loroOf(document).getMap("meta");
    if (meta.get("kind") === undefined && meta.get("schema") === undefined) {
      meta.set("kind", "threads");
      meta.set("schema", THREAD_INDEX_SCHEMA);
      document.commit("threads.created");
    }
    migrateThreadIndex(document);
    return new ThreadIndex(document);
  }

  /**
   * A root map of the index, by name.
   */
  #map(name: string): LoroMap {
    return loroOf(this.document).getMap(name);
  }

  /**
   * The key this replica keeps `field` under in a thread's own map.
   */
  #own(field: string): string {
    return `${field}@${loroOf(this.document).peerIdStr}`;
  }

  /**
   * Thread `thread`'s fields, merged from its own map.
   */
  #fields(thread: string): ThreadFields {
    const fields: ThreadFields = {
      startedAt: null,
      lastAt: null,
      author: null,
      acceptedAt: null,
      discardedAt: null,
      boards: new Map(),
    };
    const own = this.#map(threadMap(thread));
    for (const key of own.keys()) mergeKey(fields, key, own.get(key));
    // The last change is never before a board's last change.
    for (const at of fields.boards.values()) fields.lastAt = later(fields.lastAt, at);
    return fields;
  }

  /**
   * Sets `field` in thread `thread`'s own map, under this replica's key, and names the thread.
   */
  #set(thread: string, field: string, value: number): void {
    this.#map(threadMap(thread)).set(this.#own(field), value);
    if (this.#map(THREAD_IDS).get(thread) !== true) this.#map(THREAD_IDS).set(thread, true);
  }

  /**
   * Thread `thread` as a summary, or null when it has no start or last time in its form.
   */
  #summary(thread: string): ThreadSummary | null {
    if (!THREAD_ID_PATTERN.test(thread)) return null;
    const fields = this.#fields(thread);
    if (fields.startedAt === null || fields.lastAt === null) return null;
    return {
      id: thread,
      author: fields.author,
      startedAt: fields.startedAt,
      lastAt: fields.lastAt,
      boards: latestBoards(fields.boards),
      ...stateOf(fields.acceptedAt, fields.discardedAt),
    };
  }

  /**
   * Keeps `records` as one change, all or none: a record not in its form refuses them all.
   * A thread's first record names its author and when it started.
   */
  record(records: readonly ThreadRecord[]): void {
    for (const record of records) checkRecord(record);
    if (records.length === 0) return;
    for (const record of records) {
      const fields = this.#fields(record.thread);
      if (fields.startedAt === null || record.at < fields.startedAt) {
        this.#set(record.thread, "startedAt", record.at);
      }
      if (fields.author === null && record.author !== null) {
        const author = `${record.author.kind}:${record.author.name}`;
        this.#map(threadMap(record.thread)).set("author", author);
      }
      if (fields.lastAt === null || record.at > fields.lastAt) {
        this.#set(record.thread, "lastAt", record.at);
      }
      const seen = fields.boards.get(record.board);
      if (seen === undefined || record.at > seen) {
        this.#map(threadMap(record.thread)).set(`board@${record.board}`, record.at);
      }
    }
    this.document.commit("threads.recorded");
  }

  /**
   * Records that someone accepted or discarded `thread`'s work at `at`, and answers the
   * thread as it now stands. The earliest time of each decision this replica has seen is kept,
   * so the same decision made twice changes nothing; two devices that made it at once merge to
   * one of their two times, the same on both. A thread the index has no entry for yet (its
   * changes not recorded yet) gets one that starts at `at`.
   */
  decide(thread: string, decision: ThreadDecision, at: number): ThreadSummary {
    if (typeof thread !== "string" || !THREAD_ID_PATTERN.test(thread)) {
      throw new ThreadIndexError("bad_record", "thread: must be a thread id");
    }
    if (!isTime(at)) throw new ThreadIndexError("bad_record", "at: must be a time");
    if (!Object.hasOwn(DECISION_FIELDS, decision)) {
      throw new ThreadIndexError("bad_decision", "a thread is only accepted or discarded");
    }
    const fields = this.#fields(thread);
    if (fields.startedAt === null) this.#set(thread, "startedAt", at);
    if (fields.lastAt === null) this.#set(thread, "lastAt", at);
    // The earliest time this replica has seen is kept.
    const before = decision === "accepted" ? fields.acceptedAt : fields.discardedAt;
    if (before === null || at < before) this.#set(thread, DECISION_FIELDS[decision], at);
    this.document.commit(`threads.${decision}`);
    const summary = this.#summary(thread);
    if (summary === null) throw new ThreadIndexError("bad_record", "the thread's entry is damaged");
    return summary;
  }

  /**
   * Every thread id the index names.
   */
  #ids(): Set<string> {
    return new Set<string>(this.#map(THREAD_IDS).keys());
  }

  /**
   * The threads that changed `board` (every thread, with null), the latest first, at most
   * `limit` of them.
   */
  list(board: string | null = null, limit: number = MAX_THREAD_LISTING): ThreadSummary[] {
    const found: ThreadSummary[] = [];
    for (const id of this.#ids()) {
      const summary = this.#summary(id);
      if (summary !== null && (board === null || summary.boards.includes(board))) {
        found.push(summary);
      }
    }
    found.sort((first, second) => second.lastAt - first.lastAt || (first.id < second.id ? -1 : 1));
    return found.slice(0, Math.max(0, Math.min(limit, MAX_THREAD_LISTING)));
  }

  /**
   * One thread's summary, or null when the index has none in its form.
   */
  get(thread: string): ThreadSummary | null {
    if (typeof thread !== "string") return null;
    return this.#summary(thread);
  }
}

/**
 * The thread index as the shared migration engine sees a document family.
 */
const THREAD_INDEX_FAMILY: DocumentFamily = {
  name: "threadIndex",
  noun: "thread index schema",
  message: "threads.migrated",
  read: readThreadIndexSchema,
  refuse: (problem, message) => new ThreadIndexError(problem, message),
};

/**
 * Brings an index up to THREAD_INDEX_SCHEMA through the index's registry (ADR-0305), as one
 * ordinary change with no writer (`threads.migrated:from->to`) saved like any other, and answers
 * the schema it had. Writing the new number is what makes an older build refuse the index by name,
 * rather than miss what a newer one wrote. The steps write the same value on every replica, so two devices that migrate
 * at once merge to one index.
 */
export function migrateThreadIndex(
  document: CrdtDocument,
  steps: readonly Migration[] = THREAD_INDEX_MIGRATIONS,
  current: number = THREAD_INDEX_SCHEMA,
): number {
  const schema = readThreadIndexSchema(document, current);
  migrateDocument(THREAD_INDEX_FAMILY, document, steps, current);
  return schema;
}

/**
 * Reads the index's schema version, refusing one this build cannot read.
 */
export function readThreadIndexSchema(
  document: CrdtDocument,
  current: number = THREAD_INDEX_SCHEMA,
): number {
  const meta = loroOf(document).getMap("meta");
  if (meta.get("kind") !== "threads") {
    throw new ThreadIndexError("not_a_thread_index", "this document is not a thread index");
  }
  const schema: unknown = meta.get("schema");
  if (typeof schema !== "number" || !Number.isSafeInteger(schema) || schema < 1) {
    throw new ThreadIndexError("bad_schema", "the thread index's schema is not a whole number");
  }
  if (schema > current) {
    throw new ThreadIndexError(
      "newer_schema",
      `this thread index uses schema ${schema}, made by a newer Notorious; this version reads up to ${current}`,
    );
  }
  return schema;
}
