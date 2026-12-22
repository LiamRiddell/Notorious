/**
 * @module
 * Comments (#208, ADR-0192): threads of messages a board keeps, pinned to a point on the board, to
 * a block or to a connector. A thread is an id, an anchor, the writer who started it and its
 * messages, oldest first. A message is an id, its author, its text, the time it was posted, the
 * time it was last edited and the writers it mentions.
 *
 * Who wrote a message is never sent by the writer: the board stamps the author from the session
 * that sent the edit, and the time from its own clock. Until accounts exist a writer's identity is
 * its kind and its name, so an author is `{ kind, name }` and a mention names one the same way.
 *
 * ```mermaid
 * flowchart LR
 *   THREAD["Thread: id, anchor, createdBy"] --> MESSAGES["Messages, oldest first"]
 *   ANCHOR{"Anchor"} -->|"board"| POINT["A point: x, y"]
 *   ANCHOR -->|"block"| BLOCK["A block and a fraction of its width and height"]
 *   ANCHOR -->|"connector"| LINE["A connector and a fraction along it"]
 *   BLOCK -->|"block removed"| FREE["Free pin at its last place"]
 *   THREAD --> ANCHOR
 * ```
 */
import {
  type Infer,
  type InferReadonly,
  list,
  literal,
  number,
  object,
  oneOf,
  optional,
  refine,
  text,
  variant,
} from "@notorious/validation";
import { ITEM_ID_PATTERN, MAX_NAME, WRITER_KINDS } from "./collaboration.ts";
import { cutToUnits, isHiddenCharacter, messageText } from "./hiddenCharacters.ts";

/**
 * The longest message, in UTF-16 units, as every text schema counts.
 */
export const MAX_COMMENT_TEXT = 10_000;

/**
 * The most messages one thread holds.
 */
export const MAX_COMMENT_MESSAGES = 500;

/**
 * The most threads one board keeps.
 */
export const MAX_BOARD_COMMENTS = 20_000;

/**
 * The most writers one message mentions.
 */
export const MAX_COMMENT_MENTIONS = 20;

/**
 * How far from the origin a free pin may lie, as a block may.
 */
export const MAX_PIN_COORDINATE = 1e9;

/**
 * A thread's or a message's id: letters, digits, `_` and `-`, as a block's.
 */
export const COMMENT_ID = text({
  max: 64,
  pattern: ITEM_ID_PATTERN,
  description: "A comment's id",
});

/**
 * Whether a writer's name is shown as written: 1 to MAX_NAME characters, no hidden characters.
 */
function plainName(name: string): boolean {
  if (name.length === 0 || name.trim() !== name) return false;
  return Array.from(name).every((character) => !isHiddenCharacter(character.codePointAt(0) ?? 0));
}

/**
 * Who wrote a message or is mentioned in one: a person or an agent, and the name they wrote under.
 */
export const COMMENT_AUTHOR = object({
  kind: oneOf(WRITER_KINDS),
  name: refine(
    text({ min: 1, max: MAX_NAME, description: "The writer's name" }),
    plainName,
    "must have no hidden characters and no spaces at its ends",
  ),
});

/**
 * A writer as a message names them.
 */
export type CommentAuthor = InferReadonly<typeof COMMENT_AUTHOR>;

/**
 * A fraction of a block's width or height, or of a connector's length: 0 to 1.
 */
const FRACTION = number({ min: 0, max: 1, description: "A fraction from 0 to 1" });

/**
 * A place on the board.
 */
const COORDINATE = number({ min: -MAX_PIN_COORDINATE, max: MAX_PIN_COORDINATE });

/**
 * A place on the board.
 */
const PLACE = object({ x: COORDINATE, y: COORDINATE });

/**
 * A place on the board, a pin's coordinates.
 */
export type PinPlace = InferReadonly<typeof PLACE>;

/**
 * Where a thread is pinned. A `board` anchor is a point on the empty canvas. A `block` anchor
 * names a block and the pin's place as a fraction of the block's width (`x`) and height (`y`), so
 * the pin follows the block as it moves and resizes. A `connector` anchor names a connector and
 * how far along it the pin sits (`along`, 0 at its start). `at` is the last place the pin was drawn
 * on the board, written when the block or connector it names is removed, so the pin stays there.
 */
export const COMMENT_ANCHOR = variant("type", [
  object({ type: literal("board"), x: COORDINATE, y: COORDINATE }),
  object({
    type: literal("block"),
    block: COMMENT_ID,
    x: FRACTION,
    y: FRACTION,
    at: optional(PLACE),
  }),
  object({
    type: literal("connector"),
    connector: COMMENT_ID,
    along: FRACTION,
    at: optional(PLACE),
  }),
]);

/**
 * Where a thread is pinned.
 */
export type CommentAnchor = InferReadonly<typeof COMMENT_ANCHOR>;

/**
 * Whether message text is kept as written: line breaks as `\n` and no hidden character other than
 * a tab or a joiner (`messageText` is what makes it so).
 */
function keptText(value: string): boolean {
  return messageText(value, Number.MAX_SAFE_INTEGER) === value && value.length > 0;
}

/**
 * A message's text: 1 to MAX_COMMENT_TEXT characters, plain text. Markup in it is text, never
 * rendered as markup.
 */
export const COMMENT_TEXT = refine(
  text({ min: 1, max: MAX_COMMENT_TEXT, description: "The message, 1 to 10,000 characters" }),
  keptText,
  "must be plain text with no hidden characters and no spaces at its ends",
);

/**
 * The writers a message mentions, by kind and name, once each.
 */
export const COMMENT_MENTIONS = list(COMMENT_AUTHOR, {
  max: MAX_COMMENT_MENTIONS,
  description: "The writers the message mentions",
});

/**
 * A message as an edit carries it: its id, its text and the writers it mentions. The author and
 * the time are the board's to stamp.
 */
export const COMMENT_DRAFT = object({
  id: COMMENT_ID,
  text: COMMENT_TEXT,
  mentions: COMMENT_MENTIONS,
});

/**
 * A message as an edit carries it.
 */
export type CommentDraft = Infer<typeof COMMENT_DRAFT>;

/**
 * One message as a read answers it.
 */
export const COMMENT_MESSAGE = object({
  id: COMMENT_ID,
  author: COMMENT_AUTHOR,
  text: COMMENT_TEXT,
  createdAt: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
  editedAt: optional(number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true })),
  mentions: COMMENT_MENTIONS,
});

/**
 * One message as a read answers it.
 */
export type CommentMessage = Infer<typeof COMMENT_MESSAGE>;

/**
 * Who resolved a thread and when (#209, ADR-0188). A thread is resolved only while no message
 * newer than the one it was resolved at exists, so a reply (even one written at the same moment)
 * reopens it.
 */
export const COMMENT_RESOLUTION = object({
  by: COMMENT_AUTHOR,
  at: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
});

/**
 * Who resolved a thread and when.
 */
export type CommentResolution = InferReadonly<typeof COMMENT_RESOLUTION>;

/**
 * One thread as a read answers it: its anchor, the writer who started it and its messages, oldest
 * first (by time, then id, so every replica orders two replies posted at once alike).
 */
export const COMMENT_THREAD = object({
  id: COMMENT_ID,
  anchor: COMMENT_ANCHOR,
  createdBy: COMMENT_AUTHOR,
  messages: list(COMMENT_MESSAGE, { min: 1, max: MAX_COMMENT_MESSAGES }),
  resolved: optional(COMMENT_RESOLUTION),
});

/**
 * One thread as a read answers it.
 */
export type CommentThread = Infer<typeof COMMENT_THREAD>;

/**
 * One thread as a reader holds it, which it never changes.
 */
export type CommentThreadView = InferReadonly<typeof COMMENT_THREAD>;

/**
 * A board's threads as a read answers them, oldest thread first.
 */
export const BOARD_COMMENTS = list(COMMENT_THREAD, { max: MAX_BOARD_COMMENTS });

/**
 * How far a person has read each thread: the last message they have read, by thread. A thread
 * with no entry has nothing read. Kept per person (#209, ADR-0188), and never sent to an agent.
 */
export const COMMENT_READ_POINTS = list(
  object({ thread: COMMENT_ID, message: COMMENT_ID }),
  { max: MAX_BOARD_COMMENTS },
);

/**
 * A person's read points.
 */
export type CommentReadPoints = InferReadonly<typeof COMMENT_READ_POINTS>;

/**
 * The messages of a thread `reader` has not read: those other writers wrote after the read point
 * `readPoint` (the id of the last message read, or undefined for none). A message the reader wrote
 * themself is never unread, and a read point that names no message of the thread reads as none.
 */
export function unreadMessages(
  thread: CommentThreadView,
  readPoint: string | undefined,
  reader: CommentAuthor,
): CommentThreadView["messages"] {
  const at = readPoint === undefined
    ? -1
    : thread.messages.findIndex((message) => message.id === readPoint);
  return thread.messages.slice(at + 1).filter((message) => !sameAuthor(message.author, reader));
}

/**
 * The most unread threads a badge counts before it reads "99+".
 */
export const UNREAD_BADGE_CAP = 99;

/**
 * The text of the unread badge: the count, or "99+" past the cap, or an empty text for none.
 */
export function unreadBadge(count: number): string {
  if (!(count > 0)) return "";
  return count > UNREAD_BADGE_CAP ? `${UNREAD_BADGE_CAP}+` : String(Math.floor(count));
}

/**
 * The edit that moves a pin: where a thread is pinned now.
 */
export const COMMENT_MOVE = object({ id: COMMENT_ID, anchor: COMMENT_ANCHOR });

/**
 * Orders messages oldest first: the earlier time, then the lower id.
 */
export function byMessageOrder(first: CommentMessage, second: CommentMessage): number {
  if (first.createdAt !== second.createdAt) return first.createdAt - second.createdAt;
  return first.id < second.id ? -1 : first.id > second.id ? 1 : 0;
}

/**
 * Whether two writers are the same: the same kind and the same name.
 */
export function sameAuthor(first: CommentAuthor, second: CommentAuthor): boolean {
  return first.kind === second.kind && first.name === second.name;
}

/**
 * A writer as one string, the key a Map holds them under. A Map never reads `__proto__` or
 * `constructor` as anything but a key.
 */
export function authorKey(author: CommentAuthor): string {
  return `${author.kind}:${author.name}`;
}

/**
 * The text of a message as it is kept: line breaks as `\n`, hidden characters other than a tab or
 * a joiner taken out, the ends trimmed. It is not cut: a text over MAX_COMMENT_TEXT is refused by
 * name by the schema, never shortened.
 */
export function cleanCommentText(value: string): string {
  return messageText(value, Number.MAX_SAFE_INTEGER);
}

/**
 * True when a character continues a name, so `@Ann` does not mention `@Anna`.
 */
function continuesName(character: string | undefined): boolean {
  return character !== undefined && /[\p{L}\p{N}_]/u.test(character);
}

/**
 * The writers `text` mentions among the `known` ones: each `@name` that starts a word, with the
 * name of exactly one known writer (any case, nothing after it that continues the name). A name
 * two known writers share reads as nobody here, since `@Alex` cannot say which Alex; the picker
 * names that one. A name that only looks like a writer's (a Cyrillic letter in `Alice`) is
 * nobody's: the match is on the letters written, never on how they look.
 */
export function mentionsIn(
  value: string,
  known: readonly CommentAuthor[],
): CommentAuthor[] {
  const byName = new Map<string, CommentAuthor[]>();
  for (const author of known) {
    const key = author.name.normalize("NFC").toLowerCase();
    byName.set(key, [...(byName.get(key) ?? []), author]);
  }
  const lowered = value.normalize("NFC").toLowerCase();
  const found = new Map<string, CommentAuthor>();
  const longest = [...byName.keys()].sort((first, second) => second.length - first.length);
  for (let at = lowered.indexOf("@"); at !== -1; at = lowered.indexOf("@", at + 1)) {
    if (continuesName(lowered[at - 1]) || at > 0 && lowered[at - 1] === "@") continue;
    const name = longest.find((one) =>
      lowered.startsWith(one, at + 1) && !continuesName(lowered[at + 1 + one.length])
    );
    const only = name === undefined ? undefined : byName.get(name);
    const [author] = only ?? [];
    if (author !== undefined && only?.length === 1) found.set(authorKey(author), author);
  }
  return [...found.values()].slice(0, MAX_COMMENT_MENTIONS);
}

/**
 * Whether `value` names the writer as a mention does: an `@` that starts a word, then the name
 * in any case, then nothing that continues the name.
 */
export function namesAuthor(value: string, author: CommentAuthor): boolean {
  return mentionsIn(value, [author]).length === 1;
}

/**
 * A message's first line cut to `limit` units for a list: the text up to its first line break,
 * with an ellipsis when more follows.
 */
export function excerptOf(value: string, limit: number): string {
  const first = value.split("\n", 1)[0] ?? "";
  const cut = cutToUnits(first, limit);
  return cut.length < value.length ? `${cut.trimEnd()}...` : cut;
}

/**
 * Where a pin is drawn: its place on the board and whether its block or connector is gone.
 */
export interface PinPosition {
  readonly x: number;
  readonly y: number;
  readonly detached: boolean;
}

/**
 * A block's place as a pin reads it.
 */
export interface PinBlock {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * What a pin reads of the board: a block's rectangle, and a connector's point at a fraction along
 * it; undefined for one the board does not have.
 */
export interface PinLookup {
  block(id: string): PinBlock | undefined;
  connectorPoint(id: string, along: number): PinPlace | undefined;
}

/**
 * Where a thread's pin is drawn. A block pin sits at its fraction of the block, so it follows
 * every move and resize; a pin whose block or connector is gone sits at the place it was written
 * with when that went (`at`), or undefined for none. Undoing the removal makes the block exist
 * again, and the pin attaches to it again with no further edit.
 */
export function pinPosition(anchor: CommentAnchor, lookup: PinLookup): PinPosition | undefined {
  if (anchor.type === "board") return { x: anchor.x, y: anchor.y, detached: false };
  if (anchor.type === "block") {
    const block = lookup.block(anchor.block);
    if (block !== undefined) {
      return { x: block.x + block.w * anchor.x, y: block.y + block.h * anchor.y, detached: false };
    }
    return anchor.at === undefined ? undefined : { ...anchor.at, detached: true };
  }
  const point = lookup.connectorPoint(anchor.connector, anchor.along);
  if (point !== undefined) return { ...point, detached: false };
  return anchor.at === undefined ? undefined : { ...anchor.at, detached: true };
}

/**
 * The point a fraction `along` (0 to 1, clamped) along the straight line from `from` to `to`: where a
 * pin on a connector draws, and where the board writes it when the connector goes.
 */
export function alongLine(from: PinPlace, to: PinPlace, along: number): PinPlace {
  const at = Number.isFinite(along) ? Math.min(1, Math.max(0, along)) : 0;
  return { x: from.x + (to.x - from.x) * at, y: from.y + (to.y - from.y) * at };
}

/**
 * Whether two anchors pin to the same place: the same board point, the same block at the same
 * fractions, or the same connector at the same distance. The place a removed block left (`at`) is
 * not part of where a pin is pinned.
 */
export function samePin(first: CommentAnchor, second: CommentAnchor): boolean {
  if (first.type === "board") {
    return second.type === "board" && first.x === second.x && first.y === second.y;
  }
  if (first.type === "block") {
    return second.type === "block" && first.block === second.block && first.x === second.x &&
      first.y === second.y;
  }
  return second.type === "connector" && first.connector === second.connector &&
    first.along === second.along;
}
