/**
 * @module
 * How the comment commands plan against a board (#208, ADR-0192). `board.comment.add` starts a
 * thread pinned to the board, a block or a connector, `.reply` adds a message, `.edit` rewrites
 * one the writer wrote, `.remove` takes back a message or a whole thread, and `.move` moves a pin.
 * Who wrote a message and when are never input: the board stamps them from the session that sent
 * the edit, so an agent comments as itself and cannot sign a message with another name.
 *
 * Text is cleaned before it is kept (line breaks as `\n`, hidden characters out) and refused by
 * name when empty or over the limit. A mention is read from the text itself (`@name` for a writer
 * the board knows) and from the mentions the caller names, which must appear in the text.
 *
 * ```mermaid
 * flowchart LR
 *   INPUT["text, anchor, mentions"] --> CLEAN["cleanCommentText"]
 *   CLEAN --> EMPTY{"Anything left?"}
 *   EMPTY -->|"no"| REFUSE["Refused: invalid"]
 *   EMPTY -->|"yes"| WHO["Mentions: named and read from the text"]
 *   WHO --> EDIT["comment, commentReply, commentEdit, commentRemove or commentMove"]
 * ```
 */
import { newCopyId } from "@notorious/model/fragment";
import {
  authorKey,
  type BlocksMessage,
  type BoardOperation,
  cleanCommentText,
  type CommentAnchor,
  type CommentAuthor,
  type CommentDraft,
  type CommentThreadView,
  MAX_BOARD_COMMENTS,
  MAX_COMMENT_MENTIONS,
  mentionsIn,
  namesAuthor,
  samePin,
} from "@notorious/protocol";
import { CommandError, type PlanBoard as Board, type RequestAnswer } from "@notorious/commands";

/**
 * The text of a message as it is kept, refused with `invalid` when nothing shown is left (empty,
 * spaces, hidden characters only).
 */
export function commentTextOf(text: string): string {
  const cleaned = cleanCommentText(text);
  if (cleaned.length === 0) throw new CommandError("invalid", "a comment needs some text");
  return cleaned;
}

/**
 * The writers a message mentions: those it names with `@name` among the board's known writers,
 * and those the caller names, which must be named in the text (a mention the text does not show is
 * refused with `invalid`). Once each, at most MAX_COMMENT_MENTIONS.
 */
export function mentionsFor(
  board: Board,
  text: string,
  named: readonly CommentAuthor[] = [],
): CommentAuthor[] {
  for (const author of named) {
    if (!namesAuthor(text, author)) {
      throw new CommandError("invalid", `the text does not mention @${author.name}`);
    }
  }
  const found = new Map<string, CommentAuthor>();
  for (const author of [...mentionsIn(text, board.commentAuthors()), ...named]) {
    found.set(authorKey(author), { kind: author.kind, name: author.name });
  }
  return [...found.values()].slice(0, MAX_COMMENT_MENTIONS);
}

/**
 * A message draft for `text` under a new id the thread does not use.
 */
function draftFor(
  board: Board,
  taken: (id: string) => boolean,
  text: string,
  named: readonly CommentAuthor[] | undefined,
): CommentDraft {
  const cleaned = commentTextOf(text);
  return {
    id: newCopyId("m", taken),
    text: cleaned,
    mentions: mentionsFor(board, cleaned, named ?? []),
  };
}

/**
 * The edit that starts a thread with its first message. `id` is the thread's id when the caller
 * chose one (so an agent can reply to what it started); otherwise a new one. Refused with
 * `exists` for an id in use, `missing` for a block or a connector the anchor names that is not
 * there, and `too_large` for a board that holds as many threads as it may.
 */
export function planCommentAdd(
  board: Board,
  anchor: CommentAnchor,
  text: string,
  named: readonly CommentAuthor[] | undefined,
  id: string | undefined,
): BoardOperation[] {
  if (id !== undefined && board.comment(id) !== undefined) {
    throw new CommandError("exists", `comment thread ${id} exists`);
  }
  if (board.comments().length >= MAX_BOARD_COMMENTS) {
    throw new CommandError("too_large", `a board holds at most ${MAX_BOARD_COMMENTS} threads`);
  }
  const thread = id ?? newCopyId("m", (one) => board.comment(one) !== undefined);
  const message = draftFor(board, () => false, text, named);
  return [{ action: "comment", id: thread, anchor, message }];
}

/**
 * The thread `id` on `board`, refused with `missing` when there is none.
 */
function threadOf(board: Board, id: string) {
  const thread = board.comment(id);
  if (thread === undefined) throw new CommandError("missing", `no comment thread ${id}`);
  return thread;
}

/**
 * The edit that adds a message to a thread. A reply to a resolved thread reopens it (#209).
 */
export function planCommentReply(
  board: Board,
  id: string,
  text: string,
  named: readonly CommentAuthor[] | undefined,
): BoardOperation[] {
  const thread = threadOf(board, id);
  const used = new Set(thread.messages.map((message) => message.id));
  const message = draftFor(board, (one) => used.has(one), text, named);
  return [{ action: "commentReply", id, message }];
}

/**
 * The edit that rewrites message `messageId` of a thread. The board refuses it with
 * `not_allowed` for a message someone else wrote.
 */
export function planCommentEdit(
  board: Board,
  id: string,
  messageId: string,
  text: string,
  named: readonly CommentAuthor[] | undefined,
): BoardOperation[] {
  const thread = threadOf(board, id);
  if (!thread.messages.some((message) => message.id === messageId)) {
    throw new CommandError("missing", `no message ${messageId} in thread ${id}`);
  }
  const cleaned = commentTextOf(text);
  const message = {
    id: messageId,
    text: cleaned,
    mentions: mentionsFor(board, cleaned, named ?? []),
  };
  return [{ action: "commentEdit", id, message }];
}

/**
 * The edit that takes back message `messageId` of a thread, or the whole thread when no message
 * is named or the message is the first (deleting the first message deletes the thread, which one
 * undo brings back). The board refuses it with `not_allowed` for what someone else wrote.
 */
export function planCommentRemove(
  board: Board,
  id: string,
  messageId: string | undefined,
): BoardOperation[] {
  const thread = threadOf(board, id);
  if (messageId === undefined || thread.messages[0]?.id === messageId) {
    return [{ action: "commentRemove", id }];
  }
  if (!thread.messages.some((message) => message.id === messageId)) {
    throw new CommandError("missing", `no message ${messageId} in thread ${id}`);
  }
  return [{ action: "commentMessageRemove", id, message: messageId }];
}

/**
 * The edit that moves a thread's pin; nothing when it is pinned there already.
 */
export function planCommentMove(
  board: Board,
  id: string,
  anchor: CommentAnchor,
): BoardOperation[] {
  const thread = threadOf(board, id);
  if (samePin(thread.anchor, anchor)) return [];
  return [{ action: "commentMove", id, anchor }];
}

/**
 * The edit that resolves a thread, or reopens it (#209, ADR-0188); nothing when it is already so.
 * Anyone may; a reply to a resolved thread reopens it by itself.
 */
export function planCommentResolve(
  board: Board,
  id: string,
  resolved: boolean,
): BoardOperation[] {
  const thread = threadOf(board, id);
  if ((thread.resolved !== undefined) === resolved) return [];
  return [{ action: "commentResolve", id, resolved }];
}

/**
 * The edit that marks a thread read up to `message`, or its newest message (#209). It is the
 * person's own read state, kept apart from everyone else's, and an agent has none.
 */
export function planCommentRead(
  board: Board,
  id: string,
  message: string | undefined,
): BoardOperation[] {
  const thread = threadOf(board, id);
  if (
    message !== undefined && !thread.messages.some((one) => one.id === message)
  ) {
    throw new CommandError("missing", `no message ${message} in thread ${id}`);
  }
  return [{
    action: "commentRead",
    id,
    ...(message === undefined ? {} : { message }),
  }];
}

/**
 * The edit that marks a thread unread: its newest message from another writer is new again.
 */
export function planCommentUnread(board: Board, id: string): BoardOperation[] {
  threadOf(board, id);
  return [{ action: "commentUnread", id }];
}

/**
 * The edit that marks every thread read.
 */
export function planCommentReadAll(): BoardOperation[] {
  return [{ action: "commentReadAll" }];
}

/**
 * The most threads one `board.comment.list` answers; past it the answer says how many more match.
 */
export const MAX_LISTED_COMMENTS = 1_000;

/**
 * What `board.comment.list` filters by: threads pinned to one block or connector, threads with a
 * message newer than a time (milliseconds since the epoch), and resolved or open threads.
 */
export interface CommentFilter {
  readonly pinnedTo?: string | undefined;
  readonly since?: number | undefined;
  /**
   * True for resolved threads only, false for open ones only (#209); left out for both.
   */
  readonly resolved?: boolean | undefined;
  /**
   * Only threads with a message that mentions this writer, after `since` when that is given
   * (ADR-0192 addendum): how an agent that was not connected when it was mentioned finds out.
   */
  readonly mentioning?: { readonly kind: "person" | "agent"; readonly name: string } | undefined;
}

/**
 * Whether a thread passes a filter: pinned to the item named, and with a message after `since`.
 */
export function commentMatches(thread: CommentThreadView, filter: CommentFilter): boolean {
  const { anchor } = thread;
  if (filter.pinnedTo !== undefined) {
    const target = anchor.type === "block"
      ? anchor.block
      : anchor.type === "connector"
      ? anchor.connector
      : undefined;
    if (target !== filter.pinnedTo) return false;
  }
  if (
    filter.resolved !== undefined &&
    (thread.resolved !== undefined) !== filter.resolved
  ) {
    return false;
  }
  const since = filter.since;
  const mentioning = filter.mentioning;
  return thread.messages.some((message) =>
    (since === undefined || message.createdAt > since) &&
    (mentioning === undefined ||
      message.mentions.some((one) => one.kind === mentioning.kind && one.name === mentioning.name))
  );
}

/**
 * What `board.comment.list` and `board.comment.read` answer from the board's reply: the threads
 * that pass `filter` (at most MAX_LISTED_COMMENTS, oldest first) and how many passed, or for `ids`
 * the named threads, `missing` for one the board does not hold. Text is plain text; nothing in it
 * is rendered as markup.
 */
export function commentAnswer(
  reply: BlocksMessage,
  filter: CommentFilter,
  ids?: readonly string[],
): RequestAnswer {
  const threads = reply.comments ?? [];
  if (ids !== undefined) {
    const named = ids.map((id) => threads.find((thread) => thread.id === id));
    const absent = ids.find((_id, at) => named[at] === undefined);
    if (absent !== undefined) {
      return { ok: false, code: "missing", message: `no comment thread ${absent}` };
    }
    return { ok: true, value: { threads: named } };
  }
  const matching = threads.filter((thread) => commentMatches(thread, filter));
  return {
    ok: true,
    value: { threads: matching.slice(0, MAX_LISTED_COMMENTS), total: matching.length },
  };
}
