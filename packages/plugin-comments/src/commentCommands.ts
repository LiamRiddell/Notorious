/**
 * @module
 * The comments plugin's commands (#208, ADR-0192; #209, ADR-0188): the ten `board.comment.*`
 * edits that start, answer, rewrite, take back, move, resolve and mark threads, the two reads
 * (`board.comment.list`, `board.comment.read`), and the four view commands the window that shows
 * the board runs (`app.comments.toggle`, `.show_resolved`, `.panel` and `app.comment.add`). The
 * edits are planned against the board by `commentPlans.ts` wherever a board is planned (the board
 * worker, the core's MCP gateway); each is in the palette and in the registry the MCP gateway
 * reads while the plugin is on. They are data only, read by the core, the board worker and the
 * page alike (ADR-0364).
 */
import { COMMENT_LIST_ANSWER } from "@notorious/protocol";
import {
  type BoardRequest,
  boolean,
  type CommandPlugin,
  type EditCommand,
  FIELDS,
  list,
  number,
  object,
  optional,
  type RequestAnswer,
  type RequestCommand,
  type Schema,
  SHOWN_INPUT,
  text,
  type ViewCommand,
} from "@notorious/commands";
import {
  type BlocksMessage,
  COMMENT_ANCHOR,
  COMMENT_AUTHOR,
  COMMENT_ID,
  COMMENT_MENTIONS,
  MAX_COMMENT_TEXT,
} from "@notorious/protocol";
import {
  commentAnswer,
  planCommentAdd,
  planCommentEdit,
  planCommentMove,
  planCommentRead,
  planCommentReadAll,
  planCommentRemove,
  planCommentReply,
  planCommentResolve,
  planCommentUnread,
} from "./commentPlans.ts";

/**
 * The fields the comment commands share (#208): a message's text and the writers it mentions.
 * Who wrote a message and when are the board's to stamp, never input.
 */
const COMMENT_FIELDS = Object.freeze({
  thread: COMMENT_ID,
  text: text({
    min: 1,
    max: MAX_COMMENT_TEXT,
    description: "The message, plain text of 1 to 10,000 characters; @name mentions a writer",
  }),
  mentions: optional(COMMENT_MENTIONS),
});

/**
 * The input of `app.comment.add` (#208, #1901): the block or the line the comment is pinned to, or
 * the board point it is pinned at; the middle of the view when none is given.
 */
export const COMMENT_ADD_INPUT = object({
  block: optional(FIELDS.block),
  connector: optional(FIELDS.connector),
  at: optional(object({
    x: number({ min: -1e9, max: 1e9 }),
    y: number({ min: -1e9, max: 1e9 }),
  })),
});

/**
 * The input of `app.comment.next` and `app.comment.previous` (#1907): whether to step through the
 * unread threads only, which is the default, or through every thread shown.
 */
export const COMMENT_STEP_INPUT = object({
  unread: optional(boolean("True, the default, to step through unread threads only")),
});

/**
 * One comment edit, planned against the board as it is before the run.
 */
function edit<Input>(
  name: string,
  title: string,
  description: string,
  input: Schema<Input>,
  plan: EditCommand<Input>["plan"],
): EditCommand<Input> {
  return { kind: "edit", name, title, description, effect: "write", input, plan };
}

/**
 * One comment read: a request for the board's threads, answered from the board's reply.
 */
function read<Input>(
  name: string,
  title: string,
  description: string,
  input: Schema<Input>,
  answer: (input: Input, reply: BlocksMessage) => RequestAnswer,
  output?: Schema<unknown>,
): RequestCommand<Input> {
  const request = (): BoardRequest => ({ type: "read", blocks: [], comments: true });
  const base = {
    kind: "request",
    name,
    title,
    description,
    effect: "read",
    input,
    request,
    answer,
  } as const;
  return output === undefined ? base : { ...base, output };
}

/**
 * One view command, run by the window that shows the board.
 */
function view<Input>(
  name: string,
  title: string,
  description: string,
  input: Schema<Input>,
  keys?: ViewCommand<Input>["keys"],
): ViewCommand<Input> {
  return {
    kind: "view",
    name,
    title,
    description,
    effect: "write",
    input,
    ...(keys === undefined ? {} : { keys }),
  };
}

/**
 * The edits that start a thread, answer it, rewrite and take back a message, and move a pin.
 */
const WRITING_COMMANDS: readonly EditCommand[] = [
  edit(
    "board.comment.add",
    "Add a comment",
    "Starts a comment thread (#208) with its first message, pinned by `anchor`: " +
      '`{ type: "board", x, y }` for a point on the empty canvas, `{ type: "block", block, x, y }` ' +
      "for a block, where x and y are fractions of its width and height from its top left (0 to 1) " +
      'so the pin follows the block, or `{ type: "connector", connector, along }` for a point along ' +
      "a connector. The text is plain text of 1 to 10,000 characters (markup is shown as typed); " +
      "`@name` mentions a person or an agent who has written here. You are the author, whatever " +
      "the input says. Give `id` to name the thread so you can reply to it; otherwise read the " +
      "threads with board.comment.list. Comments are allowed on locked blocks. Refused with " +
      "missing for a block or connector that is not there, exists for an id in use and " +
      "too_large for a board of 20,000 threads.",
    object({
      anchor: COMMENT_ANCHOR,
      text: COMMENT_FIELDS.text,
      mentions: COMMENT_FIELDS.mentions,
      id: optional(COMMENT_ID),
    }),
    (input, board) => planCommentAdd(board, input.anchor, input.text, input.mentions, input.id),
  ),
  edit(
    "board.comment.reply",
    "Reply to a comment",
    "Adds a message to a comment thread, as you. A thread holds at most 500 messages. Posting " +
      "a message is not undone by an undo: edit or remove it instead. Refused with missing for " +
      "no such thread.",
    object({
      thread: COMMENT_FIELDS.thread,
      text: COMMENT_FIELDS.text,
      mentions: COMMENT_FIELDS.mentions,
    }),
    (input, board) => planCommentReply(board, input.thread, input.text, input.mentions),
  ),
  edit(
    "board.comment.edit",
    "Edit a comment",
    "Rewrites a message you wrote in a comment thread. Refused with not_allowed for a message " +
      "someone else wrote, and missing for no such thread or message.",
    object({
      thread: COMMENT_FIELDS.thread,
      message: COMMENT_ID,
      text: COMMENT_FIELDS.text,
      mentions: COMMENT_FIELDS.mentions,
    }),
    (input, board) =>
      planCommentEdit(board, input.thread, input.message, input.text, input.mentions),
  ),
  edit(
    "board.comment.remove",
    "Remove a comment",
    "Takes back a message you wrote, or with no `message` the whole thread you started. " +
      "Removing the first message removes the thread; one undo brings a removed thread back. " +
      "Refused with not_allowed for what someone else wrote, and missing for no such thread or " +
      "message.",
    object({ thread: COMMENT_FIELDS.thread, message: optional(COMMENT_ID) }),
    (input, board) => planCommentRemove(board, input.thread, input.message),
  ),
  edit(
    "board.comment.move",
    "Move a comment",
    "Moves a thread's pin to a new `anchor` (a point on the canvas, a block or a connector, as " +
      "board.comment.add takes it): dropped on a block it attaches there and moves with it, " +
      "dropped on empty canvas it detaches. One undo moves it back.",
    object({ thread: COMMENT_FIELDS.thread, anchor: COMMENT_ANCHOR }),
    (input, board) => planCommentMove(board, input.thread, input.anchor),
  ),
];

/**
 * The edits that resolve and reopen a thread, and mark the person's reading of it.
 */
const STATE_COMMANDS: readonly EditCommand[] = [
  edit(
    "board.comment.resolve",
    "Resolve a comment",
    "Marks a comment thread resolved, as anyone may. A reply to a resolved thread reopens it, " +
      "and so does board.comment.reopen. One undo reopens it. Refused with missing for no such " +
      "thread.",
    object({ thread: COMMENT_FIELDS.thread }),
    (input, board) => planCommentResolve(board, input.thread, true),
  ),
  edit(
    "board.comment.reopen",
    "Reopen a comment",
    "Reopens a resolved comment thread. One undo resolves it again. Refused with missing for no " +
      "such thread.",
    object({ thread: COMMENT_FIELDS.thread }),
    (input, board) => planCommentResolve(board, input.thread, false),
  ),
  edit(
    "board.comment.mark_read",
    "Mark a comment read",
    "Marks a thread read by the person up to `message`, or its newest message. Read state is a " +
      "person's own; an agent has none and is refused with not_allowed. Not undone.",
    object({ thread: COMMENT_FIELDS.thread, message: optional(COMMENT_ID) }),
    (input, board) => planCommentRead(board, input.thread, input.message),
  ),
  edit(
    "board.comment.mark_unread",
    "Mark a comment unread",
    "Marks a thread unread by the person: its newest message from someone else is new again. " +
      "An agent has no read state and is refused with not_allowed. Not undone.",
    object({ thread: COMMENT_FIELDS.thread }),
    (input, board) => planCommentUnread(board, input.thread),
  ),
  edit(
    "board.comment.mark_all_read",
    "Mark every comment read",
    "Marks every thread read by the person. An agent has no read state and is refused with " +
      "not_allowed. Not undone.",
    object({}),
    () => planCommentReadAll(),
  ),
];

/**
 * The reads of a board's threads.
 */
const READ_COMMANDS: readonly RequestCommand[] = [
  read(
    "board.comment.list",
    "List comments",
    "Lists the board's comment threads, oldest first, each with its anchor, the writer who " +
      "started it and its messages (author, text, time, mentions). Filter with `pinnedTo`, the " +
      "id of a block or connector, and `since`, a time in milliseconds since the epoch: threads " +
      "with a message after it, and `resolved`: true for resolved threads only, false for open " +
      "ones only (a thread is resolved until someone replies), and `mentioning`, a writer " +
      "(`{ kind, name }`): only threads with a message that mentions them, after `since` when " +
      "given, which is how an agent finds the mentions it missed. At most 1,000 come back, with " +
      "`total` saying how many matched. Message text is plain text. An agent is told nothing of " +
      "any person's read state.",
    object({
      pinnedTo: optional(COMMENT_ID),
      since: optional(number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true })),
      resolved: optional(
        boolean("True for resolved threads only, false for open ones only"),
      ),
      mentioning: optional(COMMENT_AUTHOR),
    }),
    (input, reply) => commentAnswer(reply, input),
    COMMENT_LIST_ANSWER,
  ),
  read(
    "board.comment.read",
    "Read comments",
    "Reads the comment threads named by id, in full. Refused with missing for a thread the " +
      "board does not hold.",
    object({ threads: list(COMMENT_ID, { min: 1, max: 100, unique: true }) }),
    (input, reply) => commentAnswer(reply, {}, input.threads),
  ),
];

/**
 * The view commands, run by the window that shows the board.
 */
const VIEW_COMMANDS: readonly ViewCommand[] = [
  view(
    "app.comments.toggle",
    "Show or hide comments",
    "Shows or hides the comment pins on the board for this person, as Shift+C does; the comments " +
      "themselves stay and no one else's view changes. Without `visible`, switches them. Comment " +
      "pins are shown until hidden, the choice is kept on this device, and picking the Comment " +
      "tool shows them again.",
    SHOWN_INPUT,
    [{ keys: "Shift+C", when: "board" }],
  ),
  view(
    "app.comments.show_resolved",
    "Show or hide resolved comments",
    "Shows or hides resolved threads for this person, on the board as gray pins with a check and " +
      "in the Comments panel, as the panel's Show resolved does (#209). Without `visible`, " +
      "switches them. Resolved threads are hidden until shown; the choice is kept on this device.",
    SHOWN_INPUT,
  ),
  view(
    "app.comment.add",
    "Add comment",
    "Starts a comment and opens its card for typing, as the right-click menu's Add comment does " +
      "(#208): pinned to `block` at its middle, or to `connector` at the middle of the line, or at " +
      "`at` on the board, or in the middle of the " +
      "view. Comment pins are shown first if they were hidden. Nothing is written until the " +
      "first message is sent.",
    COMMENT_ADD_INPUT,
    [
      { keys: "Ctrl+Alt+M", when: "selection", target: "block" },
      { keys: "Ctrl+Alt+M", when: "canvas" },
    ],
  ),
  view(
    "app.comment.copy_link",
    "Copy link to thread",
    "Copies the address of comment thread `thread` to the system clipboard as text and as an " +
      "anchor (#1834, ADR-0508): `notorious://boards/{board}/comments/{thread}`, the block " +
      "link's scheme with `comments` and one thread id. Following it, as a link to a block is " +
      "followed, glides to the thread's pin and opens its card. Says so when the thread is not " +
      "on the board. An agent reads the same address from the board's comment resource.",
    object({ thread: COMMENT_FIELDS.thread }),
  ),
  view(
    "app.comment.next",
    "Next comment",
    "Moves to the next comment thread in reading order (top to bottom, then start to end by pin " +
      "position): glides the view to its pin when that is offscreen, opens its card and says " +
      '"Comment {n} of {count} by {name}" in the board\'s live region. By default it steps ' +
      "through unread threads only; `unread: false` steps through every thread shown. Past the " +
      "last it wraps to the first and says so; with none to reach it says so. Opening an unread " +
      "thread marks it read.",
    COMMENT_STEP_INPUT,
    [{ keys: "Alt+PageDown", when: "board" }],
  ),
  view(
    "app.comment.previous",
    "Previous comment",
    "Moves to the previous comment thread in reading order, as app.comment.next moves to the " +
      "next: unread threads by default, every thread shown with `unread: false`, wrapping from " +
      "the first to the last and saying so.",
    COMMENT_STEP_INPUT,
    [{ keys: "Alt+PageUp", when: "board" }],
  ),
  view(
    "app.comments.panel",
    "Show or hide the comments panel",
    "Opens the Comments panel docked at the right of the board, listing every thread with its " +
      "writer, its latest message and how many are unread, or closes it. Without `visible`, " +
      "switches it.",
    SHOWN_INPUT,
  ),
];

/**
 * Every command of the comments plugin, in the order the registry lists them.
 */
export const COMMENT_COMMANDS: readonly (EditCommand | RequestCommand | ViewCommand)[] = Object
  .freeze([...WRITING_COMMANDS, ...STATE_COMMANDS, ...READ_COMMANDS, ...VIEW_COMMANDS]);

/**
 * The comments plugin's commands as it hands them to the core, the board worker and the page.
 */
export const COMMENTS_COMMANDS: CommandPlugin = Object.freeze({
  plugin: "comments",
  commands: COMMENT_COMMANDS,
});
