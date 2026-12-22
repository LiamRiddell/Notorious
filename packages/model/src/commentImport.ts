/**
 * @module
 * Comments in an import (#208, ADR-0212): the `notoriousComments` a JSON Canvas export wrote, read
 * back as threads to start on the imported board. A file is someone else's data, so every thread
 * is a claim, read leniently and checked again by the comment commands that make it.
 *
 * A message's author and time are the board's to stamp (ADR-0192), so an import cannot sign a
 * message as the person the file names. Every imported message is therefore posted by the importer,
 * and its text opens with a line that says who wrote it and when, so the history stays readable
 * and nobody is made to say a thing they did not. Mentions are not carried: an `@` in imported text
 * becomes a full-width `＠`, since a mention notifies a person and wakes an agent, and a file must
 * not do either.
 *
 * ```mermaid
 * flowchart LR
 *   FILE["notoriousComments"] --> READ["Read each thread leniently"]
 *   READ --> PIN{"Pinned to"}
 *   PIN -->|"a node"| BLOCK["A block of the import"]
 *   PIN -->|"an edge"| LINE["A connector of the import"]
 *   PIN -->|"a point"| POINT["The board"]
 *   READ --> TEXT["Each message quoted with its writer and time"]
 * ```
 */
import {
  check,
  fieldsOf,
  is,
  list,
  number,
  optional,
  text,
  unknownValue,
  withFallback,
} from "@notorious/validation";
import {
  COMMENT_AUTHOR,
  type CommentAuthor,
  MAX_COMMENT_MESSAGES,
  MAX_COMMENT_TEXT,
  MAX_PIN_COORDINATE,
  messageText,
} from "@notorious/protocol";

/**
 * The most threads one import starts.
 */
export const MAX_IMPORTED_THREADS = 2_000;

/**
 * The most messages one import posts, all threads together.
 */
export const MAX_IMPORTED_MESSAGES = 10_000;

/**
 * The longest message text read from a file before it is cut to what a message holds.
 */
const MAX_READ_TEXT = 100_000;

/**
 * The most entries of a file's thread list that are looked at, whatever the file holds.
 */
const MAX_LISTED_THREADS = 1_000_000;

/**
 * Where an imported thread is pinned. A `block` pin names the file's node and a `connector` pin the
 * file's edge, which the import turns into the block and connector it made.
 */
export type ImportedPin =
  | { readonly type: "board"; readonly x: number; readonly y: number }
  | { readonly type: "block"; readonly node: string; readonly x: number; readonly y: number }
  | { readonly type: "connector"; readonly edge: string; readonly along: number };

/**
 * A thread to start: where it is pinned, its messages as the text to post (oldest first, the first
 * starts the thread) and whether it was resolved.
 */
export interface ImportedComment {
  readonly pin: ImportedPin;
  readonly messages: readonly string[];
  readonly resolved: boolean;
}

/**
 * A thread of a file, read leniently.
 */
const THREAD_FIELDS = fieldsOf({
  pinnedTo: optional(unknownValue()),
  messages: optional(unknownValue()),
  resolved: optional(unknownValue()),
});

/**
 * The place a thread is pinned to in a file, each field read on its own.
 */
const PIN_FIELDS = fieldsOf({
  node: withFallback(text({ max: 200 }), ""),
  edge: withFallback(text({ max: 200 }), ""),
  x: optional(unknownValue()),
  y: optional(unknownValue()),
  along: optional(unknownValue()),
});

/**
 * A message of a file, read leniently.
 */
const MESSAGE_FIELDS = fieldsOf({
  author: optional(unknownValue()),
  text: withFallback(text({ max: MAX_READ_TEXT }), ""),
  createdAt: withFallback(text({ max: 64 }), ""),
});

/**
 * A resolution of a file: only that it is an object says the thread was resolved.
 */
const RESOLUTION_FIELDS = fieldsOf({ at: optional(unknownValue()) });

/**
 * A file's thread list: a list of anything, looked at one entry at a time.
 */
const THREAD_LIST = list(unknownValue(), { max: MAX_LISTED_THREADS });

/**
 * A number within a range, or undefined for anything else.
 */
function numberIn(value: unknown, min: number, max: number): number | undefined {
  const read = check(number({ min, max }), value);
  return read.ok ? read.value : undefined;
}

/**
 * A fraction of a block or a connector: the number cut into 0 to 1, or undefined for no number.
 */
function fractionOf(value: unknown): number | undefined {
  const read = numberIn(value, -Number.MAX_VALUE, Number.MAX_VALUE);
  return read === undefined ? undefined : Math.min(1, Math.max(0, read));
}

/**
 * Where a thread's `pinnedTo` says it sits, or null when it names nothing the import can use: a
 * node, an edge, or a point on the board, in that order.
 */
export function readPin(value: unknown): ImportedPin | null {
  const read = check(PIN_FIELDS, value);
  if (!read.ok) return null;
  const { node, edge } = read.value;
  if (node !== "") {
    // A pin with no place on its block sits at the block's top right, where Add comment puts it.
    return {
      type: "block",
      node,
      x: fractionOf(read.value.x) ?? 1,
      y: fractionOf(read.value.y) ?? 0,
    };
  }
  if (edge !== "") {
    return { type: "connector", edge, along: fractionOf(read.value.along) ?? 0.5 };
  }
  const x = numberIn(read.value.x, -MAX_PIN_COORDINATE, MAX_PIN_COORDINATE);
  const y = numberIn(read.value.y, -MAX_PIN_COORDINATE, MAX_PIN_COORDINATE);
  return x === undefined || y === undefined ? null : { type: "board", x, y };
}

/**
 * A time as the heading shows it ("2026-10-14 09:30 UTC"), or an empty text for one that is not a
 * date.
 */
export function headingTime(value: string): string {
  const time = Date.parse(value);
  if (Number.isNaN(time)) return "";
  return new Date(time).toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

/**
 * The line that opens an imported message: who wrote it and when, as the file says. A writer the
 * file does not name properly is "An unknown writer".
 */
export function headingOf(author: CommentAuthor | null, createdAt: string): string {
  const when = headingTime(createdAt);
  if (author === null) return when === "" ? "An unknown writer:" : `An unknown writer (${when}):`;
  const detail = when === "" ? author.kind : `${author.kind}, ${when}`;
  return `${author.name} (${detail}):`;
}

/**
 * Text with every `@` made the full-width `＠`, which no mention reads, so an imported message
 * never notifies a person or wakes an agent.
 */
export function withoutMentions(value: string): string {
  return value.replaceAll("@", "＠");
}

/**
 * One message of a file as the text to post, or null for a message with no text of its own. The
 * heading names the writer, the text follows on the next line, and the whole is cut to the length
 * a message holds, so the heading is never the part lost.
 */
export function importedMessage(raw: unknown): string | null {
  const read = check(MESSAGE_FIELDS, raw);
  if (!read.ok) return null;
  const body = messageText(withoutMentions(read.value.text), Number.MAX_SAFE_INTEGER);
  if (body === "") return null;
  const author = check(COMMENT_AUTHOR, read.value.author);
  const heading = headingOf(author.ok ? author.value : null, read.value.createdAt);
  const whole = messageText(withoutMentions(`${heading}\n${body}`), MAX_COMMENT_TEXT);
  return whole === "" ? null : whole;
}

/**
 * The messages of a thread as the text to post, oldest first as the file lists them, at most
 * MAX_COMMENT_MESSAGES and no more than `room` of them.
 */
function importedMessages(value: unknown, room: number): string[] {
  const entries = check(THREAD_LIST, value);
  if (!entries.ok) return [];
  const messages: string[] = [];
  for (const entry of entries.value) {
    if (messages.length >= Math.min(MAX_COMMENT_MESSAGES, room)) break;
    const message = importedMessage(entry);
    if (message !== null) messages.push(message);
  }
  return messages;
}

/**
 * The threads a file's `notoriousComments` holds, as far as they read: at most
 * MAX_IMPORTED_THREADS threads and MAX_IMPORTED_MESSAGES messages in all. A thread with no pin
 * the import can use or no message of its own is left out, and so is an entry that is no thread.
 * Only the file's own fields are read, never anything inherited.
 */
export function readImportedComments(value: unknown): ImportedComment[] {
  const entries = check(THREAD_LIST, value);
  if (!entries.ok) return [];
  const threads: ImportedComment[] = [];
  let posted = 0;
  for (const entry of entries.value) {
    if (threads.length >= MAX_IMPORTED_THREADS || posted >= MAX_IMPORTED_MESSAGES) break;
    const read = check(THREAD_FIELDS, entry);
    if (!read.ok) continue;
    const pin = readPin(read.value.pinnedTo);
    const messages = importedMessages(read.value.messages, MAX_IMPORTED_MESSAGES - posted);
    if (pin === null || messages.length === 0) continue;
    posted += messages.length;
    threads.push({ pin, messages, resolved: is(RESOLUTION_FIELDS, read.value.resolved) });
  }
  return threads;
}
