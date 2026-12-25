/**
 * @module
 * The messages the collaboration server sends a client, each described once as a schema
 * (docs/architecture/collaboration-protocol.md). Their types are inferred from the schemas and
 * exported by collaboration.ts, so what a client reads and what its code assumes cannot drift
 * apart. A client reads every message through `readServerMessage` before acting on it, since
 * the server may run on another thread (a board worker) and later on another machine.
 *
 * The limits here are what the server can send, not what a client may ask for: a block read
 * back from a board holds what the board's file holds, which a hostile or older file can make
 * longer than an edit may write, so text is bounded only by what one message can carry.
 */
import { DOCUMENT_GROUP } from "./documentGroup.ts";
import {
  boolean,
  bytes,
  check,
  type InferReadonly,
  list,
  literal,
  nullable,
  number,
  object,
  oneOf,
  optional,
  ownField,
  text,
  union,
  type ValidationResult,
  variant,
} from "@notorious/validation";
import {
  BLOCK_KINDS,
  BOARD_ID_PATTERN,
  LOCK_KINDS,
  MAX_LOCK_BLOCKS,
  MAX_NAME,
  MAX_NOTE,
  MAX_READ_BLOCKS,
  MAX_REFUSAL_MESSAGE,
  MAX_UPDATE_BYTES,
  REFUSAL_CODES,
  WRITER_KINDS,
} from "./collaboration.ts";
import {
  BRING,
  CHAT_TEXT,
  CURSOR,
  FOLLOWS,
  SUMMON_COUNT,
  TIMER,
  WRITER_VIEW,
} from "./collaborationMessages.ts";
import { HISTORY_DEPTH, STEP_KEPT, STEP_LABEL, STEP_TOUCHED } from "./coreBoard.ts";
import { FLOATING } from "./floatingEmoji.ts";
import { BLOCK_STYLE } from "./style.ts";
import { STACK_KEY_VIEW } from "./stackKey.ts";
import { LOCK_OWNER } from "./blockLock.ts";
import { BLOCK_AUTHOR } from "./blockAuthor.ts";
import { BLOCK_STAMP } from "./blockStamp.ts";
import { BLOCK_VOTES } from "./blockVotes.ts";
import { VOTES_MESSAGE } from "./voteState.ts";
import { CONNECTOR_ANCHOR, FREE_END } from "./connectorAnchor.ts";
import { CONNECTOR_STYLE } from "./connectorStyle.ts";
import { CONNECTOR_LABELS } from "./connectorLabel.ts";
import { CONNECTOR_WAYPOINTS } from "./connectorWaypoints.ts";
import { FRAME_PRESET } from "./framePreset.ts";
import { HREF } from "./blockHref.ts";
import { ROTATION_VIEW } from "./rotation.ts";
import { FLIP_FLAG } from "./flip.ts";
import { STROKE_POINTS } from "./strokePoints.ts";
import { IMAGE_ASSET } from "./imageAsset.ts";
import { CONTENT_POINTER } from "./contentPointer.ts";
import { TABLE_DATA } from "./tableData.ts";
import { TEXT_LINES, TEXT_MARKS } from "./richText.ts";
import { BLOCK_REACTIONS } from "./blockReaction.ts";
import { BLOCK_TAGS, BOARD_TAGS } from "./blockTag.ts";
import { BOARD_LAYERS, LAYER_ID } from "./boardLayer.ts";
import { BOARD_COMMENTS, COMMENT_AUTHOR, COMMENT_ID, COMMENT_TEXT } from "./boardComment.ts";
import { RELATIONSHIP_SECTION } from "./relationships.ts";
import { REPLACED, SKIPPED_ITEMS } from "./planReport.ts";

/**
 * The most connected writers a board's presence lists.
 */
export const MAX_PRESENCE = 10_000;

/**
 * The most commands one batch of changes lists.
 */
export const MAX_COMMITS = 100_000;

/**
 * The longest text any one field of a server message carries: a block's text as the board
 * holds it.
 */
const MAX_FIELD_TEXT = MAX_UPDATE_BYTES;

/**
 * A request id the client chose, echoed back.
 */
const REQUEST_ID = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * A change counter: how many changes a board has had.
 */
const SEQ = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * A board id, as the server names a board it serves.
 */
const BOARD = text({ max: 64 });

/**
 * A block or connector id, as the board holds it.
 */
const ITEM_ID = text({ max: MAX_FIELD_TEXT });

/**
 * A finite number, as the board holds a position.
 */
const FINITE = number({ min: -Number.MAX_VALUE, max: Number.MAX_VALUE });

/**
 * A session id, such as `s12`. The server makes these, so only their length is checked: a
 * pattern here would cost a lock list of hundreds of entries about 40% more to read, on every
 * change.
 */
const SESSION = text({ max: 16 });

/**
 * The fields of a writer as other clients see it: who they are, and their session.
 */
const PEER_FIELDS = {
  kind: oneOf(WRITER_KINDS),
  name: text({ max: MAX_NAME }),
  session: SESSION,
} as const;

/**
 * A writer as other clients see it.
 */
const PEER = object(PEER_FIELDS);

/**
 * A writer as other clients see it.
 */
export type Peer = InferReadonly<typeof PEER>;

/**
 * A lock as every client sees it. `expires` is when it ends unless renewed, in ms since the
 * epoch on the server's clock, or null for none.
 */
const LOCK_DETAILS = object({
  block: ITEM_ID,
  kind: oneOf(LOCK_KINDS),
  holder: PEER,
  expires: nullable(FINITE),
});

/**
 * A lock as every client sees it.
 */
export type LockDetails = InferReadonly<typeof LOCK_DETAILS>;

/**
 * Every lock on a board.
 */
const LOCKS = list(LOCK_DETAILS, { max: MAX_READ_BLOCKS });

/**
 * What one connected writer is pointing at, has selected and has on its screen (#152), and how
 * many times it has asked everyone to come to it (#151). Live only, never saved.
 */
const PRESENCE_ENTRY = object({
  ...PEER_FIELDS,
  cursor: nullable(CURSOR),
  selection: list(ITEM_ID, { max: MAX_LOCK_BLOCKS }),
  view: optional(WRITER_VIEW),
  summon: optional(SUMMON_COUNT),
  bring: optional(BRING),
  follows: optional(FOLLOWS),
  chat: optional(CHAT_TEXT),
  floating: optional(FLOATING),
  timer: optional(TIMER),
});

/**
 * What one connected writer is pointing at and has selected.
 */
export type PresenceEntry = InferReadonly<typeof PRESENCE_ENTRY>;

/**
 * Who is on a board.
 */
const PRESENCE = list(PRESENCE_ENTRY, { max: MAX_PRESENCE });

/**
 * A block's fields as a read returns them, for the schemas that extend a block (the answers an
 * agent reads, agentAnswers.ts).
 */
export const BLOCK_VIEW_FIELDS = {
  id: ITEM_ID,
  kind: oneOf(BLOCK_KINDS),
  x: FINITE,
  y: FINITE,
  w: FINITE,
  h: FINITE,
  title: text({ max: MAX_FIELD_TEXT }),
  text: text({ max: MAX_FIELD_TEXT }),
  parent: nullable(ITEM_ID),
  collapsed: boolean(),
  style: BLOCK_STYLE,
  z: STACK_KEY_VIEW,
  /**
   * The board a board link points at (ADR-0072); left out for every other kind, and for a link
   * whose stored target is not a board id.
   */
  target: optional(text({ max: 26, pattern: BOARD_ID_PATTERN })),
  /**
   * Whether the block is locked in place, and who locked it while it is (ADR-0071).
   */
  locked: boolean(),
  lockedBy: nullable(LOCK_OWNER),
  /**
   * A frame's preset, hidden content and clipping (ADR-0090); left out for every other kind.
   */
  preset: optional(FRAME_PRESET),
  contentHidden: optional(boolean()),
  clip: optional(boolean()),
  /**
   * How far a block of a kind that turns is turned (ADR-0104); left out when it is not.
   */
  rotation: optional(ROTATION_VIEW),
  /**
   * Whether a block of a kind that flips is mirrored left to right and top to bottom (ADR-0218);
   * each left out when it is not.
   */
  flipX: optional(FLIP_FLAG),
  flipY: optional(FLIP_FLAG),
  href: optional(HREF),
  /**
   * A stroke's points (ADR-0106); left out for every other kind.
   */
  points: optional(STROKE_POINTS),
  /**
   * An image's picture (ADR-0117); left out for every other kind.
   */
  image: optional(IMAGE_ASSET),
  /**
   * A heavy block's pointer at its content document (ADR-0404 §2); left out for none.
   */
  content: optional(CONTENT_POINTER),
  /**
   * The marks over its text and the list format of its lines (ADR-0121); left out when it has
   * none, and for every kind that takes none.
   */
  marks: optional(TEXT_MARKS),
  lines: optional(TEXT_LINES),
  /**
   * The ids of the board's tags the block carries (ADR-0123), in the board's order; left out when
   * it carries none.
   */
  tags: optional(BLOCK_TAGS),
  /**
   * The id of the layer it is on (ADR-0134); left out when it names none. An id the board's layers
   * do not hold is on the Default layer.
   */
  layer: optional(LAYER_ID),
  /**
   * Whether the blocks only a flow from it reaches are folded away (#550, ADR-0139); left out when
   * they are shown.
   */
  folded: optional(literal(true)),
  /**
   * A frame's place in the board's order of frames (#139), when it has one.
   */
  frameOrder: optional(STACK_KEY_VIEW),
  /**
   * Who last changed a sticky's text (#206, ADR-0185), stamped by the server; left out for every
   * other kind and for a sticky written before authors.
   */
  author: optional(BLOCK_AUTHOR),
  /**
   * Who made the block and when (#227, ADR-0226), stamped by the server; left out for a block
   * written before stamps.
   */
  created: optional(BLOCK_STAMP),
  /**
   * Who last changed the block and when (#227, ADR-0226), stamped by the server; left out for a
   * block written before stamps.
   */
  edited: optional(BLOCK_STAMP),
  /**
   * The dots the block received in the last dot vote (#1010, ADR-0243), written by the server when
   * a vote starts or ends; left out for a block with none.
   */
  votes: optional(BLOCK_VOTES),
  /**
   * The emoji people reacted with and who chose each (#232, ADR-0184), in string order; left
   * out when nobody reacted.
   */
  reactions: optional(BLOCK_REACTIONS),
  /**
   * A table's columns, rows and view (#1250, ADR-0331); left out for every other kind.
   */
  table: optional(TABLE_DATA),
  /**
   * A block of a kind this build does not know, a later version's (#1570), drawn as a read-only
   * placeholder at its place and size; left out for every other block.
   */
  foreign: optional(literal(true)),
};

/**
 * A block as a read returns it.
 */
const BLOCK_VIEW = object(BLOCK_VIEW_FIELDS);

/**
 * A block as a read returns it.
 */
export type BlockView = InferReadonly<typeof BLOCK_VIEW>;

/**
 * A connector as a read returns it.
 */
export const CONNECTOR_VIEW = object({
  id: ITEM_ID,
  /**
   * Each end's block, or a point on the board for a free end (ADR-0089).
   */
  from: union([ITEM_ID, FREE_END]),
  to: union([ITEM_ID, FREE_END]),
  /**
   * The text of its first label along the line, or empty with none.
   */
  label: text({ max: MAX_FIELD_TEXT }),
  /**
   * Its labels along the line (ADR-0176), left out when it has none.
   */
  labels: optional(CONNECTOR_LABELS),
  /**
   * The points its line bends through (ADR-0198), left out when it has none.
   */
  waypoints: optional(CONNECTOR_WAYPOINTS),
  z: STACK_KEY_VIEW,
  /**
   * Where each end attaches to its block (ADR-0083): `auto` for one that holds no anchor.
   */
  fromAnchor: CONNECTOR_ANCHOR,
  toAnchor: CONNECTOR_ANCHOR,
  /**
   * How it is drawn (ADR-0100): the style fields it sets, left out when it sets none.
   */
  style: optional(CONNECTOR_STYLE),
  /**
   * Whether it is locked in place and who locked it (#1099, ADR-0300), left out when it is not.
   */
  locked: optional(literal(true)),
  lockedBy: optional(LOCK_OWNER),
});

/**
 * A connector as a read returns it.
 */
export type ConnectorView = InferReadonly<typeof CONNECTOR_VIEW>;

/**
 * One command that went into a batch of changes: the writer's session, the command's request
 * id on that connection, the change it made, the blocks it touched (edited, added, removed, or
 * moved into or out of a frame), the writer's note of intent or null, and `comments`, true when the
 * change added, edited, resolved or removed a comment, which touches no block (ADR-0192 addendum);
 * left out when it did not.
 */
const COMMIT = object({
  session: SESSION,
  id: REQUEST_ID,
  seq: SEQ,
  blocks: list(ITEM_ID, { max: MAX_READ_BLOCKS }),
  note: nullable(text({ max: MAX_NOTE })),
  comments: optional(boolean()),
});

/**
 * One command that went into a batch of changes.
 */
export type Commit = InferReadonly<typeof COMMIT>;

/**
 * The answer to hello: the session this connection is, and the writer as others see it.
 */
const WELCOME_MESSAGE = object({ type: literal("welcome"), id: REQUEST_ID, peer: PEER });

/**
 * The answer to hello.
 */
export type WelcomeMessage = InferReadonly<typeof WELCOME_MESSAGE>;

/**
 * The answer to subscribe: the board as a Loro snapshot, which an empty document can read even when
 * the board's history was thinned (ADR-0064), the change counter it includes, its locks and who is
 * there.
 */
const SUBSCRIBED_MESSAGE = object({
  type: literal("subscribed"),
  id: REQUEST_ID,
  board: BOARD,
  seq: SEQ,
  state: bytes({ max: MAX_UPDATE_BYTES }),
  locks: LOCKS,
  presence: PRESENCE,
});

/**
 * The answer to subscribe.
 */
export type SubscribedMessage = InferReadonly<typeof SUBSCRIBED_MESSAGE>;

/**
 * How many of a writer's own changes to a board can be undone and redone.
 */
export type HistoryDepth = InferReadonly<typeof HISTORY_DEPTH>;

/**
 * The ids of some blocks a run transaction's difference names, at most MAX_READ_BLOCKS.
 */
const DIFFERENCE_IDS = list(ITEM_ID, { max: MAX_READ_BLOCKS });

/**
 * What a run transaction would change if it were committed now (ADR-0413, protocol 57): the
 * blocks it adds, changes and removes, by id, each list at most MAX_READ_BLOCKS long, and how
 * many edits it holds.
 */
const DIFFERENCE = object({
  added: DIFFERENCE_IDS,
  changed: DIFFERENCE_IDS,
  removed: DIFFERENCE_IDS,
  edits: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
});

/**
 * What a run transaction would change if it were committed now.
 */
export type Difference = InferReadonly<typeof DIFFERENCE>;

/**
 * A request done. `seq` is the change a command made, or null when it changed nothing. A write
 * that made a change (`command`, `run`, `history`) also says the writer's undo and redo depth
 * after it; an older server sends none. A write that added blocks names in `created` the ones it
 * added that no other block it added holds, in the order added: the copies a duplicate or a paste
 * made, which the writer selects (ADR-0066). An undo or redo names in `touched` the blocks it
 * changed that are still on the board, which the writer selects, in `kept` who made the later
 * changes it left as they were (#196, ADR-0081), and in `label` what it undid or redid (#1738). A replace says in `replaced` how much it changed
 * and in `skipped` which items it left alone, locked, held or too long for the words (#1252). A
 * run transaction's `preview` answers in `difference` what committing it would change (ADR-0413).
 */
const DONE_MESSAGE = object({
  type: literal("done"),
  id: REQUEST_ID,
  seq: nullable(SEQ),
  history: optional(HISTORY_DEPTH),
  created: optional(list(ITEM_ID, { max: MAX_READ_BLOCKS })),
  touched: optional(STEP_TOUCHED),
  kept: optional(STEP_KEPT),
  label: optional(STEP_LABEL),
  replaced: optional(REPLACED),
  skipped: optional(SKIPPED_ITEMS),
  difference: optional(DIFFERENCE),
  /**
   * For an agent's write, the bytes its change added to the board's history, which its write
   * budget counts (#1755).
   */
  bytes: optional(number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true })),
  /**
   * For an undo or redo of a change that was one half of a command writing several documents,
   * that command's group (protocol 61, ADR-0404 §5): the core steps the other halves with it.
   */
  group: optional(DOCUMENT_GROUP),
});

/**
 * A request done.
 */
export type DoneMessage = InferReadonly<typeof DONE_MESSAGE>;

/**
 * A request refused, with the reason. For `locked`, `locks` holds every lock in the way; for
 * `rate_limited`, `retryAfter` is how long to wait, in ms; for `stale`, `seq` is the board's latest
 * change. A refused write also says the writer's undo and redo depth, which a failed undo changes.
 * The id is null when the request had none that could be read.
 */
const REFUSED_MESSAGE = object({
  type: literal("refused"),
  id: nullable(REQUEST_ID),
  code: oneOf(REFUSAL_CODES),
  message: text({ max: MAX_REFUSAL_MESSAGE }),
  locks: LOCKS,
  retryAfter: nullable(number({ min: 0, max: Number.MAX_SAFE_INTEGER })),
  history: optional(HISTORY_DEPTH),
  seq: optional(SEQ),
});

/**
 * A request refused.
 */
export type RefusedMessage = InferReadonly<typeof REFUSED_MESSAGE>;

/**
 * The blocks a read asked for. A read of the whole board also carries every connector; a read
 * of named blocks carries none, so it stays cheap on a large board, unless it asked for their
 * `contents`: then it carries what their frames hold and the connectors among them all. Either
 * way at most MAX_READ_BLOCKS of each, the first in the board's order (#479).
 */
const BLOCKS_MESSAGE = object({
  type: literal("blocks"),
  id: REQUEST_ID,
  board: BOARD,
  seq: SEQ,
  blocks: list(BLOCK_VIEW, { max: MAX_READ_BLOCKS }),
  connectors: list(CONNECTOR_VIEW, { max: MAX_READ_BLOCKS }),
  /**
   * The board's tags (ADR-0123), so the ids the blocks carry read as names; left out when it has
   * none.
   */
  tags: optional(BOARD_TAGS),
  /**
   * The board's layers from the bottom up (ADR-0134), so the ids the blocks name read as layers;
   * left out when it has only the Default layer as it was made.
   */
  layers: optional(BOARD_LAYERS),
  /**
   * The board's comment threads (ADR-0192); left out when it has none.
   */
  comments: optional(BOARD_COMMENTS),
  /**
   * The relationships the read asked for (ADR-0320, protocol 52); left out when it asked for
   * none.
   */
  relationships: optional(RELATIONSHIP_SECTION),
});

/**
 * The blocks a read asked for.
 */
export type BlocksMessage = InferReadonly<typeof BLOCKS_MESSAGE>;

/**
 * The board's changes since the last batch, sent about once per frame: the last change the
 * batch includes, the changes as Loro update bytes, and the commands that made them.
 */
const CHANGES_MESSAGE = object({
  type: literal("changes"),
  board: BOARD,
  seq: SEQ,
  update: bytes({ max: MAX_UPDATE_BYTES }),
  commits: list(COMMIT, { max: MAX_COMMITS }),
});

/**
 * The board's changes since the last batch.
 */
export type ChangesMessage = InferReadonly<typeof CHANGES_MESSAGE>;

/**
 * How a board's locks changed since the last batch (#458): every lock taken or replaced, and
 * every block whose lock ended. A client keeps the whole table from `subscribed` and applies
 * each of these to it with `applyLockChanges`, so a change costs what changed, not every lock
 * on the board for every client.
 */
const LOCKS_MESSAGE = object({
  type: literal("locks"),
  board: BOARD,
  set: LOCKS,
  released: list(ITEM_ID, { max: MAX_READ_BLOCKS }),
});

/**
 * How a board's locks changed since the last batch.
 */
export type LocksMessage = InferReadonly<typeof LOCKS_MESSAGE>;

/**
 * A selection command run (ADR-0101): the writer's selection now, which went out as its
 * presence, the ids the command named that the board does not have or a frame hides, and what to
 * say about it, or null.
 */
const SELECTED_MESSAGE = object({
  type: literal("selected"),
  id: REQUEST_ID,
  board: BOARD,
  selection: list(ITEM_ID, { max: MAX_LOCK_BLOCKS }),
  dropped: list(ITEM_ID, { max: MAX_LOCK_BLOCKS }),
  note: nullable(text({ max: MAX_REFUSAL_MESSAGE })),
});

/**
 * A selection command run.
 */
export type SelectedMessage = InferReadonly<typeof SELECTED_MESSAGE>;

/**
 * Who is on a board and where they are, sent when it changes, at most once per frame.
 */
const PRESENCE_UPDATE = object({ type: literal("presence"), board: BOARD, presence: PRESENCE });

/**
 * Who is on a board and where they are.
 */
export type PresenceUpdate = InferReadonly<typeof PRESENCE_UPDATE>;

/**
 * A comment message that mentions the agent it is sent to (#208, ADR-0192 addendum): the board,
 * the thread and the message, who wrote it, its text and the time the server stamped. It goes to
 * the agent connections whose writer name is the one mentioned, never to the writer of the
 * message, and only for a thread started or a reply posted; an edit that adds a mention sends
 * nothing.
 */
const MENTIONED_MESSAGE = object({
  type: literal("mentioned"),
  board: BOARD,
  thread: COMMENT_ID,
  message: COMMENT_ID,
  author: COMMENT_AUTHOR,
  text: COMMENT_TEXT,
  at: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
});

/**
 * A comment message that mentions the agent it is sent to.
 */
export type MentionedMessage = InferReadonly<typeof MENTIONED_MESSAGE>;

/**
 * Every message the server may send, told apart by its `type`.
 */
const SERVER_MESSAGE = variant("type", [
  WELCOME_MESSAGE,
  SUBSCRIBED_MESSAGE,
  DONE_MESSAGE,
  REFUSED_MESSAGE,
  BLOCKS_MESSAGE,
  CHANGES_MESSAGE,
  LOCKS_MESSAGE,
  PRESENCE_UPDATE,
  SELECTED_MESSAGE,
  MENTIONED_MESSAGE,
  VOTES_MESSAGE,
]);

/**
 * The type of every message the server may send.
 */
const SERVER_MESSAGE_TYPES: ReadonlySet<string> = new Set([
  "welcome",
  "subscribed",
  "done",
  "refused",
  "blocks",
  "changes",
  "locks",
  "presence",
  "selected",
  "mentioned",
  "votes",
]);

/**
 * Every message the server may send.
 */
export type ServerMessage = InferReadonly<typeof SERVER_MESSAGE>;

/**
 * What each message object read so far read as. One object reaches every connection a board
 * worker's link carries it to (`TransportLink`, ADR-0032), so fifty agents and the person's view
 * of one board read one batch once; the entry goes when the message does.
 */
const READ_MESSAGES = new WeakMap<object, ValidationResult<ServerMessage>>();

/**
 * Reads a message from the collaboration server: the message, or the problem that names the
 * field at fault (`changes.seq: must be a whole number`). The same object read again answers
 * what it read as the first time, the same value, never read twice.
 */
export function readServerMessage(value: unknown): ValidationResult<ServerMessage> {
  if (typeof value !== "object" || value === null) return readMessage(value);
  const known = READ_MESSAGES.get(value);
  if (known !== undefined) return known;
  const read = readMessage(value);
  READ_MESSAGES.set(value, read);
  return read;
}

/**
 * Reads one message against the schema of every message the server sends.
 */
function readMessage(value: unknown): ValidationResult<ServerMessage> {
  const type = ownField(value, "type");
  // A refusal names the message by its type when the type is one the server sends.
  const name = typeof type === "string" && SERVER_MESSAGE_TYPES.has(type) ? type : "server";
  return check(SERVER_MESSAGE, value, name);
}

/**
 * A board's locks after `changes`: each lock in `set` takes its block's place, each block in
 * `released` loses its lock, and the result is sorted by block as the server lists it. A
 * release for a block with no lock, or a set that repeats a block, changes nothing more.
 */
export function applyLockChanges(
  locks: readonly LockDetails[],
  changes: { readonly set: readonly LockDetails[]; readonly released: readonly string[] },
): LockDetails[] {
  // A Map keyed by block id, so a block named like an inherited property is only a key.
  const table = new Map<string, LockDetails>();
  for (const lock of locks) table.set(lock.block, lock);
  for (const block of changes.released) table.delete(block);
  for (const lock of changes.set) table.set(lock.block, lock);
  return [...table.values()].sort((left, right) =>
    left.block < right.block ? -1 : left.block > right.block ? 1 : 0
  );
}
