/**
 * @module
 * What the `board/<id>` topic sends (docs/architecture/core.md, The Core API): the board once,
 * as a snapshot, then patches, locks, presence and Solve results. The page holds no CRDT of its
 * own (docs/architecture/canvas.md): blocks and connectors arrive as plain values, the same
 * `BlockView` and `ConnectorView` a read returns. Each is described once here, which both reads
 * it and writes its JSON Schema.
 *
 * ```mermaid
 * flowchart LR
 *   SUBSCRIBE["subscribe board/id"] --> SNAPSHOT["board.snapshot: every block,<br/>connector, lock and result"]
 *   SNAPSHOT --> PATCH["board.patch: the blocks a batch touched"]
 *   SNAPSHOT --> LOCKS["board.locks"] & PRESENCE["board.presence"] & RESULTS["board.results"]
 * ```
 */
import {
  BLOCK_KINDS,
  type BlockView,
  BOARD_ID_PATTERN,
  type ConnectorView,
  ITEM_ID_PATTERN,
  LOCK_KINDS,
  type LockDetails,
  MAX_NAME,
  MAX_READ_BLOCKS,
  MAX_REFUSAL_MESSAGE,
  type PresenceEntry,
  REFUSAL_CODES,
  SESSION_ID_PATTERN,
  WRITER_KINDS,
} from "./collaboration.ts";
import { BOARD_BACKGROUND } from "./boardBackground.ts";
import {
  BRING,
  CHAT_TEXT,
  FOLLOWS,
  START_VIEW,
  SUMMON_COUNT,
  TIMER,
  WRITER_VIEW,
} from "./collaborationMessages.ts";
import { FLOATING } from "./floatingEmoji.ts";
import { REPLACED, SKIPPED_ITEMS } from "./planReport.ts";
import * as validation from "@notorious/validation";
import {
  boolean,
  constant,
  type Infer,
  list,
  nullable,
  number,
  object,
  oneOf,
  optional,
  type Schema,
  text,
  union,
  variant,
} from "./schema.ts";
import { BLOCK_STYLE } from "./style.ts";
import { STACK_KEY_VIEW } from "./stackKey.ts";
import { LOCK_OWNER } from "./blockLock.ts";
import { BLOCK_AUTHOR } from "./blockAuthor.ts";
import { BLOCK_STAMP } from "./blockStamp.ts";
import { BLOCK_VOTES } from "./blockVotes.ts";
import { VOTE_STATE } from "./voteState.ts";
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
import { BOARD_COMMENTS, COMMENT_ID, COMMENT_READ_POINTS } from "./boardComment.ts";

/**
 * The longest block title or connector label, as the board allows.
 */
const MAX_TITLE = 500;

/**
 * The longest block text, as the board allows.
 */
const MAX_TEXT = 1_000_000;

/**
 * The most lines of Solve results one note carries.
 */
export const MAX_RESULT_LINES = 100_000;

const ID = text({ max: 64, pattern: ITEM_ID_PATTERN });
const BOARD = text({ max: 26, pattern: BOARD_ID_PATTERN });
const SEQ = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });
const COORDINATE = number({ min: -1e9, max: 1e9 });
const SIZE = number({ min: 1, max: 1e6 });

/**
 * A block, as a frame of the board draws it.
 */
export const BLOCK_VIEW: Schema<BlockView> = object({
  id: ID,
  kind: oneOf(BLOCK_KINDS),
  x: COORDINATE,
  y: COORDINATE,
  w: SIZE,
  h: SIZE,
  title: text({ max: MAX_TITLE }),
  text: text({ max: MAX_TEXT }),
  parent: nullable(ID),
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
   * A heavy block's pointer at its content document (ADR-0404 §2); left out for none.
   */
  content: optional(CONTENT_POINTER),
  /**
   * The marks over its text and the list format of its lines (ADR-0121); left out when it has
   * none.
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
  folded: optional(constant(true)),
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
  foreign: optional(constant(true)),
});

/**
 * A connector between two blocks, or with a free end at a point on the board (ADR-0089).
 */
export const CONNECTOR_VIEW: Schema<ConnectorView> = object({
  id: ID,
  from: union([ID, FREE_END]),
  to: union([ID, FREE_END]),
  /**
   * The text of its first label along the line, or empty with none: what reads before labels had
   * places read.
   */
  label: text({ max: MAX_TITLE }),
  /**
   * Its labels along the line (ADR-0176), left out when it has none.
   */
  labels: optional(CONNECTOR_LABELS),
  /**
   * The points its line bends through (ADR-0198), left out when it has none.
   */
  waypoints: optional(CONNECTOR_WAYPOINTS),
  z: STACK_KEY_VIEW,
  fromAnchor: CONNECTOR_ANCHOR,
  toAnchor: CONNECTOR_ANCHOR,
  /**
   * How it is drawn (ADR-0100): the style fields it sets, left out when it sets none.
   */
  style: optional(CONNECTOR_STYLE),
  /**
   * Whether it is locked in place and who locked it (#1099, ADR-0300), left out when it is not.
   */
  locked: optional(validation.literal(true)),
  lockedBy: optional(LOCK_OWNER),
});

const PEER = object({
  kind: oneOf(WRITER_KINDS),
  name: text({ max: MAX_NAME }),
  session: text({ max: 16, pattern: SESSION_ID_PATTERN }),
});

/**
 * A lock as every client sees it.
 */
export const LOCK_VIEW: Schema<LockDetails> = object({
  block: ID,
  kind: oneOf(LOCK_KINDS),
  holder: PEER,
  expires: nullable(number({ min: 0, max: Number.MAX_SAFE_INTEGER })),
});

/**
 * One writer's cursor, selection and, for a writer with a screen, the part of the board on it
 * (#152) and how many times it has asked everyone to come to it (#151).
 */
export const PRESENCE_VIEW: Schema<PresenceEntry> = object({
  kind: oneOf(WRITER_KINDS),
  name: text({ max: MAX_NAME }),
  session: text({ max: 16, pattern: SESSION_ID_PATTERN }),
  cursor: nullable(object({ x: COORDINATE, y: COORDINATE })),
  selection: list(ID, { max: 1_000 }),
  view: optional(WRITER_VIEW),
  summon: optional(SUMMON_COUNT),
  bring: optional(BRING),
  follows: optional(FOLLOWS),
  chat: optional(CHAT_TEXT),
  floating: optional(FLOATING),
  timer: optional(TIMER),
});

/**
 * The longest Total of a note, as Solve writes it.
 */
export const MAX_NOTE_TOTAL = 200;

/**
 * A note's Solve results, line by line: each line's result as text, or its error; and the
 * note's Total, when its answered lines are amounts Solve can add and none builds on another
 * (ADR-0163).
 */
export const NOTE_RESULTS = object({
  block: ID,
  lines: list(
    object({
      line: number({ min: 0, max: MAX_RESULT_LINES, whole: true }),
      text: text({ max: MAX_TEXT }),
      error: boolean(),
    }),
    { max: MAX_RESULT_LINES },
  ),
  total: optional(text({ max: MAX_NOTE_TOTAL, min: 1 })),
});

/**
 * A note's Solve results.
 */
export type NoteResultsView = Infer<typeof NOTE_RESULTS>;

/**
 * What an undo or redo undid or redid, as its toast and an agent's answer name it (#1738): the
 * title of the change's first command, one line (protocol 59).
 */
export const STEP_LABEL = text({ max: 120 });

/**
 * How many of the person's own changes to a board can be undone and redone.
 */
export const HISTORY_DEPTH = object({
  undo: SEQ,
  redo: SEQ,
  /**
   * What the next undo and redo would take (#1738, protocol 59), for their tooltips.
   */
  undoLabel: optional(STEP_LABEL),
  redoLabel: optional(STEP_LABEL),
});

/**
 * The most names an undo or redo gives for the later changes it kept.
 */
export const MAX_KEPT_NAMES = 8;

/**
 * The blocks an undo or redo changed that are still on the board, which the writer selects
 * (#196).
 */
export const STEP_TOUCHED = list(ID, { max: MAX_READ_BLOCKS });

/**
 * Who made the later changes an undo or redo left as they were, once each, by name, or null for
 * someone the board no longer knows (#196, ADR-0081).
 */
export const STEP_KEPT = list(nullable(text({ max: MAX_NAME })), { max: MAX_KEPT_NAMES });

/**
 * What a write on a board answers (`board.run`, `board.history`): done, with the number of the
 * change it made (null when it changed nothing), or refused with a code and a reason. Either
 * may carry the person's undo and redo depth after it. A write that added blocks names the
 * top-level ones it added in `created` (ADR-0066). An undo or redo names the blocks it changed
 * in `touched`, and who made the later changes it kept in `kept` (#196). A replace names how much
 * it changed in `replaced` and the items it left alone in `skipped` (#1252).
 */
export const WRITE_RESULT = variant("ok", [
  validation.object({
    ok: validation.literal(true),
    seq: nullable(SEQ),
    history: optional(HISTORY_DEPTH),
    created: optional(list(ID, { max: MAX_READ_BLOCKS })),
    touched: optional(STEP_TOUCHED),
    kept: optional(STEP_KEPT),
    label: optional(STEP_LABEL),
    replaced: optional(REPLACED),
    skipped: optional(SKIPPED_ITEMS),
  }),
  validation.object({
    ok: validation.literal(false),
    code: oneOf(REFUSAL_CODES),
    message: text({ max: MAX_REFUSAL_MESSAGE }),
    history: optional(HISTORY_DEPTH),
  }),
]);

/**
 * What a write answers, typed from `WRITE_RESULT`.
 */
export type WriteResultView = validation.InferReadonly<typeof WRITE_RESULT>;

/**
 * Who removed a block: their name as the board knows it, or null when they are no longer on
 * the board, and whether it was the person's own session (another window of theirs, or their
 * undo), so an edit open on the block can say who took it away.
 */
export const BLOCK_REMOVER = object({
  block: ID,
  name: nullable(text({ max: MAX_NAME })),
  yours: boolean(),
});

const BLOCKS = list(BLOCK_VIEW, { max: MAX_READ_BLOCKS });
const CONNECTORS = list(CONNECTOR_VIEW, { max: MAX_READ_BLOCKS });
const IDS = list(ID, { max: MAX_READ_BLOCKS });

/**
 * The whole board, the first event of a `board/<id>` subscription.
 */
export const BOARD_SNAPSHOT = object({
  board: BOARD,
  seq: SEQ,
  blocks: BLOCKS,
  connectors: CONNECTORS,
  locks: list(LOCK_VIEW, { max: MAX_READ_BLOCKS }),
  presence: list(PRESENCE_VIEW, { max: 1_000 }),
  session: text({
    max: 16,
    pattern: SESSION_ID_PATTERN,
    description: "The subscriber's own session, to tell its cursor and locks from others'",
  }),
  results: list(NOTE_RESULTS, { max: MAX_READ_BLOCKS }),
  history: optional(HISTORY_DEPTH),
  // The board's start view (ADR-0088), or null for none; absent from an older core.
  startView: optional(nullable(START_VIEW)),
  // The board's background (#222, ADR-0254): a name, or null for the theme's own; absent from an
  // older core.
  background: optional(BOARD_BACKGROUND),
  // The board's tags (ADR-0123); absent from an older core.
  tags: optional(BOARD_TAGS),
  // The board's layers from the bottom up (ADR-0134); absent from an older core.
  layers: optional(BOARD_LAYERS),
  // The board's comment threads (ADR-0192); absent from an older core.
  comments: optional(BOARD_COMMENTS),
  commentReads: optional(COMMENT_READ_POINTS),
  // The board's open dot vote as this person sees it (#1010), or null for none; absent from an
  // older core.
  vote: optional(nullable(VOTE_STATE)),
});

/**
 * An undo or redo an agent took, as a patch names it (#1738): which way, the agent's name, and how
 * many blocks it changed.
 */
export const AGENT_STEP = object({
  step: oneOf(["undo", "redo"] as const),
  name: text({ max: MAX_NAME }),
  touched: number({ min: 0, max: MAX_READ_BLOCKS, whole: true }),
});

/**
 * What changed on a board since the last patch: blocks and connectors as they now are, and
 * the ids taken away.
 */
export const BOARD_PATCH = object({
  board: BOARD,
  seq: SEQ,
  blocks: BLOCKS,
  removed: IDS,
  removedBy: optional(list(BLOCK_REMOVER, { max: MAX_READ_BLOCKS })),
  // The blocks someone else changed in the batch (ADR-0166); absent when none, or from an older
  // core.
  changedByOthers: optional(IDS),
  // The blocks an agent changed in the batch (#1715), which the board flashes once; absent when
  // none, or from an older core.
  changedByAgents: optional(IDS),
  // The undo and redo steps agents took in the batch (#1738), for the person's toast.
  agentSteps: optional(list(AGENT_STEP, { max: 10 })),
  connectors: CONNECTORS,
  disconnected: IDS,
  // The start view when the batch changed it, null when cleared; absent when unchanged.
  startView: optional(nullable(START_VIEW)),
  // The background when the batch changed it, null when cleared; absent when unchanged.
  background: optional(BOARD_BACKGROUND),
  // Every tag of the board when the batch changed any (ADR-0123); absent when unchanged.
  tags: optional(BOARD_TAGS),
  // Every layer of the board when the batch changed any (ADR-0134); absent when unchanged.
  layers: optional(BOARD_LAYERS),
  // The threads the batch added or changed, whole (ADR-0192), and the ids of those it deleted.
  comments: optional(BOARD_COMMENTS),
  commentReads: optional(COMMENT_READ_POINTS),
  commentsRemoved: optional(list(COMMENT_ID, { max: 20_000 })),
});

/**
 * Every lock on a board, sent when any changes.
 */
export const BOARD_LOCKS = object({
  board: BOARD,
  locks: list(LOCK_VIEW, { max: MAX_READ_BLOCKS }),
});

/**
 * Who is on a board and where.
 */
export const BOARD_PRESENCE = object({
  board: BOARD,
  presence: list(PRESENCE_VIEW, { max: 1_000 }),
});

/**
 * One note's new Solve results.
 */
export const BOARD_RESULTS = object({ board: BOARD, results: NOTE_RESULTS });

/**
 * The whole board as a subscriber is first sent it.
 */
export type BoardSnapshotView = Infer<typeof BOARD_SNAPSHOT>;

/**
 * A board's patch.
 */
export type BoardPatchView = Infer<typeof BOARD_PATCH>;
