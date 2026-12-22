/**
 * @module
 * Comments in the exports (#208, ADR-0192). JSON Canvas has no field for a discussion, so the file
 * carries them under `notoriousComments`, which other tools ignore: each thread with what it is
 * pinned to, its writer and its messages, the time as an ISO date. Markdown lists a block's
 * threads under it as quoted text, and writes the threads that are not pinned to a block it
 * exports (on the board, on a connector, or on a block that is gone) into a file of their own.
 * Every message is text: a character that would read as Markdown or markup is escaped, so a
 * message of `<script>` is shown as typed.
 *
 * Image exports do not draw pins (the reference whiteboard's do not either): a picture of a board
 * is of its blocks. A JSON Canvas import reads the threads back (ADR-0212, `commentImport.ts`),
 * each message quoted under its writer's name and posted by the importer, since an import could
 * only sign them with its own writer's name.
 *
 * ```mermaid
 * flowchart LR
 *   THREADS["The board's threads"] --> JSON["JSON Canvas: notoriousComments"]
 *   THREADS --> PINNED{"Pinned to an exported block?"}
 *   PINNED -->|"yes"| QUOTED["Quoted under the block"]
 *   PINNED -->|"no"| FILE["Comments.md"]
 * ```
 */
import { isoTimeOf } from "@notorious/common";
import type { CommentThreadView } from "@notorious/protocol";

/**
 * One message of a thread as a reader holds it.
 */
type Message = CommentThreadView["messages"][number];

/**
 * Text as Markdown shows it plainly: the characters Markdown or HTML would read as markup are
 * escaped with a backslash, line breaks kept.
 */
export function plainMarkdown(text: string): string {
  return text.replace(/[\\`*_{}\[\]<>#|~]/g, "\\$&");
}

/**
 * A time as an ISO date in UTC, or an empty text for a time that is not a date.
 */
function isoOf(time: number): string {
  return isoTimeOf(time) ?? "";
}

/**
 * One message as quoted Markdown lines: who wrote it and when, then its text.
 */
function quotedMessage(message: Message): string {
  const edited = message.editedAt === undefined ? "" : `, edited ${isoOf(message.editedAt)}`;
  const heading = `**${plainMarkdown(message.author.name)}** (${message.author.kind}, ` +
    `${isoOf(message.createdAt)}${edited})`;
  const lines = plainMarkdown(message.text).split("\n").map((line) => `> ${line}`.trimEnd());
  return [`> ${heading}`, ">", ...lines].join("\n");
}

/**
 * A thread as quoted Markdown: its messages, oldest first, one quote after another.
 */
export function quotedThread(thread: CommentThreadView): string {
  const body = thread.messages.map(quotedMessage).join("\n>\n");
  const resolved = thread.resolved;
  if (resolved === undefined) return body;
  // A resolved thread says so first (#209), by whom and when.
  const note = `> *Resolved by ${plainMarkdown(resolved.by.name)}, ${isoOf(resolved.at)}*`;
  return `${note}\n>\n${body}`;
}

/**
 * The threads under a block's entry: a heading line and each thread quoted, or an empty text for
 * a block with none.
 */
export function quotedThreads(threads: readonly CommentThreadView[]): string {
  if (threads.length === 0) return "";
  return `Comments:\n\n${threads.map(quotedThread).join("\n\n")}\n`;
}

/**
 * Where a thread is pinned, in words: the block's id, the connector's, or the point on the board.
 */
function pinWords(thread: CommentThreadView): string {
  const { anchor } = thread;
  if (anchor.type === "block") return `block ${anchor.block}`;
  if (anchor.type === "connector") return `connector ${anchor.connector}`;
  return `the board at ${Math.round(anchor.x)}, ${Math.round(anchor.y)}`;
}

/**
 * The file of threads not pinned to a block the export wrote: each under a heading naming where it
 * was pinned. An empty text for none.
 */
export function looseThreadsMarkdown(threads: readonly CommentThreadView[]): string {
  if (threads.length === 0) return "";
  const body = threads.map((thread) =>
    `## ${plainMarkdown(pinWords(thread))}\n\n${quotedThread(thread)}\n`
  ).join("\n");
  return `# Comments\n\n${body}`;
}

/**
 * The threads as JSON Canvas carries them under `notoriousComments`: plain data, the times as ISO
 * dates.
 */
export function commentsToJson(threads: readonly CommentThreadView[]): unknown[] {
  return threads.map((thread) => ({
    id: thread.id,
    pinnedTo: thread.anchor.type === "board"
      ? { x: thread.anchor.x, y: thread.anchor.y }
      : thread.anchor.type === "block"
      ? { node: thread.anchor.block, x: thread.anchor.x, y: thread.anchor.y }
      : { edge: thread.anchor.connector, along: thread.anchor.along },
    createdBy: { kind: thread.createdBy.kind, name: thread.createdBy.name },
    ...(thread.resolved === undefined ? {} : {
      resolved: {
        by: { kind: thread.resolved.by.kind, name: thread.resolved.by.name },
        at: isoOf(thread.resolved.at),
      },
    }),
    messages: thread.messages.map((message) => ({
      id: message.id,
      author: { kind: message.author.kind, name: message.author.name },
      text: message.text,
      createdAt: isoOf(message.createdAt),
      ...(message.editedAt === undefined ? {} : { editedAt: isoOf(message.editedAt) }),
      mentions: message.mentions.map((one) => ({ kind: one.kind, name: one.name })),
    })),
  }));
}
