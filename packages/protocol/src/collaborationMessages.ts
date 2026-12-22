/**
 * @module
 * The messages a client sends the collaboration server, each described once as a schema
 * (docs/architecture/collaboration-protocol.md). Their types are inferred from the schemas
 * and exported by collaboration.ts, so what the server reads and what its code assumes cannot
 * drift apart. Every list is bounded and checked before its items are read, and an object
 * carries exactly its fields.
 */
import {
  boolean,
  type Infer,
  list,
  literal,
  nullable,
  number,
  object,
  oneOf,
  optional,
  refine,
  text,
  union,
  unknownValue,
  variant,
} from "@notorious/validation";
import {
  BLOCK_KINDS,
  BOARD_ID_PATTERN,
  COLLABORATION_PROTOCOL_VERSION,
  COMMAND_NAME_PATTERN,
  EDIT_GROUP_PATTERN,
  EDIT_PHASES,
  HISTORY_STEPS,
  ITEM_ID_PATTERN,
  LOCK_KINDS,
  MAX_COMMAND_NAME,
  MAX_LOCK_BLOCKS,
  MAX_NAME,
  MAX_NOTE,
  MAX_OPERATION_TEXT,
  MAX_OPERATIONS,
  MAX_RUN_OPERATIONS,
  SESSION_ID_PATTERN,
  THREAD_ID_PATTERN,
  TRANSACTION_ID_PATTERN,
  TRANSACTION_STEPS,
  WRITER_KINDS,
} from "./collaboration.ts";
import { MAX_CHAT } from "./cursorChat.ts";
import { RELATIONSHIP_QUERY } from "./relationships.ts";
import { joinChoices, withArticle } from "./words.ts";
import { BLOCK_STYLE, STYLE_PATCH } from "./style.ts";
import { STACK_KEY, STACKED_ITEMS } from "./stackKey.ts";
import { CONNECTOR_ANCHOR, CONNECTOR_ENDS, FREE_END } from "./connectorAnchor.ts";
import { FRAME_PRESET } from "./framePreset.ts";
import { BOARD_BACKGROUND } from "./boardBackground.ts";
import { HREF } from "./blockHref.ts";
import { ROTATION } from "./rotation.ts";
import { FLIP_FLAG } from "./flip.ts";
import { STROKE_POINTS } from "./strokePoints.ts";
import { IMAGE_ASSET } from "./imageAsset.ts";
import { CONTENT_POINTER, MAX_POINTER_GRANTS, POINTER_GRANT } from "./contentPointer.ts";
import { GROUP_LINK } from "./documentGroup.ts";
import { TABLE_DATA, TABLE_EDIT } from "./tableData.ts";
import { BLOCK_REACTIONS, REACTION_EMOJI } from "./blockReaction.ts";
import { FLOATING } from "./floatingEmoji.ts";
import { BLOCK_STAMP } from "./blockStamp.ts";
import { BLOCK_TAGS, TAG, TAG_ID } from "./blockTag.ts";
import { LAYER, LAYER_ID } from "./boardLayer.ts";
import { LOCKED_ITEMS } from "./blockLock.ts";
import { COMMENT_ANCHOR, COMMENT_DRAFT, COMMENT_ID, COMMENT_THREAD } from "./boardComment.ts";
import { CONNECTOR_STYLE, CONNECTOR_STYLE_PATCH } from "./connectorStyle.ts";
import { CONNECTOR_WAYPOINTS } from "./connectorWaypoints.ts";
import {
  CONNECTOR_LABELS,
  LABEL_COLOR,
  LABEL_ID,
  LABEL_ORIENTATION,
  LABEL_POSITION,
  LABEL_SIZE,
  LABEL_TEXT,
} from "./connectorLabel.ts";
import {
  INLINE_MARKS,
  LIST_STYLES,
  MAX_INDENT,
  MAX_LINK,
  TEXT_LINES,
  TEXT_MARKS,
} from "./richText.ts";

/**
 * The largest coordinate an edit may carry, as the board allows.
 */
export const MAX_COORDINATE = 1e9;

/**
 * The largest width or height an edit may carry, as the board allows.
 */
export const MAX_SIZE = 1e6;

/**
 * The longest title or connector label.
 */
export const MAX_TITLE = 500;

/**
 * A request id: a whole number from 0 to 2^53 - 1, chosen by the client.
 */
const REQUEST_ID = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * A block or connector id.
 */
const ITEM_ID = text({ max: 64, pattern: ITEM_ID_PATTERN });

/**
 * What one end of a connector holds (ADR-0089): a block's id, or a point on the board.
 */
const CONNECTOR_TARGET = union([ITEM_ID, FREE_END]);

/**
 * A board id.
 */
const BOARD = text({ max: 26, pattern: BOARD_ID_PATTERN });

/**
 * A position on the board.
 */
const COORDINATE = number({ min: -MAX_COORDINATE, max: MAX_COORDINATE });

/**
 * A width or a height.
 */
const SIZE = number({ min: 1, max: MAX_SIZE });

/**
 * A board's start view (ADR-0088): the board rectangle a first visit shows, fitted to the
 * window.
 */
export const START_VIEW = object({ x: COORDINATE, y: COORDINATE, w: SIZE, h: SIZE });

/**
 * A position within a block's text, or a length of it.
 */
const TEXT_POSITION = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * Block ids a lock, a release or a selection names, none twice.
 */
const BLOCK_IDS = list(ITEM_ID, { max: MAX_LOCK_BLOCKS, unique: true });

/**
 * An edit group id: letters, digits and `-`, 1 to 64 characters.
 */
export const EDIT_GROUP = text({ max: 64, pattern: EDIT_GROUP_PATTERN });

/**
 * Who is writing, as the hello says. The name is trimmed and checked for control and
 * direction-override characters by the reader, since it is shown beside a cursor.
 */
const WRITER = object({ kind: oneOf(WRITER_KINDS), name: text({ max: MAX_NAME }) });

/**
 * Who a writer is: a person or an agent, and the name shown beside their cursor and in the
 * activity log ("Research agent").
 */
export type Writer = Infer<typeof WRITER>;

/**
 * A new block, as an edit carries it. Its optional fields stay missing when not sent.
 */
const BLOCK_SPECIFICATION = object({
  id: ITEM_ID,
  kind: oneOf(BLOCK_KINDS, undefined, `a block is ${joinChoices(BLOCK_KINDS.map(withArticle))}`),
  x: COORDINATE,
  y: COORDINATE,
  w: SIZE,
  h: SIZE,
  title: optional(text({ max: MAX_TITLE })),
  text: optional(text({ max: MAX_OPERATION_TEXT })),
  parent: optional(ITEM_ID),
  collapsed: optional(boolean()),
  style: optional(BLOCK_STYLE),
  /**
   * Its stacking key; without one the board puts it above the top of its band (#187).
   */
  z: optional(STACK_KEY),
  /**
   * The board a board link points at, by its document id (ADR-0072); only a board link has one.
   */
  target: optional(BOARD),
  /**
   * A frame's preset, whether its content is hidden and whether it clips its content (ADR-0090);
   * only a frame has them, and a frame without them is `custom`, shown and not clipped.
   */
  preset: optional(FRAME_PRESET),
  contentHidden: optional(boolean()),
  clip: optional(boolean()),
  /**
   * How far it is turned, in degrees clockwise about its center (ADR-0104); only a kind that turns
   * takes one, and the board stores it in (-180, 180].
   */
  rotation: optional(ROTATION),
  /**
   * Whether it is mirrored left to right (`flipX`) and top to bottom (`flipY`) about its center
   * (#163, ADR-0218); only a kind that flips takes them, and the board stores each only when true.
   */
  flipX: optional(FLIP_FLAG),
  flipY: optional(FLIP_FLAG),
  href: optional(HREF),
  /**
   * A stroke's points (ADR-0106): only a stroke takes them, and a stroke needs them.
   */
  points: optional(STROKE_POINTS),
  /**
   * An image's picture (ADR-0117): only an image takes one, and an image needs one.
   */
  image: optional(IMAGE_ASSET),
  /**
   * A heavy block's pointer at its content document (ADR-0404 §2): only a kind that takes content
   * may carry one, and the server checks the writer may point at it.
   */
  content: optional(CONTENT_POINTER),
  /**
   * The marks over its text and the list format of its lines (ADR-0121), each within its text;
   * only a kind that takes them may carry them.
   */
  marks: optional(TEXT_MARKS),
  lines: optional(TEXT_LINES),
  /**
   * The board's tags it carries, by id (ADR-0123): only a kind that takes tags, at most eight.
   */
  tags: optional(BLOCK_TAGS),
  /**
   * The id of the layer it goes on (ADR-0134); left out for the Default layer.
   */
  layer: optional(LAYER_ID),
  /**
   * Whether the blocks only a flow from it reaches are folded away (#550, ADR-0139).
   */
  folded: optional(boolean()),
  /**
   * The reactions a copy of a block carries (#894, ADR-0184): each emoji and the reactors who chose
   * it. The server writes a reactor only when it is the writer or when the block named in
   * `reactionsOf` holds the same reaction, so an edit never makes someone else react.
   */
  reactions: optional(BLOCK_REACTIONS),
  /**
   * The block on the board a copy was made from, which vouches for the reactions it holds
   * (#894, ADR-0184); a block that is not there vouches for none.
   */
  reactionsOf: optional(ITEM_ID),
  /**
   * A frame's place in the board's order of frames, a key like `z` (#139); only a frame has one,
   * and a frame without one comes after every keyed frame, in reading order.
   */
  frameOrder: optional(STACK_KEY),
  /**
   * Who made the block and who last changed it, with the times (#227, ADR-0226). Only an undo or a
   * redo carries them, read by the server from the board itself so a block comes back stamped as
   * it was; the server refuses them in any edit a client sends, so no one names a stamp.
   */
  created: optional(BLOCK_STAMP),
  edited: optional(BLOCK_STAMP),
  /**
   * A table's columns, rows and view (#1250, ADR-0331): only a table takes them, and a table
   * without them starts empty.
   */
  table: optional(TABLE_DATA),
});

/**
 * A new block, as an edit carries it.
 */
export type BlockSpecification = Infer<typeof BLOCK_SPECIFICATION>;

/**
 * One edit to a board, told apart by its `action`. A command carries several and applies all
 * of them or none. `parent: null` takes a block out of its frame, a `style` field set to null
 * goes back to its kind's default, and a `z` edit sets a block's or a connector's stacking key,
 * or with null takes it away so the item stacks below every keyed one (what an undo of a key an
 * item never had puts back). A `target` edit points a board link at another board, or with null
 * takes its target away (what an undo of a target a card never had puts back). A `lock` edit locks a block in place or unlocks it (#132); the server
 * records who wrote it as the block's `lockedBy`, so an edit cannot name someone else. A
 * `reconnect` edit moves one end of a connector to a block and an anchor on it (ADR-0083), or
 * with `point` instead frees the end at that point on the board (ADR-0089). A `format` edit sets
 * a frame's preset, hides or shows its content, or turns its clipping on or off (ADR-0090); a
 * field it leaves out stays as it is. A `line` edit sets or resets fields of a connector's style
 * (ADR-0100), and a `reverse` edit swaps a connector's two ends, each with its anchor, so it runs
 * the other way while its caps stay where they are. A `label` edit sets one of a connector's
 * labels (ADR-0176): its text, where along the line it sits and how its text turns, adding it
 * when it is new; empty text removes it. A
 * `startView` edit sets the board's start view, or clears it with null (ADR-0088). A `background`
 * edit sets the board's background to one of eleven names, or clears it with null (#222,
 * ADR-0253). A `rotate` edit
 * turns a block of a kind that turns to an angle in degrees, clockwise about its center (ADR-0104).
A `flip` edit sets whether a block of a kind that flips is mirrored left to right (`flipX`) or top
to bottom (`flipY`) about its center (#163, ADR-0218); a flag it leaves out stays as it is.
 * A `mark` edit sets a mark over a run of a block's text, or takes it away with null: true for
 * bold, italic, underline and strike, an address for a link, a color for color and highlight. A
 * `list` edit makes every line the run touches a bulleted or numbered item, at `indent` or each
 * line's own, or with null plain lines again (ADR-0121).
 * A `tag` edit adds a tag to the board's list or renames or recolors one, a `tagRemove` edit takes
 * one off the list (the blocks carrying it read as without it), and a `blockTag` edit puts a tag on
 * a block or, with `on` false, takes it off (ADR-0123).
 * A `layer` edit adds a layer to the board or sets one's name, place, hidden or locked as a whole, a
 * `layerRemove` edit takes one off the board (the blocks on it read as on Default), and a
 * `blockLayer` edit puts a block on a layer or, with null, on Default (ADR-0134).
 * A `comment` edit starts a comment thread pinned to the board, a block or a connector with its
 * first message, a `commentReply` edit adds a message to a thread, a `commentEdit` edit rewrites a
 * message its author wrote, a `commentMessageRemove` edit takes one of the author's messages out,
 * a `commentRemove` edit deletes a thread, a `commentMove` edit moves its pin, and a
 * `commentRestore` edit puts a deleted thread back whole, which only an undo or a redo may send
 * (ADR-0192). The author and the time of a message are the board's to stamp, never the edit's.
 * A `frameOrder` edit sets a frame's place in the board's order of frames, or takes it away with
 * null so it comes after every keyed frame (#139). A `convert` edit changes a sticky, a text block
 * or a note into another of the three, keeping its id, place, size, frame and connectors; the
 * command that sends it (`board.block.convert`) sends the edits that move its text and size with
 * it (#173, ADR-0225). A `tableEdit` edit changes one part of a table (#1250, ADR-0331): a column, a
 * row, a cell, how it is shown or a row's files, as its `edit` says (`TABLE_EDIT`).
 */
export const BOARD_OPERATION = variant("action", [
  object({ action: literal("add"), block: BLOCK_SPECIFICATION }),
  object({ action: literal("move"), id: ITEM_ID, x: COORDINATE, y: COORDINATE }),
  object({ action: literal("resize"), id: ITEM_ID, w: SIZE, h: SIZE }),
  object({ action: literal("title"), id: ITEM_ID, title: text({ max: MAX_TITLE }) }),
  object({ action: literal("collapse"), id: ITEM_ID, collapsed: boolean() }),
  object({ action: literal("parent"), id: ITEM_ID, parent: nullable(ITEM_ID) }),
  object({
    action: literal("insert"),
    id: ITEM_ID,
    at: TEXT_POSITION,
    text: text({ max: MAX_OPERATION_TEXT }),
    /**
     * The marks the inserted text carries, from its start (ADR-0121): with them it carries
     * exactly these and takes none from the text around it; without them it takes what Loro's
     * rules give it, a bold run's bold when typed at its end.
     */
    marks: optional(TEXT_MARKS),
    /**
     * The list format of the lines the inserted text starts, counted within it from 1: line 1 is
     * the line after its first line break.
     */
    lines: optional(TEXT_LINES),
  }),
  object({ action: literal("delete"), id: ITEM_ID, at: TEXT_POSITION, length: TEXT_POSITION }),
  object({ action: literal("remove"), id: ITEM_ID }),
  object({
    action: literal("connect"),
    id: ITEM_ID,
    /**
     * Each end's block, or a point on the board for a free end (ADR-0089).
     */
    from: CONNECTOR_TARGET,
    to: CONNECTOR_TARGET,
    /**
     * One label at the line's middle, as before labels had places (ADR-0176); `labels` names
     * each label, and the two are not sent together.
     */
    label: optional(text({ max: MAX_TITLE })),
    labels: optional(CONNECTOR_LABELS),
    z: optional(STACK_KEY),
    /**
     * Where each end attaches to its block (ADR-0083); `auto` when left out.
     */
    fromAnchor: optional(CONNECTOR_ANCHOR),
    toAnchor: optional(CONNECTOR_ANCHOR),
    /**
     * How it is drawn (ADR-0100): its caps, line, width, color and opacity; each field left out
     * reads as its default.
     */
    style: optional(CONNECTOR_STYLE),
    /**
     * The points its line bends through (ADR-0198), from its start to its end.
     */
    waypoints: optional(CONNECTOR_WAYPOINTS),
  }),
  object({ action: literal("disconnect"), id: ITEM_ID }),
  object({ action: literal("line"), id: ITEM_ID, style: CONNECTOR_STYLE_PATCH }),
  object({
    action: literal("label"),
    id: ITEM_ID,
    label: LABEL_ID,
    /**
     * The label's text; empty removes the label, and a new label must have some.
     */
    text: optional(LABEL_TEXT),
    position: optional(LABEL_POSITION),
    orientation: optional(LABEL_ORIENTATION),
    /**
     * Its type size in board units; 13, the default, is stored as none (#108).
     */
    size: optional(LABEL_SIZE),
    /**
     * Its text color; `auto`, the theme's own, is stored as none (#108).
     */
    color: optional(LABEL_COLOR),
  }),
  object({ action: literal("waypoints"), id: ITEM_ID, points: CONNECTOR_WAYPOINTS }),
  object({ action: literal("reverse"), id: ITEM_ID }),
  object({
    action: literal("reconnect"),
    id: ITEM_ID,
    end: oneOf(CONNECTOR_ENDS),
    /**
     * The block the end moves to, with its anchor; or `point` alone, to free the end there.
     */
    block: optional(ITEM_ID),
    anchor: optional(CONNECTOR_ANCHOR),
    point: optional(FREE_END),
  }),
  object({ action: literal("style"), id: ITEM_ID, style: STYLE_PATCH }),
  object({
    action: literal("z"),
    item: oneOf(STACKED_ITEMS),
    id: ITEM_ID,
    z: nullable(STACK_KEY),
  }),
  object({ action: literal("target"), id: ITEM_ID, target: nullable(BOARD) }),
  object({
    action: literal("lock"),
    id: ITEM_ID,
    locked: boolean(),
    /**
     * What `id` names (#1099): a block when left out, or a `connector`, a line.
     */
    item: optional(oneOf(LOCKED_ITEMS)),
  }),
  object({
    action: literal("format"),
    id: ITEM_ID,
    preset: optional(FRAME_PRESET),
    contentHidden: optional(boolean()),
    clip: optional(boolean()),
  }),
  object({ action: literal("startView"), rect: nullable(START_VIEW) }),
  object({ action: literal("background"), name: BOARD_BACKGROUND }),
  object({ action: literal("rotate"), id: ITEM_ID, rotation: ROTATION }),
  object({ action: literal("picture"), id: ITEM_ID, image: IMAGE_ASSET }),
  object({ action: literal("point"), id: ITEM_ID, content: nullable(CONTENT_POINTER) }),
  object({
    action: literal("flip"),
    id: ITEM_ID,
    flipX: optional(FLIP_FLAG),
    flipY: optional(FLIP_FLAG),
  }),
  object({
    action: literal("mark"),
    id: ITEM_ID,
    from: TEXT_POSITION,
    to: TEXT_POSITION,
    mark: oneOf(INLINE_MARKS),
    value: nullable(union([literal(true), text({ max: MAX_LINK })])),
  }),
  object({
    action: literal("list"),
    id: ITEM_ID,
    from: TEXT_POSITION,
    to: TEXT_POSITION,
    list: nullable(oneOf(LIST_STYLES)),
    indent: optional(number({ min: 0, max: MAX_INDENT, whole: true })),
  }),
  object({ action: literal("link"), id: ITEM_ID, href: nullable(HREF) }),
  object({ action: literal("tag"), tag: TAG }),
  object({ action: literal("tagRemove"), id: TAG_ID }),
  object({ action: literal("blockTag"), id: ITEM_ID, tag: TAG_ID, on: boolean() }),
  object({ action: literal("layer"), layer: LAYER }),
  object({ action: literal("layerRemove"), id: LAYER_ID }),
  object({ action: literal("blockLayer"), id: ITEM_ID, layer: nullable(LAYER_ID) }),
  object({
    action: literal("comment"),
    id: COMMENT_ID,
    anchor: COMMENT_ANCHOR,
    message: COMMENT_DRAFT,
  }),
  object({ action: literal("commentReply"), id: COMMENT_ID, message: COMMENT_DRAFT }),
  object({ action: literal("commentEdit"), id: COMMENT_ID, message: COMMENT_DRAFT }),
  object({ action: literal("commentMessageRemove"), id: COMMENT_ID, message: COMMENT_ID }),
  object({ action: literal("commentRemove"), id: COMMENT_ID }),
  object({ action: literal("commentMove"), id: COMMENT_ID, anchor: COMMENT_ANCHOR }),
  object({ action: literal("commentRestore"), thread: COMMENT_THREAD }),
  object({ action: literal("commentResolve"), id: COMMENT_ID, resolved: boolean() }),
  object({
    action: literal("commentRead"),
    id: COMMENT_ID,
    message: optional(COMMENT_ID),
  }),
  object({ action: literal("commentUnread"), id: COMMENT_ID }),
  object({ action: literal("commentReadAll") }),
  object({ action: literal("fold"), id: ITEM_ID, folded: boolean() }),
  object({ action: literal("frameOrder"), id: ITEM_ID, frameOrder: nullable(STACK_KEY) }),
  object({ action: literal("convert"), id: ITEM_ID, kind: oneOf(BLOCK_KINDS) }),
  object({ action: literal("react"), id: ITEM_ID, emoji: REACTION_EMOJI, on: boolean() }),
  object({ action: literal("tableEdit"), id: ITEM_ID, edit: TABLE_EDIT }),
]);

/**
 * One edit to a board.
 */
export type BoardOperation = Infer<typeof BOARD_OPERATION>;

/**
 * A board's start view, typed from `START_VIEW`.
 */
export type StartView = Infer<typeof START_VIEW>;

/**
 * A pointer on the board.
 */
export const CURSOR = object({ x: COORDINATE, y: COORDINATE });

/**
 * A pointer on the board.
 */
export type Cursor = Infer<typeof CURSOR>;

/**
 * The largest width or height a writer's view may have, in board units: past 1% zoom on any
 * screen, so a real view is never refused.
 */
export const MAX_VIEW_SIZE = 10_000_000;

/**
 * The smallest width or height a writer's view may have, in board units: a view has an area.
 */
export const MIN_VIEW_SIZE = 0.01;

/**
 * The part of the board a writer has on screen, in board units (#152, ADR-0150): sent with its
 * presence so others can show it on their minimap and follow it.
 */
export const WRITER_VIEW = object({
  x: COORDINATE,
  y: COORDINATE,
  w: number({ min: MIN_VIEW_SIZE, max: MAX_VIEW_SIZE }),
  h: number({ min: MIN_VIEW_SIZE, max: MAX_VIEW_SIZE }),
});

/**
 * The part of the board a writer has on screen.
 */
export type WriterView = Infer<typeof WRITER_VIEW>;

/**
 * The highest summon count presence carries; a writer past it starts again from 1, and a count
 * that changes in either direction is a new summon.
 */
export const MAX_SUMMONS = 1_000_000;

/**
 * How many times a writer has asked everyone on the board to come to its view (#151,
 * ADR-0153): each other writer goes to it when the count it hears changes.
 */
export const SUMMON_COUNT = number({ min: 0, max: MAX_SUMMONS, whole: true });

/**
 * The most people one bring can name (#184, ADR-0227); a board with more people than this brings
 * them all with `everyone`.
 */
export const MAX_BROUGHT = 100;

/**
 * Who a writer is bringing to its view right now (#184, ADR-0227): everyone else on the board, or
 * the named sessions. Present in presence only while the writer is bringing, so stopping is
 * sending presence without it. A person addressed here follows the writer, if they allow it.
 */
export const BRING = object({
  everyone: boolean(),
  sessions: list(text({ max: 16, pattern: SESSION_ID_PATTERN }), {
    max: MAX_BROUGHT,
    unique: true,
  }),
});

/**
 * The session of the writer whose view this writer follows (#184, ADR-0227 addendum): present in
 * presence only while it follows someone, so the one followed can count who has come.
 */
export const FOLLOWS = text({ max: 16, pattern: SESSION_ID_PATTERN });

/**
 * Who a writer is bringing to its view.
 */
export type Bring = Infer<typeof BRING>;

/**
 * The longest board timer, in milliseconds: 6 hours (#993, ADR-0240).
 */
export const MAX_TIMER_MS = 21_600_000;

/**
 * A board timer a writer runs (#993, ADR-0240): `left`, the whole milliseconds still to run when
 * the presence was sent, at most `length`, the whole milliseconds it runs for in all, each from 0
 * to MAX_TIMER_MS, and whether it is paused. Present in presence only while the writer has a
 * timer, so stopping it is sending presence without it. No clock is carried: a receiver counts
 * `left` down from when the presence reaches it, on its own clock.
 */
export const TIMER = refine(
  object({
    left: number({ min: 0, max: MAX_TIMER_MS, whole: true }),
    length: number({ min: 0, max: MAX_TIMER_MS, whole: true }),
    paused: boolean(),
  }),
  (timer) => timer.left <= timer.length,
  "A timer's left is at most its length",
);

/**
 * A board timer as presence carries it.
 */
export type PresenceTimer = Infer<typeof TIMER>;

/**
 * A cursor message as presence carries it (#985, ADR-0238): one to `MAX_CHAT` units.
 */
export const CHAT_TEXT = text({
  min: 1,
  max: MAX_CHAT,
  description: "A short message shown next to the writer's cursor for a few seconds",
});

/**
 * One registered command and its input, as a `run` carries it. The server reads the input
 * against the command's schema, so here it may be any value.
 */
const COMMAND_CALL = object({
  command: text({ max: MAX_COMMAND_NAME, pattern: COMMAND_NAME_PATTERN }),
  input: unknownValue(),
});

/**
 * One registered command and its input, as a `run` carries it.
 */
export type CommandCall = Infer<typeof COMMAND_CALL>;

/**
 * A thread id, as a hello names the thread its changes belong to.
 */
const THREAD = text({ max: 64, pattern: THREAD_ID_PATTERN });

/**
 * The first message on a connection: who is writing, which protocol they speak, and the
 * thread its changes belong to (an agent's session); a person's edits name none. `grouped` (protocol
 * 66, ADR-0505) is said by the host on a connection of its own that writes as an agent: the board
 * then takes the `link` of that connection's runs as it takes a person's. A gateway never sends it,
 * and the core strips it from every hello an agent's connection carries. `holder` (protocol 67)
 * names the agent's own session whose locks the grouped connection acts under.
 */
export const HELLO_MESSAGE = object({
  type: literal("hello"),
  id: REQUEST_ID,
  protocol: literal(COLLABORATION_PROTOCOL_VERSION),
  writer: WRITER,
  thread: optional(nullable(THREAD)),
  grouped: optional(boolean()),
  holder: optional(text({ max: 16, pattern: SESSION_ID_PATTERN })),
});

/**
 * The first message on a connection.
 */
export type HelloMessage = Infer<typeof HELLO_MESSAGE>;

/**
 * Start receiving a board's changes, locks and presence.
 */
export const SUBSCRIBE_MESSAGE = object({
  type: literal("subscribe"),
  id: REQUEST_ID,
  board: BOARD,
});

/**
 * Start receiving a board's changes, locks and presence.
 */
export type SubscribeMessage = Infer<typeof SUBSCRIBE_MESSAGE>;

/**
 * Stop receiving a board; the writer's locks on it are released.
 */
export const UNSUBSCRIBE_MESSAGE = object({
  type: literal("unsubscribe"),
  id: REQUEST_ID,
  board: BOARD,
});

/**
 * Stop receiving a board.
 */
export type UnsubscribeMessage = Infer<typeof UNSUBSCRIBE_MESSAGE>;

/**
 * Edits to apply as one change, at least one, with an optional note of intent.
 */
export const COMMAND_MESSAGE = object({
  type: literal("command"),
  id: REQUEST_ID,
  board: BOARD,
  operations: list(BOARD_OPERATION, { max: MAX_OPERATIONS, min: 1 }),
  note: nullable(text({ max: MAX_NOTE })),
});

/**
 * Edits to apply as one change.
 */
export type CommandMessage = Infer<typeof COMMAND_MESSAGE>;

/**
 * A run transaction's id (ADR-0413, protocol 57).
 */
export const TRANSACTION_ID = text({ max: 64, pattern: TRANSACTION_ID_PATTERN });

/**
 * Run registered edit commands, in order, as one change with an optional note of intent:
 * every command or none. The writer can undo the change with a `history` request. A `group`
 * names the edit session the change belongs to: consecutive changes of one group that only
 * edit the text of the same blocks are undone together, so typing sent as it happens is one
 * undo after the edit ends. A `plannedAt` names the change the commands were planned at: the
 * board refuses the run as `stale` when a block it changes was changed after that by anyone but
 * this writer's earlier runs planned at the same change (ADR-0172). A `transaction` (ADR-0413,
 * protocol 57) applies the commands to that run transaction's working copy of the board instead,
 * opening it at its first request: nobody else sees them until the transaction is committed.
 * A `link` (protocol 60, ADR-0404 §5) names the group of a command that wrote other documents
 * first and their versions then (`deps`); the change's commit message carries it.
 */
export const RUN_MESSAGE = object({
  type: literal("run"),
  id: REQUEST_ID,
  board: BOARD,
  commands: list(COMMAND_CALL, { max: MAX_RUN_OPERATIONS, min: 1 }),
  note: nullable(text({ max: MAX_NOTE })),
  group: optional(EDIT_GROUP),
  plannedAt: optional(number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true })),
  transaction: optional(TRANSACTION_ID),
  // The assets the core vouches this run may point at (ADR-0404 §2); read only from the core.
  grants: optional(list(POINTER_GRANT, { max: MAX_POINTER_GRANTS })),
  link: optional(GROUP_LINK),
});

/**
 * Run registered edit commands as one change.
 */
export type RunMessage = Infer<typeof RUN_MESSAGE>;

/**
 * Undo the writer's last change on a board, or make the last undone one again.
 */
export const HISTORY_MESSAGE = object({
  type: literal("history"),
  id: REQUEST_ID,
  board: BOARD,
  step: oneOf(HISTORY_STEPS),
});

/**
 * Undo or redo the writer's last change on a board.
 */
export type HistoryMessage = Infer<typeof HISTORY_MESSAGE>;

/**
 * Take a lock on blocks, at least one: all of them or none.
 */
export const LOCK_MESSAGE = object({
  type: literal("lock"),
  id: REQUEST_ID,
  board: BOARD,
  blocks: list(ITEM_ID, { max: MAX_LOCK_BLOCKS, min: 1, unique: true }),
  kind: oneOf(LOCK_KINDS),
});

/**
 * Take a lock on blocks.
 */
export type LockMessage = Infer<typeof LOCK_MESSAGE>;

/**
 * Release this writer's locks on blocks.
 */
export const UNLOCK_MESSAGE = object({
  type: literal("unlock"),
  id: REQUEST_ID,
  board: BOARD,
  blocks: BLOCK_IDS,
});

/**
 * Release this writer's locks on blocks.
 */
export type UnlockMessage = Infer<typeof UNLOCK_MESSAGE>;

/**
 * A person breaks agents' locks on blocks.
 */
export const BREAK_MESSAGE = object({
  type: literal("break"),
  id: REQUEST_ID,
  board: BOARD,
  blocks: BLOCK_IDS,
});

/**
 * A person breaks agents' locks on blocks.
 */
export type BreakMessage = Infer<typeof BREAK_MESSAGE>;

/**
 * Begin editing one block, or end it (ADR-0187). Beginning takes the block's editing lock and
 * beginning again renews it, so an editor sends it every `EDITING_RENEW_MS` while the block is
 * open; ending releases it. Answers `done`, or `locked` naming who is editing it.
 */
export const EDIT_MESSAGE = object({
  type: literal("edit"),
  id: REQUEST_ID,
  board: BOARD,
  block: ITEM_ID,
  phase: oneOf(EDIT_PHASES),
});

/**
 * Begin or end editing one block.
 */
export type EditMessage = Infer<typeof EDIT_MESSAGE>;

/**
 * Read blocks from the committed state: the ones named, or every block with null. With
 * `contents`, a read of named blocks also answers everything their frames hold at any depth and
 * the connectors whose two ends are both among them: what a copy takes (ADR-0066). With
 * `comments`, the answer also carries the board's comment threads (ADR-0192). With
 * `relationships`, it also carries Mermaid text of the part of the board the query names
 * (ADR-0320, protocol 52). With a `transaction` (ADR-0413, protocol 57), it reads that run
 * transaction's working copy, so a run reads its own writes.
 */
export const READ_MESSAGE = object({
  type: literal("read"),
  id: REQUEST_ID,
  board: BOARD,
  blocks: nullable(BLOCK_IDS),
  contents: optional(boolean()),
  comments: optional(boolean()),
  relationships: optional(RELATIONSHIP_QUERY),
  transaction: optional(TRANSACTION_ID),
});

/**
 * Read blocks from the committed state.
 */
export type ReadMessage = Infer<typeof READ_MESSAGE>;

/**
 * Keep this writer's leases alive while it works without editing.
 */
export const RENEW_MESSAGE = object({ type: literal("renew"), id: REQUEST_ID });

/**
 * Keep this writer's leases alive.
 */
export type RenewMessage = Infer<typeof RENEW_MESSAGE>;

/**
 * Where the writer is pointing, or null when it left the board, what it has selected, and the
 * part of the board on its screen. No reply.
 */
export const PRESENCE_MESSAGE = object({
  type: literal("presence"),
  board: BOARD,
  cursor: nullable(CURSOR),
  selection: BLOCK_IDS,
  /**
   * The part of the board on its screen (#152); left out by a writer that has no screen, such
   * as an agent, and by a writer before protocol 23.
   */
  view: optional(WRITER_VIEW),
  /**
   * How many times it has asked everyone to come to its view (#151); left out until it first
   * does, and by a writer before protocol 24.
   */
  summon: optional(SUMMON_COUNT),
  /**
   * Who it is bringing to its view now (#184); left out while it brings no one, and by a writer
   * before protocol 37.
   */
  bring: optional(BRING),
  /**
   * The session it follows now (#184); left out while it follows no one, and by a writer before
   * protocol 40.
   */
  follows: optional(FOLLOWS),
  /**
   * The short message following its cursor now (#985); left out while it shows none, and by a
   * writer before protocol 42. The server refuses text that is empty, too long or hides
   * characters.
   */
  chat: optional(CHAT_TEXT),
  /**
   * The last emoji it floated from its cursor and how many it has sent (#984); left out until it
   * first does, and by a writer before protocol 43.
   */
  floating: optional(FLOATING),
  /**
   * The board timer it runs (#993); left out while it runs none, and by a writer before
   * protocol 48.
   */
  timer: optional(TIMER),
});

/**
 * Where the writer is pointing and what it has selected.
 */
export type PresenceMessage = Infer<typeof PRESENCE_MESSAGE>;

/**
 * Run a registered selection command (ADR-0101), such as `board.selection.set`, on this writer's
 * own selection: the board plans it against the committed state and the writer's presence, sends
 * the new selection out as that presence, and answers `selected`.
 */
export const SELECT_MESSAGE = object({
  type: literal("select"),
  id: REQUEST_ID,
  board: BOARD,
  command: text({ max: MAX_COMMAND_NAME, pattern: COMMAND_NAME_PATTERN }),
  input: unknownValue(),
});

/**
 * Run a selection command on this writer's own selection.
 */
export type SelectMessage = Infer<typeof SELECT_MESSAGE>;

/**
 * Ends a run transaction or looks at it (ADR-0413, protocol 57): `commit` applies every edit it
 * holds to the board as one change and one undo step, with `note`, all or nothing, and answers
 * `done` with the change; `preview` answers `done` with the `difference` it would make and keeps
 * it open; `drop` forgets it and answers `done`. A transaction that holds no edit commits as no
 * change.
 */
export const TRANSACTION_MESSAGE = object({
  type: literal("transaction"),
  id: REQUEST_ID,
  board: BOARD,
  transaction: TRANSACTION_ID,
  step: oneOf(TRANSACTION_STEPS),
  note: optional(nullable(text({ max: MAX_NOTE }))),
});

/**
 * Ends a run transaction or looks at it.
 */
export type TransactionMessage = Infer<typeof TRANSACTION_MESSAGE>;

/**
 * Every message a client may send.
 */
export type ClientMessage =
  | HelloMessage
  | SubscribeMessage
  | UnsubscribeMessage
  | CommandMessage
  | RunMessage
  | HistoryMessage
  | LockMessage
  | UnlockMessage
  | BreakMessage
  | EditMessage
  | ReadMessage
  | RenewMessage
  | PresenceMessage
  | SelectMessage
  | TransactionMessage;
