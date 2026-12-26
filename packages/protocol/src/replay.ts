/**
 * @module
 * The messages between the core and the history worker (docs/architecture/core.md, History
 * and replay). The core hands the worker a copy of a board's history as Loro bytes; the worker
 * answers timeline queries, compares two points and serves replay frames from it, and never
 * touches the live board, so live editing never waits on it.
 *
 * A point in a board's history is an index into its changes in the order they were made:
 * `-1` is before the first change (an empty board) and `changes - 1` is the last. A playhead
 * names a point by index or by time; one before the board existed reads as `-1`, one after
 * the last change as the last change.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Core
 *   participant History as History worker
 *   Core->>History: replay.open (session, board, history bytes)
 *   History-->>Core: replay.opened (how many changes)
 *   Core->>History: replay.seek (playhead)
 *   History-->>Core: replay.frame (the blocks that differ from the last frame)
 *   Core->>History: replay.compare (two playheads)
 *   History-->>Core: replay.compared (added, removed, moved, changed)
 *   Core->>History: replay.close
 *   Core->>History: replay.changed (history bytes, a point), with no session
 *   History-->>Core: replay.changed (what others changed since)
 * ```
 */
import {
  boolean,
  bytes,
  type Infer,
  list,
  literal,
  nullable,
  number,
  object,
  oneOf,
  optional,
  refine,
  type Schema,
  text,
  union,
  unknownValue,
} from "@notorious/validation";
import {
  BLOCK_KINDS,
  type BlockView,
  BOARD_ID_PATTERN,
  COMMAND_NAME_PATTERN,
  type ConnectorView,
  ITEM_ID_PATTERN,
  MAX_COMMAND_NAME,
  MAX_NAME,
  MAX_NOTE,
  MAX_READ_BLOCKS,
  THREAD_ID_PATTERN,
  WRITER_KINDS,
} from "./collaboration.ts";
import { DOCUMENT_GROUP } from "./documentGroup.ts";
import { MESSAGE_ID } from "./messages.ts";
import * as described from "./schema.ts";
import { BLOCK_STYLE } from "./style.ts";
import { STACK_KEY_VIEW } from "./stackKey.ts";
import { LOCK_OWNER } from "./blockLock.ts";
import { BLOCK_AUTHOR } from "./blockAuthor.ts";
import { BLOCK_STAMP } from "./blockStamp.ts";
import { BLOCK_VOTES } from "./blockVotes.ts";
import {
  BOARD_POINT,
  CHANGED_PAGE,
  CHANGED_WRITER,
  MAX_CHANGED_PAGE,
  MAX_CHANGED_ROWS,
} from "./boardPoint.ts";
import { CONNECTOR_ANCHOR, FREE_END } from "./connectorAnchor.ts";
import { CONNECTOR_STYLE } from "./connectorStyle.ts";
import { CONNECTOR_LABELS } from "./connectorLabel.ts";
import { CONNECTOR_WAYPOINTS } from "./connectorWaypoints.ts";
import { FRAME_PRESET } from "./framePreset.ts";
import { HREF } from "./blockHref.ts";
import { ROTATION_VIEW } from "./rotation.ts";
import { FLIP_FLAG } from "./flip.ts";
import { STROKE_POINTS } from "./strokePoints.ts";
import { IMAGE_ASSET, IMAGE_ASSET_FIELDS } from "./imageAsset.ts";
import { BLOCK_REACTIONS, REACTOR } from "./blockReaction.ts";
import { BLOCK_TAGS, MAX_BOARD_TAGS } from "./blockTag.ts";
import { TEXT_LINES, TEXT_MARKS } from "./richText.ts";
import { LAYER_ID, MAX_LAYER_NAME } from "./boardLayer.ts";

/**
 * Replay session ids: letters, digits, `_` and `-`, 1 to 64 characters, chosen by the core.
 */
export const REPLAY_SESSION_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * The most replay sessions one history worker holds at once. Each holds an index of its
 * board's whole history, so the core opens another worker past this rather than one more.
 */
export const MAX_REPLAY_SESSIONS = 8;

/**
 * Why a replay closed, as its topic's `replay.closed` says: it was asked to, it went unused for
 * ten minutes, its vault closed, or the history worker stopped.
 */
export const REPLAY_CLOSE_REASONS = ["asked", "idle", "vault_closed", "worker_stopped"] as const;

/**
 * Why a replay closed.
 */
export type ReplayCloseReason = (typeof REPLAY_CLOSE_REASONS)[number];

/**
 * The most timeline entries one `replay.timeline` answers.
 */
export const MAX_TIMELINE_PAGE = 1_000;

/**
 * The largest history a session opens: 256 MiB of Loro bytes, as for a board.
 */
export const MAX_REPLAY_BYTES = 256 * 1024 * 1024;

/**
 * The most commands a plan to take a thread's work back holds: one per block and connector a
 * whole board can hold, with room for long texts cut into pieces.
 */
export const MAX_DISCARD_CALLS = 2 * MAX_READ_BLOCKS;

/**
 * The longest block title or connector label a frame carries, as the board allows.
 */
const MAX_FRAME_TITLE = 500;

/**
 * The longest block text a frame carries, as the board allows.
 */
const MAX_FRAME_TEXT = 1_000_000;

/**
 * The largest coordinate or size a frame carries, as the board allows.
 */
const MAX_FRAME_NUMBER = 1e9;

/**
 * A whole number from 0 to 2^53 - 1: a count, an index or a time in ms since the epoch.
 */
const COUNT = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * A point in a board's history: -1 before the first change, then an index into its changes.
 */
const POINT = number({ min: -1, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * A replay session id.
 */
const SESSION = text({ max: 64, pattern: REPLAY_SESSION_PATTERN });

/**
 * A board id.
 */
const BOARD = text({ max: 26, pattern: BOARD_ID_PATTERN });

/**
 * A block or connector id.
 */
const ITEM_ID = text({ max: 64, pattern: ITEM_ID_PATTERN });

/**
 * A list of block or connector ids, as long as a read of a whole board.
 */
const ITEM_IDS = list(ITEM_ID, { max: MAX_READ_BLOCKS });

/**
 * A kind of writer: a person or an agent.
 */
const WRITER_KIND = oneOf(WRITER_KINDS);

/**
 * Where the playhead is: after the change at `index`, or at the latest change made at or
 * before `time` (ms since the epoch). Any whole index or finite time is read here; the session
 * moves one outside its history to the nearest edge and says so.
 */
const PLAYHEAD = union([
  object({
    index: number({ min: -Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER, whole: true }),
  }),
  object({ time: number({ min: -Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER }) }),
]);

/**
 * Where the playhead is: by index or by time.
 */
export type Playhead = Infer<typeof PLAYHEAD>;

/**
 * Where the playhead is, as the Core API's `replay.seek` and `replay.compare` take it.
 */
export const REPLAY_PLAYHEAD = PLAYHEAD;

/**
 * Narrows a timeline to one writer: by kind, by name, or both.
 */
const AUTHOR_FILTER = refine(
  object({ kind: nullable(WRITER_KIND), name: nullable(text({ max: MAX_NAME })) }),
  (filter) => filter.kind !== null || filter.name !== null,
  "names a kind, a name or both",
);

/**
 * Narrows a timeline to one writer: by kind, by name, or both.
 */
export type AuthorFilter = Infer<typeof AUTHOR_FILTER>;

/**
 * Whose changes a timeline lists, as the Core API's `replay.timeline` takes it.
 */
export const REPLAY_AUTHOR_FILTER = AUTHOR_FILTER;

/**
 * A thread's id, as a change names the thread it was made in.
 */
const THREAD = text({ max: 64, pattern: THREAD_ID_PATTERN });

/**
 * Narrows a timeline to the changes made in one thread, as the Core API's `replay.timeline`
 * takes it.
 */
export const REPLAY_THREAD_FILTER = THREAD;

/**
 * How many blocks or connectors a restore adds, changes and removes.
 */
export const RESTORE_COUNTS = object({ added: COUNT, changed: COUNT, removed: COUNT });

/**
 * How many blocks or connectors a restore adds, changes and removes.
 */
export type RestoreCountsView = Infer<typeof RESTORE_COUNTS>;

/**
 * How many blocks and connectors one change added, changed and removed. An item the change both
 * added and removed is in none of them, and one it moved is a changed one.
 */
export const CHANGE_COUNTS = object({ blocks: RESTORE_COUNTS, connectors: RESTORE_COUNTS });

/**
 * How many blocks and connectors one change added, changed and removed.
 */
export type ChangeCounts = Infer<typeof CHANGE_COUNTS>;

/**
 * One change in a board's history, as the timeline lists it. `time` is when it was made, in ms
 * since the epoch on the writer's clock, 0 when not recorded. `author` is who made it, or null
 * for a change with no author recorded (the board's creation, or a change from an older
 * build). `thread` is the thread it was made in, or null for a change outside any thread (a
 * person's edits, the board's creation, a change from an older build). `blocks` counts the
 * blocks it touched, and `counts` says how many blocks and connectors it added, changed and
 * removed.
 */
const TIMELINE_ENTRY = object({
  index: COUNT,
  time: COUNT,
  author: nullable(object({ kind: WRITER_KIND, name: text({ max: MAX_NAME }) })),
  note: nullable(text({ max: MAX_NOTE })),
  thread: nullable(THREAD),
  blocks: COUNT,
  counts: CHANGE_COUNTS,
  /**
   * The tag of the replica whose peer made the change (ADR-0404 §4), as the history worker reads
   * it from the change's peer id; null for a peer that carries none.
   */
  writer: optional(nullable(text({ min: 10, max: 10, pattern: /^[0-9a-f]{10}$/ }))),
  /**
   * The name the vault's ledger gives the device that signed the change, or null for a device
   * that was given none. The core fills it in: authorship is the device's word, shown as "from
   * <device>" (ADR-0404 §4, review S3).
   */
  device: optional(nullable(text({ max: 100 }))),
  /**
   * Whether the device that signed the change is the one this core runs on. Missing when the
   * ledger vouches for no device, and then `device` names none either.
   */
  thisDevice: optional(boolean()),
});

/**
 * One change in a board's history, as the timeline lists it.
 */
export type TimelineEntry = Infer<typeof TIMELINE_ENTRY>;

/**
 * A block as a frame draws it. Every field is checked, so a hostile worker cannot reach the
 * canvas.
 */
const FRAME_BLOCK: Schema<BlockView> = object({
  id: ITEM_ID,
  kind: oneOf(BLOCK_KINDS),
  x: number({ min: -MAX_FRAME_NUMBER, max: MAX_FRAME_NUMBER }),
  y: number({ min: -MAX_FRAME_NUMBER, max: MAX_FRAME_NUMBER }),
  w: number({ min: -MAX_FRAME_NUMBER, max: MAX_FRAME_NUMBER }),
  h: number({ min: -MAX_FRAME_NUMBER, max: MAX_FRAME_NUMBER }),
  title: text({ max: MAX_FRAME_TITLE }),
  text: text({ max: MAX_FRAME_TEXT }),
  parent: nullable(ITEM_ID),
  collapsed: boolean(),
  style: BLOCK_STYLE,
  z: STACK_KEY_VIEW,
  locked: boolean(),
  lockedBy: nullable(LOCK_OWNER),
  target: optional(BOARD),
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
   * The marks over its text and the list format of its lines (ADR-0121), as they were at that
   * point; left out when it had none, and for every kind that takes none.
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
});

/**
 * A connector as a frame draws it.
 */
const FRAME_CONNECTOR: Schema<ConnectorView> = object({
  id: ITEM_ID,
  from: union([ITEM_ID, FREE_END]),
  to: union([ITEM_ID, FREE_END]),
  label: text({ max: MAX_FRAME_TITLE }),
  labels: optional(CONNECTOR_LABELS),
  waypoints: optional(CONNECTOR_WAYPOINTS),
  z: STACK_KEY_VIEW,
  fromAnchor: CONNECTOR_ANCHOR,
  toAnchor: CONNECTOR_ANCHOR,
  style: optional(CONNECTOR_STYLE),
  /**
   * Whether it is locked in place and who locked it (#1099, ADR-0300), left out when it is not.
   */
  locked: optional(literal(true)),
  lockedBy: optional(LOCK_OWNER),
});

/**
 * The most archive pieces a replay opens with. A thinned board gains a piece at most once a
 * day (ADR-0064), so this is decades of them.
 */
export const MAX_REPLAY_ARCHIVE_PIECES = 10_000;

/**
 * An archive piece's file name: the SHA-256 of its bytes in hex, then `.hist`.
 */
export const ARCHIVE_PIECE_NAME_PATTERN = /^[0-9a-f]{64}\.hist$/;

/**
 * A thinned board's archive (ADR-0064): the pieces that lead from the empty board to where its
 * kept history starts, in order, each as its file name and bytes, at most MAX_REPLAY_BYTES in
 * all.
 */
export const REPLAY_ARCHIVE = refine(
  list(
    object({
      name: text({ max: 69, pattern: ARCHIVE_PIECE_NAME_PATTERN }),
      bytes: bytes({ min: 1, max: MAX_REPLAY_BYTES }),
    }),
    { max: MAX_REPLAY_ARCHIVE_PIECES },
  ),
  (pieces) =>
    pieces.reduce((total, piece) => total + piece.bytes.byteLength, 0) <= MAX_REPLAY_BYTES,
  `holds more than ${MAX_REPLAY_BYTES} bytes`,
);

/**
 * A thinned board's archive, as a replay opens with it.
 */
export type ReplayArchive = Infer<typeof REPLAY_ARCHIVE>;

/**
 * Open a session on a copy of a board's history. `state` is the board with its whole history,
 * or with the history after its cut for a thinned board, as Loro snapshot or update bytes.
 * `archive` is a thinned board's history before the cut; without it the replay of a thinned
 * board starts at the cut.
 */
export const REPLAY_OPEN_REQUEST = object({
  type: literal("replay.open"),
  id: MESSAGE_ID,
  session: SESSION,
  board: BOARD,
  state: bytes({ min: 1, max: MAX_REPLAY_BYTES }),
  archive: optional(REPLAY_ARCHIVE),
});

/**
 * Open a session on a copy of a board's history.
 */
export type ReplayOpenRequest = Infer<typeof REPLAY_OPEN_REQUEST>;

/**
 * A page of the timeline: entries from index `from` on, at most `limit`, optionally only one
 * writer's, only one thread's, or both.
 */
export const REPLAY_TIMELINE_REQUEST = object({
  type: literal("replay.timeline"),
  id: MESSAGE_ID,
  session: SESSION,
  from: COUNT,
  limit: number({ min: 1, max: MAX_TIMELINE_PAGE, whole: true }),
  author: nullable(AUTHOR_FILTER),
  thread: nullable(THREAD),
});

/**
 * A page of the timeline.
 */
export type ReplayTimelineRequest = Infer<typeof REPLAY_TIMELINE_REQUEST>;

/**
 * Move the playhead. Answered with a frame, or `replay.superseded` when a newer seek on the
 * same session arrived before this one was worked out. `full` asks for the whole board rather
 * than what differs from the last frame, for a client that missed a frame or joined late.
 */
export const REPLAY_SEEK_REQUEST = object({
  type: literal("replay.seek"),
  id: MESSAGE_ID,
  session: SESSION,
  at: PLAYHEAD,
  full: optional(boolean()),
});

/**
 * Move the playhead.
 */
export type ReplaySeekRequest = Infer<typeof REPLAY_SEEK_REQUEST>;

/**
 * Compare the board at two points.
 */
export const REPLAY_COMPARE_REQUEST = object({
  type: literal("replay.compare"),
  id: MESSAGE_ID,
  session: SESSION,
  from: PLAYHEAD,
  to: PLAYHEAD,
});

/**
 * Compare the board at two points.
 */
export type ReplayCompareRequest = Infer<typeof REPLAY_COMPARE_REQUEST>;

/**
 * Close a session and free its history.
 */
export const REPLAY_CLOSE_REQUEST = object({
  type: literal("replay.close"),
  id: MESSAGE_ID,
  session: SESSION,
});

/**
 * Close a session and free its history.
 */
export type ReplayCloseRequest = Infer<typeof REPLAY_CLOSE_REQUEST>;

/**
 * The names of picture files, as a block's `image` holds them (#4352): those a plan puts back on
 * the board, which the core asks the vault about, and those whose file the vault doesn't have
 * (`gonePictures`), which a plan leaves out.
 */
export const PICTURE_NAMES = list(IMAGE_ASSET_FIELDS.asset, { max: MAX_DISCARD_CALLS });

/**
 * The most blocks an answer names among those whose picture was left out. It counts them all.
 */
export const MAX_LEFT_OUT_PICTURES = 100;

/**
 * The blocks whose picture a plan leaves out: how many, and the ids of the first of them.
 */
const PICTURES_LEFT_OUT_COUNT = object({
  count: COUNT,
  blocks: list(ITEM_ID, { max: MAX_LEFT_OUT_PICTURES }),
});

/**
 * Plan taking one thread's work back off the session's board: the commands that put back what
 * the thread changed while keeping every other writer's work (ADR-0055).
 */
export const REPLAY_DISCARD_REQUEST = object({
  type: literal("replay.discard"),
  id: MESSAGE_ID,
  session: SESSION,
  thread: THREAD,
  /**
   * Who is taking the thread's work back (#894, ADR-0184): the only reactor whose reactions on
   * the blocks it adds back the plan puts back, since a reaction is never made on someone else's
   * behalf. Left out, no reaction goes back.
   */
  self: optional(REACTOR),
  gonePictures: optional(PICTURE_NAMES),
});

/**
 * Plan taking one thread's work back off the session's board.
 */
export type ReplayDiscardRequest = Infer<typeof REPLAY_DISCARD_REQUEST>;

/**
 * Plan putting the session's board back as it was at a point of its history: the commands that
 * turn the board as it is now into the board as it was then, and how many blocks and connectors
 * they add, change and remove (#454, ADR-0244).
 */
export const REPLAY_RESTORE_REQUEST = object({
  type: literal("replay.restore"),
  id: MESSAGE_ID,
  session: SESSION,
  at: PLAYHEAD,
  /**
   * Who is restoring: the only reactor whose reactions on the blocks the plan adds back it puts
   * back, as for a discard (ADR-0184). Left out, no reaction goes back.
   */
  self: optional(REACTOR),
  gonePictures: optional(PICTURE_NAMES),
});

/**
 * Plan putting the session's board back as it was at a point of its history.
 */
export type ReplayRestoreRequest = Infer<typeof REPLAY_RESTORE_REQUEST>;

/**
 * The latest time, in ms since the epoch, that names a moment a date can hold (the last a
 * JavaScript date reads), so a time that far ahead still has a note to carry.
 */
export const MAX_UNDO_SINCE = 8_640_000_000_000_000;

/**
 * Plan taking one author's changes on the session's board since a time back off it: the commands
 * that put back what the author changed while keeping every other writer's work (#456,
 * ADR-0245). `since` is a time in ms since the epoch; the changes after the last one made by then
 * are the span.
 */
export const REPLAY_UNDO_AUTHOR_REQUEST = object({
  type: literal("replay.undoAuthor"),
  id: MESSAGE_ID,
  session: SESSION,
  author: object({ kind: WRITER_KIND, name: text({ min: 1, max: MAX_NAME }) }),
  since: number({ min: 0, max: MAX_UNDO_SINCE }),
  /**
   * One thread of the author: only the changes the author made in it are taken back, whatever
   * time `since` names (ADR-0542, a chat turn's undo). Left out, every change of the author since
   * the time.
   */
  thread: optional(text({ min: 1, max: 64 })),
  /**
   * Who is undoing: the only reactor whose reactions on the blocks the plan adds back it puts
   * back, as for a discard (ADR-0184). Left out, no reaction goes back.
   */
  self: optional(REACTOR),
  gonePictures: optional(PICTURE_NAMES),
});

/**
 * Plan taking one author's changes since a time back off the session's board.
 */
export type ReplayUndoAuthorRequest = Infer<typeof REPLAY_UNDO_AUTHOR_REQUEST>;

/**
 * List what others changed on a board since a point (ADR-0712), from a copy of the board, with no
 * session: the copy is read once and let go. With no `point` the answer is the board's present
 * point and no rows. `until` is the point the first page was read at, so later pages agree with
 * it; null for the present. `taken` is the time just before the board was read, for the point the
 * answer gives. `self` is the caller, whose own changes are left out.
 */
export const REPLAY_CHANGED_REQUEST = object({
  type: literal("replay.changed"),
  id: MESSAGE_ID,
  state: bytes({ min: 1, max: MAX_REPLAY_BYTES }),
  point: nullable(BOARD_POINT),
  until: nullable(BOARD_POINT),
  taken: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
  self: CHANGED_WRITER,
  from: number({ min: 0, max: MAX_CHANGED_ROWS, whole: true }),
  count: number({ min: 1, max: MAX_CHANGED_PAGE, whole: true }),
});

/**
 * List what others changed on a board since a point.
 */
export type ReplayChangedRequest = Infer<typeof REPLAY_CHANGED_REQUEST>;

/**
 * Every request the history worker takes, besides the core's pings.
 */
export type ReplayRequest =
  | ReplayOpenRequest
  | ReplayTimelineRequest
  | ReplaySeekRequest
  | ReplayCompareRequest
  | ReplayDiscardRequest
  | ReplayRestoreRequest
  | ReplayUndoAuthorRequest
  | ReplayChangedRequest
  | ReplayCloseRequest;

/**
 * A session is ready. `changes` counts the changes the history holds.
 */
const OPENED_FIELDS = { session: SESSION, board: BOARD, changes: COUNT } as const;

/**
 * A session is ready: the history worker's answer to `replay.open`.
 */
export const REPLAY_OPENED_REPLY = object({
  type: literal("replay.opened"),
  id: MESSAGE_ID,
  ...OPENED_FIELDS,
});

/**
 * A replay session as the Core API names it: its id, its board and how many changes its
 * history holds. `replay.open` answers it and the `replay/<session>` topic's snapshot carries it.
 */
export const REPLAY_SESSION = described.object(OPENED_FIELDS);

/**
 * A session is ready.
 */
export type ReplayOpenedReply = Infer<typeof REPLAY_OPENED_REPLY>;

/**
 * A page of the timeline. `total` counts every change, whatever the filter.
 */
const TIMELINE_FIELDS = {
  session: SESSION,
  total: COUNT,
  entries: list(TIMELINE_ENTRY, { max: MAX_TIMELINE_PAGE }),
} as const;

/**
 * A page of the timeline, as the history worker answers it.
 */
export const REPLAY_TIMELINE_REPLY = object({
  type: literal("replay.timeline"),
  id: MESSAGE_ID,
  ...TIMELINE_FIELDS,
});

/**
 * A page of the timeline as the Core API answers `replay.timeline`.
 */
export const REPLAY_TIMELINE = described.object(TIMELINE_FIELDS);

/**
 * A page of the timeline.
 */
export type ReplayTimelineReply = Infer<typeof REPLAY_TIMELINE_REPLY>;

/**
 * The board at the playhead, as it differs from the session's last frame: the blocks and
 * connectors to draw as they now are, and the ids to take away. `full` frames (the first,
 * and any jump that changes most of the board) carry every block and connector instead,
 * with nothing to take away. `seq` counts the session's frames from 1, so a client can tell a
 * frame it missed. `index` is the point shown, -1 before the first change. `clamped` is true
 * when the playhead asked for a point outside the history and was moved to its edge.
 */
const FRAME_FIELDS = {
  session: SESSION,
  seq: number({ min: 1, max: Number.MAX_SAFE_INTEGER, whole: true }),
  index: POINT,
  time: COUNT,
  clamped: boolean(),
  full: boolean(),
  blocks: list(FRAME_BLOCK, { max: MAX_READ_BLOCKS }),
  removed: ITEM_IDS,
  connectors: list(FRAME_CONNECTOR, { max: MAX_READ_BLOCKS }),
  disconnected: ITEM_IDS,
} as const;

/**
 * The board at the playhead, as the history worker answers a seek.
 */
export const REPLAY_FRAME_REPLY = object({
  type: literal("replay.frame"),
  id: MESSAGE_ID,
  ...FRAME_FIELDS,
});

/**
 * A frame as the core sends it on the `replay/<session>` topic: the history worker's frame
 * without its request id.
 */
export const REPLAY_FRAME = described.object(FRAME_FIELDS);

/**
 * The board at the playhead, as it differs from the session's last frame.
 */
export type ReplayFrameReply = Infer<typeof REPLAY_FRAME_REPLY>;

/**
 * A seek dropped because a newer one on the same session took its place.
 */
export const REPLAY_SUPERSEDED_REPLY = object({
  type: literal("replay.superseded"),
  id: MESSAGE_ID,
  session: SESSION,
});

/**
 * A seek dropped because a newer one on the same session took its place.
 */
export type ReplaySupersededReply = Infer<typeof REPLAY_SUPERSEDED_REPLY>;

/**
 * How the board differs between two points, by block id. A block both moved and edited is in
 * `moved` and `changed`.
 */
const COMPARED_FIELDS = {
  session: SESSION,
  from: POINT,
  to: POINT,
  added: ITEM_IDS,
  removed: ITEM_IDS,
  moved: ITEM_IDS,
  changed: ITEM_IDS,
} as const;

/**
 * How the board differs between two points, as the history worker answers it.
 */
export const REPLAY_COMPARED_REPLY = object({
  type: literal("replay.compared"),
  id: MESSAGE_ID,
  ...COMPARED_FIELDS,
});

/**
 * How the board differs between two points, as the Core API answers `replay.compare`.
 */
export const REPLAY_COMPARISON = described.object(COMPARED_FIELDS);

/**
 * How the board differs between two points, by block id.
 */
export type ReplayComparedReply = Infer<typeof REPLAY_COMPARED_REPLY>;

/**
 * One board command and its input, as a plan carries it. The core runs the plan through the
 * board's own commands, which read each input against its schema, so here it may be any value.
 */
const PLANNED_CALL = object({
  command: text({ max: MAX_COMMAND_NAME, pattern: COMMAND_NAME_PATTERN }),
  input: unknownValue(),
});

/**
 * The names of the tags or the layers a plan to take a thread's work back leaves out (#834):
 * each as the board shows it, or the id of one whose name the history does not hold.
 */
const LEFT_OUT_NAMES = list(text({ max: MAX_LAYER_NAME }), { max: MAX_BOARD_TAGS });

/**
 * How to take a thread's work back off the session's board: the commands to run in order, the
 * commands to run after them as a further change (the tags of the blocks it adds back, then
 * their locks), how many of the board's changes were the thread's, how many blocks and
 * connectors the plan puts back, how many it keeps as they are because another writer changed
 * them since, and the tags and layers the blocks it adds back come back without (#834).
 */
export const REPLAY_DISCARDED_REPLY = object({
  type: literal("replay.discarded"),
  id: MESSAGE_ID,
  session: SESSION,
  calls: list(PLANNED_CALL, { max: MAX_DISCARD_CALLS }),
  afterwards: list(PLANNED_CALL, { max: MAX_DISCARD_CALLS }),
  changes: COUNT,
  restored: COUNT,
  kept: COUNT,
  tagsLeftOut: LEFT_OUT_NAMES,
  layersLeftOut: LEFT_OUT_NAMES,
  /**
   * How many reactions of other people on the blocks it adds back it leaves off them (#894,
   * ADR-0184): a reaction is its reactor's own, and only the one who discards may put back theirs.
   */
  reactionsLeftOut: COUNT,
  pictures: PICTURE_NAMES,
  picturesLeftOut: PICTURES_LEFT_OUT_COUNT,
});

/**
 * How to take a thread's work back off the session's board.
 */
export type ReplayDiscardedReply = Infer<typeof REPLAY_DISCARDED_REPLY>;

/**
 * How to put the session's board back as it was at one point: the commands to run in order, the
 * commands to run after them as a further change (as for a discard), the change the board goes
 * back to (-1 for before its first, `clamped` when the playhead asked for a point outside the
 * history), when that change was made, the note the restoring change carries, how many blocks
 * and connectors it adds, changes and removes, how many it cannot put back, and what the blocks
 * it adds back come back without (#454, ADR-0244).
 */
export const REPLAY_RESTORED_REPLY = object({
  type: literal("replay.restored"),
  id: MESSAGE_ID,
  session: SESSION,
  calls: list(PLANNED_CALL, { max: MAX_DISCARD_CALLS }),
  afterwards: list(PLANNED_CALL, { max: MAX_DISCARD_CALLS }),
  point: POINT,
  clamped: boolean(),
  time: COUNT,
  note: text({ max: MAX_NOTE }),
  blocks: RESTORE_COUNTS,
  connectors: RESTORE_COUNTS,
  kept: COUNT,
  tagsLeftOut: LEFT_OUT_NAMES,
  layersLeftOut: LEFT_OUT_NAMES,
  reactionsLeftOut: COUNT,
  pictures: PICTURE_NAMES,
  picturesLeftOut: PICTURES_LEFT_OUT_COUNT,
});

/**
 * How to put the session's board back as it was at one point.
 */
export type ReplayRestoredReply = Infer<typeof REPLAY_RESTORED_REPLY>;

/**
 * How to take one author's changes since a time back off the session's board: the commands to run
 * in order, the commands to run after them as a further change (as for a discard), the last
 * change made by the time (-1 for before the first, `clamped` when the time was outside the
 * history), how many of the board's changes after it there were (`span`) and how many of those
 * were the author's (`changes`), how many blocks and connectors the plan puts back, how many it
 * keeps as they are because another writer changed them since, the note the undoing change
 * carries, what the blocks it adds back come back without (#456, ADR-0245), and the groups of the
 * author's changes that the plan takes back whole, whose content documents the core steps back
 * with the board (ADR-0404 section 5, #2730).
 */
export const REPLAY_AUTHOR_UNDONE_REPLY = object({
  type: literal("replay.authorUndone"),
  id: MESSAGE_ID,
  session: SESSION,
  calls: list(PLANNED_CALL, { max: MAX_DISCARD_CALLS }),
  afterwards: list(PLANNED_CALL, { max: MAX_DISCARD_CALLS }),
  point: POINT,
  clamped: boolean(),
  span: COUNT,
  changes: COUNT,
  blocks: COUNT,
  connectors: COUNT,
  restored: COUNT,
  kept: COUNT,
  note: text({ max: MAX_NOTE }),
  tagsLeftOut: LEFT_OUT_NAMES,
  layersLeftOut: LEFT_OUT_NAMES,
  reactionsLeftOut: COUNT,
  pictures: PICTURE_NAMES,
  picturesLeftOut: PICTURES_LEFT_OUT_COUNT,
  groups: list(DOCUMENT_GROUP, { max: MAX_DISCARD_CALLS }),
});

/**
 * How to take one author's changes since a time back off the session's board.
 */
export type ReplayAuthorUndoneReply = Infer<typeof REPLAY_AUTHOR_UNDONE_REPLY>;

/**
 * A session closed.
 */
export const REPLAY_CLOSED_REPLY = object({
  type: literal("replay.closed"),
  id: MESSAGE_ID,
  session: SESSION,
});

/**
 * A session closed.
 */
export type ReplayClosedReply = Infer<typeof REPLAY_CLOSED_REPLY>;

/**
 * What others changed since a point: one page, or why there is none. `unknown` is a point the
 * board does not hold, and `older` one from before the history a thinned board still keeps.
 */
export const REPLAY_CHANGED_REPLY = object({
  type: literal("replay.changed"),
  id: MESSAGE_ID,
  answer: union([CHANGED_PAGE, oneOf(["unknown", "older"])]),
});

/**
 * What others changed since a point: one page, or why there is none.
 */
export type ReplayChangedReply = Infer<typeof REPLAY_CHANGED_REPLY>;

/**
 * Every reply the history worker sends, besides pongs and error replies.
 */
export type ReplayReply =
  | ReplayOpenedReply
  | ReplayTimelineReply
  | ReplayFrameReply
  | ReplaySupersededReply
  | ReplayComparedReply
  | ReplayDiscardedReply
  | ReplayRestoredReply
  | ReplayAuthorUndoneReply
  | ReplayChangedReply
  | ReplayClosedReply;
