/**
 * @module
 * Writes and reads who made a change, why, and in which thread, in its commit message. A board
 * actor commits each command with the message `{"author":{"kind","name"},"note","step"}`, and
 * adds `"thread"` when the writer works in one (boardActor.ts); anything else (the board's creation, a
 * migration, a change from an older build, or a hostile file) reads as no author, no note and
 * no thread. Names and notes are shown in the timeline, so they are cut to their limits and
 * cleared of control and direction-override characters. A change that is one half of a command
 * that wrote several documents also names its `group` and the other documents' versions it was
 * made against (`deps`, ADR-0404 §5), read back by `readCommitGroup`.
 */
import {
  MAX_NAME,
  MAX_NOTE,
  THREAD_ID_PATTERN,
  withoutHiddenCharacters,
  WRITER_KINDS,
  type WriterKind,
} from "@notorious/protocol";
import { type GroupLink, readGroupLink } from "@notorious/protocol/documentGroup";
import { check, checkJson, oneOf, ownField, unknownValue } from "@notorious/validation";

/**
 * The author and note a commit message records.
 */
export interface CommitAuthorship {
  readonly author: { readonly kind: WriterKind; readonly name: string } | null;
  readonly note: string | null;
  /**
   * The thread the change belongs to, or null for none (a person's edits, an older build).
   */
  readonly thread: string | null;
}

/**
 * The message of the change that puts a board back after a command was refused halfway. The
 * edits it undoes come directly before it with no message, and a list of changes leaves both out.
 */
export const REFUSED_COMMAND = "reverted: a refused command";

/**
 * The message of the change that puts a board back after a vote was refused halfway.
 */
export const REFUSED_VOTE = "reverted: a refused vote";

/**
 * The longest message read. A board actor's messages are far shorter; Loro keeps up to 1,000
 * characters of one (crdt.ts).
 */
const MAX_MESSAGE = 4_000;

/**
 * The kind of writer an author is.
 */
const WRITER_KIND = oneOf(WRITER_KINDS);

const NOTHING: CommitAuthorship = Object.freeze({ author: null, note: null, thread: null });

/**
 * `value` as text a person can read, or null when it is not text or nothing shown is left.
 */
function clean(value: unknown, limit: number): string | null {
  if (typeof value !== "string") return null;
  const text = withoutHiddenCharacters(value, limit);
  return text === "" ? null : text;
}

/**
 * Reads a commit message, or null, as the actor writes it.
 */
export function readCommitMessage(message: string | null): CommitAuthorship {
  if (message === null || message.length > MAX_MESSAGE || !message.startsWith("{")) {
    return NOTHING;
  }
  // A message that is not JSON was not written by the actor: it carries no authorship.
  const read = checkJson(unknownValue(), message);
  if (!read.ok) return NOTHING;
  const parsed = read.value;
  if (Array.isArray(parsed)) return NOTHING;
  const note = clean(ownField(parsed, "note"), MAX_NOTE);
  const thread = threadOf(ownField(parsed, "thread"));
  const author = ownField(parsed, "author");
  if (Array.isArray(author)) return { author: null, note, thread };
  const kind = check(WRITER_KIND, ownField(author, "kind"));
  const name = clean(ownField(author, "name"), MAX_NAME);
  if (!kind.ok || name === null) return { author: null, note, thread };
  return { author: { kind: kind.value, name }, note, thread };
}

/**
 * A writer's edit session that is still open: the writer, its group and the change number
 * that opened it.
 */
export interface OpenStep {
  readonly session: string;
  readonly group: string;
  readonly step: number;
}

/**
 * The step a change belongs to, and the edit session left open after it (#342). The history
 * keeps a writer's consecutive changes with the same message as one change, so the message
 * names its step: a change of the edit session still open (the same writer and group, as when
 * typing) shares that session's step and merges into it, and any other change opens a step of
 * its own numbered `seq`, so it stays a point the replay can stop at. A change in no group
 * leaves no session open.
 */
export function stepOf(
  open: OpenStep | null,
  session: string,
  group: string | null,
  seq: number,
): { readonly step: number; readonly open: OpenStep | null } {
  if (group === null) return { step: seq, open: null };
  if (open !== null && open.session === session && open.group === group) {
    return { step: open.step, open };
  }
  return { step: seq, open: { session, group, step: seq } };
}

/**
 * The most characters of a commit message the document keeps (`CrdtDocument.commit`).
 */
export const MAX_KEPT_MESSAGE = 1_000;

/**
 * The commit message for a change by `author` in `step`. A person's edits name no thread, so
 * the field is left out rather than written as null, and a change in no group names none. A
 * message that would not be kept whole has its note cut until it is, so the link is never lost.
 */
export function writeCommitMessage(
  author: { readonly kind: WriterKind; readonly name: string },
  note: string | null,
  thread: string | null,
  step: number,
  link: GroupLink | null = null,
): string {
  const write = (kept: string | null) =>
    JSON.stringify({
      author,
      note: kept,
      ...(thread === null ? {} : { thread }),
      step,
      ...(link === null ? {} : { group: link.group, deps: link.deps }),
    });
  return fitted(write, note);
}

/**
 * The message `write` makes of `note`, the note cut short until the message is kept whole.
 */
export function fitted(write: (note: string | null) => string, note: string | null): string {
  let message = write(note);
  let kept = note;
  while (message.length > MAX_KEPT_MESSAGE && kept !== null && kept !== "") {
    kept = kept.slice(0, Math.max(0, kept.length - (message.length - MAX_KEPT_MESSAGE) - 1));
    message = write(kept);
  }
  return message;
}

/**
 * The group a commit message names and the versions it was made against, or null for a change in
 * no group, a message no actor wrote, and a link that does not read (a hostile file).
 */
export function readCommitGroup(message: string | null): GroupLink | null {
  return readGroupLink(message);
}

/**
 * `value` as a thread id, or null when it is not one.
 */
export function threadOf(value: unknown): string | null {
  return typeof value === "string" && THREAD_ID_PATTERN.test(value) ? value : null;
}
