/**
 * @module
 * One thread's messages (docs/architecture/vault-format.md, ADR-0056): the request that
 * started the thread and the messages people and agents post to it. Each thread has a CRDT
 * document of its own at `docs/<thread id>/`, beside the vault's thread index, so a thread
 * opens on its own and the index stays small.
 *
 * ```mermaid
 * flowchart LR
 *   POST["post: id, author, time, kind, text"] --> CHECK["checked and cleaned"]
 *   CHECK --> MESSAGES["messages map: one entry per message id"]
 *   MESSAGES --> READ["read: a page, oldest first"]
 * ```
 *
 * The document holds a `meta` map (its kind, schema and thread) and a `messages` map from
 * message id to an entry map: `at`, `authorKind`, `authorName`, `kind` and `text`. Keying by
 * id makes a post sent twice one message. Everything read back is checked, since a vault file
 * is input like any other: an entry not in its form is left out of every page.
 */
import { ArgumentError } from "@notorious/validation/errors";
import { LoroMap } from "loro-crdt";
import {
  BOARD_ID_PATTERN,
  FORMAT_VERSIONS,
  MAX_NAME,
  MAX_THREAD_MESSAGE,
  MAX_THREAD_MESSAGES,
  MAX_THREAD_PAGE,
  messageText,
  THREAD_ID_PATTERN,
  THREAD_MESSAGE_KINDS,
  type ThreadMessageView,
  type ThreadPageView,
  withoutHiddenCharacters,
  WRITER_KINDS,
} from "@notorious/protocol";
import { CrdtDocument, loroOf } from "./crdt.ts";
import { type DocumentFamily, migrateDocument } from "./migrations/family.ts";
import { THREAD_MESSAGES_MIGRATIONS } from "./migrations/threadMessagesRegistry.ts";
import type { Migration } from "./migrations/step.ts";

/**
 * The thread messages schema this build writes and reads.
 */
export const THREAD_MESSAGES_SCHEMA = FORMAT_VERSIONS.threadMessagesSchema;

/**
 * Why a thread's messages could not be read or a message could not be posted.
 */
export type ThreadMessagesProblem =
  | "newer_schema"
  | "bad_schema"
  | "not_a_thread"
  | "other_thread"
  | "bad_message"
  | "full"
  | "migration_failed";

/**
 * A thread document this build cannot read, or a message it refuses, with the reason.
 */
export class ThreadMessagesError extends ArgumentError {
  readonly problem: ThreadMessagesProblem;

  constructor(
    problem: ThreadMessagesProblem,
    message: string,
    options: { readonly cause?: unknown } = {},
  ) {
    super({ code: "thread.messages-refused", message, context: { problem }, cause: options.cause });
    this.name = "ThreadMessagesError";
    this.problem = problem;
  }
}

/**
 * A time as the document keeps it: a whole number of milliseconds, zero or more.
 */
function isTime(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * One message read back, or null when its entry is not in its form. The text and the name are
 * cleaned again, so a file written by hand reads as a post would have been kept.
 */
function readMessage(id: string, value: unknown): ThreadMessageView | null {
  if (!BOARD_ID_PATTERN.test(id) || !(value instanceof LoroMap)) return null;
  const at: unknown = value.get("at");
  const authorKind = WRITER_KINDS.find((kind) => kind === value.get("authorKind"));
  const authorName: unknown = value.get("authorName");
  const kind = THREAD_MESSAGE_KINDS.find((known) => known === value.get("kind"));
  const text: unknown = value.get("text");
  if (!isTime(at) || authorKind === undefined || kind === undefined) return null;
  if (typeof authorName !== "string" || typeof text !== "string") return null;
  const name = withoutHiddenCharacters(authorName.slice(0, MAX_NAME * 4), MAX_NAME);
  const kept = messageText(text.slice(0, MAX_THREAD_MESSAGE * 2), MAX_THREAD_MESSAGE);
  if (name === "" || kept === "") return null;
  return { id, author: { kind: authorKind, name }, at, kind, text: kept };
}

/**
 * The message `message` as it is kept, or a refusal naming the field at fault.
 */
function cleanMessage(message: ThreadMessageView): ThreadMessageView {
  if (typeof message.id !== "string" || !BOARD_ID_PATTERN.test(message.id)) {
    throw new ThreadMessagesError("bad_message", "id: must be a message id");
  }
  if (!isTime(message.at)) throw new ThreadMessagesError("bad_message", "at: must be a time");
  const authorKind = WRITER_KINDS.find((kind) => kind === message.author?.kind);
  const name = typeof message.author?.name === "string"
    ? withoutHiddenCharacters(message.author.name.slice(0, MAX_NAME * 4), MAX_NAME)
    : "";
  if (authorKind === undefined || name === "") {
    throw new ThreadMessagesError("bad_message", "author: must be a person or an agent, by name");
  }
  const kind = THREAD_MESSAGE_KINDS.find((known) => known === message.kind);
  if (kind === undefined) {
    throw new ThreadMessagesError("bad_message", "kind: must be a request or a message");
  }
  const text = typeof message.text === "string"
    ? messageText(message.text, MAX_THREAD_MESSAGE)
    : "";
  if (text === "") throw new ThreadMessagesError("bad_message", "text: must say something");
  return { id: message.id, author: { kind: authorKind, name }, at: message.at, kind, text };
}

/**
 * Where a message stands in its thread: its id, its time and its entry, read without its text.
 */
interface PlacedEntry {
  readonly id: string;
  readonly at: number;
  readonly entry: LoroMap;
}

/**
 * Where entry `value` stands in the thread, or null when its id or time is not in its form. Only
 * the time is read, so placing every message of a long thread never reads or cleans its text.
 */
function placeEntry(id: string, value: unknown): PlacedEntry | null {
  if (!BOARD_ID_PATTERN.test(id) || !(value instanceof LoroMap)) return null;
  const at: unknown = value.get("at");
  return isTime(at) ? { id, at, entry: value } : null;
}

/**
 * Orders messages oldest first, by time and then by id, so every replica reads one order.
 */
function byTime(first: PlacedEntry, second: PlacedEntry): number {
  return first.at - second.at || (first.id < second.id ? -1 : first.id > second.id ? 1 : 0);
}

/**
 * The index in `placed` a page ends just before: that of message `before` when it reads in its
 * form, and otherwise the end of the thread, so a `before` naming no message (or an entry left out
 * of every page) answers the latest page.
 */
function pageEnd(placed: readonly PlacedEntry[], before: string | null): number {
  if (before === null) return placed.length;
  const found = placed.findIndex((each) => each.id === before);
  return readPlaced(placed[found]) === null ? placed.length : found;
}

/**
 * The message a placed entry holds, read and cleaned, or null for none or one not in its form.
 */
function readPlaced(placed: PlacedEntry | undefined): ThreadMessageView | null {
  return placed === undefined ? null : readMessage(placed.id, placed.entry);
}

/**
 * One thread's messages, read and written through its CRDT document.
 */
export class ThreadMessages {
  readonly document: CrdtDocument;
  readonly thread: string;

  private constructor(document: CrdtDocument, thread: string) {
    this.document = document;
    this.thread = thread;
  }

  /**
   * Thread `thread`'s messages over `document`: a new document when it is empty (a thread
   * whose folder was just made), and otherwise one this build can read, made for that thread.
   */
  static open(thread: string, document: CrdtDocument = CrdtDocument.create()): ThreadMessages {
    if (typeof thread !== "string" || !THREAD_ID_PATTERN.test(thread)) {
      throw new ThreadMessagesError("other_thread", "thread: must be a thread id");
    }
    const meta = loroOf(document).getMap("meta");
    if (meta.get("kind") === undefined && meta.get("schema") === undefined) {
      meta.set("kind", "thread");
      meta.set("schema", THREAD_MESSAGES_SCHEMA);
      meta.set("thread", thread);
      document.commit("thread.created");
    }
    migrateThreadMessages(document);
    if (meta.get("thread") !== thread) {
      throw new ThreadMessagesError("other_thread", "this document holds another thread");
    }
    return new ThreadMessages(document, thread);
  }

  get #messages(): LoroMap {
    return loroOf(this.document).getMap("messages");
  }

  /**
   * How many messages the document holds, counting entries not in their form.
   */
  get size(): number {
    return this.#messages.size;
  }

  /**
   * Keeps `message` as one change, cleaned (ADR-0056), and answers it as kept; a message whose
   * id is already kept is answered as it was first kept and not written again. A message not
   * in its form, or one past MAX_THREAD_MESSAGES, is refused by name.
   */
  post(message: ThreadMessageView): ThreadMessageView {
    const clean = cleanMessage(message);
    const held: unknown = this.#messages.get(clean.id);
    const kept = readMessage(clean.id, held);
    if (kept !== null) return kept;
    // An entry under that id not in its form is left as it is, never written over.
    if (held !== undefined) throw new ThreadMessagesError("bad_message", "id: already used");
    if (this.#messages.size >= MAX_THREAD_MESSAGES) {
      throw new ThreadMessagesError(
        "full",
        `this thread holds ${MAX_THREAD_MESSAGES} messages, the most one thread keeps`,
      );
    }
    const entry = this.#messages.getOrCreateContainer(clean.id, new LoroMap());
    entry.set("at", clean.at);
    entry.set("authorKind", clean.author.kind);
    entry.set("authorName", clean.author.name);
    entry.set("kind", clean.kind);
    entry.set("text", clean.text);
    this.document.commit("thread.posted");
    return clean;
  }

  /**
   * A page of at most `limit` messages, oldest first: the latest ones, or with `before`, the
   * ones just before that message. `more` says whether earlier messages remain. A `before`
   * that names no message answers the latest page. Messages are put in order by their time and
   * id alone, and only the page's own are read and cleaned, so a page of a thread of long
   * messages costs the page, not the thread (#830).
   */
  read(before: string | null = null, limit: number = MAX_THREAD_PAGE): ThreadPageView {
    const placed = this.#placed();
    const count = Number.isSafeInteger(limit) ? Math.max(0, Math.min(limit, MAX_THREAD_PAGE)) : 0;
    // Walk back from the page's end, reading and cleaning only the messages the page holds; an
    // entry whose name or text cleans to nothing is skipped, as it is left out of every page.
    const messages: ThreadMessageView[] = [];
    let index = pageEnd(placed, before) - 1;
    for (; index >= 0 && messages.length < count; index--) {
      const message = readPlaced(placed[index]);
      if (message !== null) messages.push(message);
    }
    // Earlier messages remain when one more entry before the page reads in its form.
    let more = false;
    for (; index >= 0 && !more; index--) {
      more = readPlaced(placed[index]) !== null;
    }
    return { messages: messages.reverse(), more };
  }

  /**
   * Every entry in its place, oldest first, read by id and time alone.
   */
  #placed(): PlacedEntry[] {
    const placed: PlacedEntry[] = [];
    for (const id of this.#messages.keys()) {
      const entry = placeEntry(id, this.#messages.get(id));
      if (entry !== null) placed.push(entry);
    }
    return placed.sort(byTime);
  }
}

/**
 * Reads a thread document's schema version, refusing one this build cannot read.
 */
export function readThreadMessagesSchema(
  document: CrdtDocument,
  current: number = THREAD_MESSAGES_SCHEMA,
): number {
  const meta = loroOf(document).getMap("meta");
  if (meta.get("kind") !== "thread") {
    throw new ThreadMessagesError("not_a_thread", "this document is not a thread");
  }
  const schema: unknown = meta.get("schema");
  if (typeof schema !== "number" || !Number.isSafeInteger(schema) || schema < 1) {
    throw new ThreadMessagesError("bad_schema", "the thread's schema is not a whole number");
  }
  if (schema > current) {
    throw new ThreadMessagesError(
      "newer_schema",
      `this thread uses schema ${schema}, made by a newer Notorious; this version reads up to ${current}`,
    );
  }
  return schema;
}

/**
 * A thread's messages as the shared migration engine sees a document family.
 */
const THREAD_MESSAGES_FAMILY: DocumentFamily = {
  name: "threadMessages",
  noun: "thread schema",
  message: "thread.migrated",
  read: readThreadMessagesSchema,
  refuse: (problem, message) => new ThreadMessagesError(problem, message),
};

/**
 * Brings a thread document up to THREAD_MESSAGES_SCHEMA through the registry (ADR-0305), as one
 * ordinary change with no writer (`thread.migrated:from->to`), and answers the schema it had.
 * There is no step yet, so every thread this build reads is already current; the function is
 * what the first step will run through.
 */
export function migrateThreadMessages(
  document: CrdtDocument,
  steps: readonly Migration[] = THREAD_MESSAGES_MIGRATIONS,
  current: number = THREAD_MESSAGES_SCHEMA,
): number {
  const schema = readThreadMessagesSchema(document, current);
  migrateDocument(THREAD_MESSAGES_FAMILY, document, steps, current);
  return schema;
}
