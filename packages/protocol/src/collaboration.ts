/**
 * @module
 * The collaboration protocol: the messages between the collaboration server and its clients
 * (the canvas, and every agent through the MCP gateway), set out in
 * docs/architecture/collaboration-protocol.md. Every message is a plain, structured-clone
 * value, so it crosses a MessagePort between threads unchanged; board changes travel as Loro
 * update bytes.
 */
/**
 * The version of the collaboration protocol. Bumped on any breaking change: 2 brought block
 * styles (the `style` edit, a block's `style` and the `bad_style` refusal, ADR-0056), and with
 * them copies (a read's `contents`, a write's `created` and the `newer_fragment` refusal,
 * ADR-0066) and the stacking order (the `z` edit, a block's and a connector's `z`, and the
 * `bad_z` refusal, ADR-0070). 3 brought board links (ADR-0072): the `boardLink` kind, a block's
 * `target`, the `target` edit, and the `bad_block` and `self_link` refusals; and, unreleased with
 * it, lock changes sent as what changed rather than every lock (#458). 4 brought the stored lock
 * (ADR-0071): the `lock` edit, a block's `locked` and `lockedBy`, and the `locked_block` refusal;
 * and, unreleased with it, the `conflict` refusal of an undo others have changed everything of
 * (#475). 5 brought shapes (ADR-0082): the `shape` kind and the `shape` style field, which names
 * its outline. 6 brought text blocks (ADR-0079): the `textBlock` kind, the `widthMode` style
 * field and type sizes from 1 to 1,000. 7 brought connector ends (ADR-0083): a connector's
 * `fromAnchor` and `toAnchor`, and the `reconnect` edit. 8 brought frame formats (ADR-0090): a
 * frame's `preset`, `contentHidden` and `clip`, and the `format` edit. 9 brought free ends
 * (ADR-0089): a connector's `from` or `to` may be a point on the board, and `reconnect` may move
 * an end to one. 10 brought selection commands (ADR-0101): the `select` request, which runs a
 * selection command on the writer's own selection, and its `selected` answer. 11 brought connector
 * styles (ADR-0100): a connector's `style`, the `line` and `reverse` edits. 12 brought rotation
 * (ADR-0104): a block's `rotation` on `add` and in every read, and the `rotate` edit. 13 brought
 * strokes (ADR-0106): the `stroke` kind, its `points` on `add` and in every read, and the `pen`
 * style field.
 * 14 brought line shapes (ADR-0110): a connector's `style.shape` on `connect`, in every read and
 * in a `line` edit.
 * 15 brought sticky shapes (#116, ADR-0116): a sticky's `style.stickyShape`, square or rectangle,
 * in a `style` edit and in every read.
 * 16 brought images (ADR-0117): the `image` kind and its `image`, the vault blob holding the
 * picture and its size in pixels, on `add` and in every read.
 * 17 brought rich text (#170, ADR-0121): a block's `marks` and `lines` on `add`, on `insert` and
 * in every read, and the `mark` and `list` edits.
 * 18 brought block links (#226, ADR-0119): a block's `href`, a web page, an email address or a
 * block link, on `add`, in every read and in the `link` edit.
 * 19 brought tags (#231, ADR-0123): the `tag`, `tagRemove` and `blockTag` edits, a block's `tags`
 * on `add` and in every read, and the board's tags in a read's answer.
 * 20 brought groups (#188, ADR-0126): the `group` kind, whose members name it as their `parent`,
 * on `add` and in every read.
 * 21 brought layers (#135, ADR-0134): the `layer`, `layerRemove` and `blockLayer` edits, a block's
 * `layer` on `add` and in every read, and the board's layers in a read's answer.
 * 22 brought folds (#550, ADR-0139): a block's `folded` on `add` and in every read, and the
 * `fold` edit.
 * 23 brought views (#152, ADR-0150): a writer's `view`, the part of the board on its screen, in
 * `presence` and in each presence entry, left out by a writer with no screen.
 * 24 brought summons (#151, ADR-0153): a writer's `summon`, how many times it has asked everyone
 * to come to its view, in `presence` and in each presence entry.
 * 25 brought planned runs (#828, ADR-0172): a run's `plannedAt`, the change its commands were
 * planned at, the `stale` refusal of a run whose blocks changed after it, and that refusal's
 * `seq`.
 * 26 brought editing leases (#143, ADR-0187): the `edit` request, which begins or ends a writer's
 * editing lock on one block, and the lock of a writer whose connection closed lapsing after
 * `EDITING_LEASE_MS` instead of ending at once.
 * 27 brought reactions (#232, ADR-0184): the `react` edit, whose author the server stamps from the
 * session, and a block's `reactions` in every read.
 * 28 brought connector labels (ADR-0176): a connector's `labels` on `connect` and in every read,
 * and the `label` edit.
 * 29 brought sticky authors (#206, ADR-0185): a sticky's `style.showAuthor` in a `style` edit and
 * in every read, and its `author`, the writer who last changed its text, stamped by the server,
 * in every read and never in an edit.
 * 30 brought comments (#208, ADR-0192): the `comment`, `commentReply`, `commentEdit`,
 * `commentMessageRemove`, `commentRemove`, `commentMove` and `commentRestore` edits, and the
 * board's comment threads in a read's answer and in a snapshot and its patches.
 * 31 brought resolving and read state (#209, ADR-0188): the `commentResolve`, `commentRead`,
 * `commentUnread` and `commentReadAll` edits, a thread's `resolved` in every read, and the
 * person's own `commentReads` in a snapshot and its patches.
 * 32 brought frame order (#139, ADR-0205): a frame's `frameOrder` on `create` and in every read,
 * and the `frameOrder` edit.
 * 33 brought carried reactions (#894, ADR-0184): an `add` edit's `reactions` and `reactionsOf`,
 * which a copy sends so a duplicate or a paste keeps the reactions of the block it was made from.
 * 34 brought connector waypoints (#102, #529, ADR-0198): a connector's `waypoints` on `connect` and
 * in every read, and the `waypoints` edit that replaces them whole.
 * 35 brought agent mentions (#208, ADR-0192 addendum): the `mentioned` server message, sent to an
 * agent connection when a comment or a reply mentions the agent by name.
 * 36 brought block stamps (#227, ADR-0226): a block's `created` and `edited`, the writer and the
 * server's time of the change that made it and the one that last changed it, in every read and
 * never in an edit.
 * 37 brought bringing (#184, ADR-0227): a writer's `bring`, who it is bringing to its view (everyone,
 * or named sessions), in `presence` and in each presence entry while it does; a person addressed
 * follows the writer if they allow it.
 * 38 brought kind conversion (#173, ADR-0225): the `convert` edit, which changes a sticky, a text
 * block or a note into another of the three, keeping its id, place, frame and connectors.
 * 39 brought label sizes and colors (#108, ADR-0211): a label's `size` and `color` on the `label`
 * edit, on `connect` and in every read.
 * 40 brought follows (#184, ADR-0227): a writer's `follows`, the session whose view it follows, in
 * `presence` and in each presence entry while it follows someone, so the one followed can count
 * who has come.
 * 41 brought dot voting (#1010, ADR-0243): a block's `votes`, the dots it received in the last
 * vote, in every read and never in an edit.
 * 42 brought cursor chat (#985, ADR-0238): a writer's `chat`, a short message shown next to its
 * cursor for a few seconds, in `presence` and in each presence entry while it shows; never stored
 * in the board.
 * 43 brought floating emoji (#984, ADR-0237): a writer's `floating`, the last emoji it floated from
 * its cursor and a count that rises with each one, in `presence` and in each presence entry; live
 * only.
 * 44 brought the dot vote's state (#1010, ADR-0243): the `votes` server message, an open vote as one
 * writer sees it (its own dots only), sent when the vote changes and when a writer subscribes.
 * 45 brought image crops (#180, ADR-0124): an image's `image.crop` on `add` and in every read, and
 * the `picture` edit, which replaces or crops an image's picture.
 * 46 brought link cards (#181, ADR-0120): the `linkCard` kind, a card standing for the web page
 * or email address its `href` holds, which it needs on `add` and never loses.
 * 47 brought flips (#163, ADR-0218): a block's `flipX` and `flipY` on `add` and in every read, and
 * the `flip` edit.
 * 48 brought board timers (#993, ADR-0240): a writer's `timer` (`left`, `length`, `paused`) in
 * `presence` and in each presence entry while it runs one; each receiver counts it down on its
 * own clock.
 * 49 brought board backgrounds (#222, ADR-0254): the `background` edit, which sets the board's
 * background to one of eleven names or clears it, and `background` in a board's snapshot and
 * patches.
 * 50 brought link views (#182, ADR-0270): a link card's `style.linkView`, `card` or `embed`, in a
 * `style` edit, on `add` and in every read.
 * 51 brought connector locks (#1099, ADR-0300): `locked` and `lockedBy` on a connector in every
 * read, and `item` on the `lock` edit, `connector` for a line.
 * 52 brought relationship context (#1270, #1274, ADR-0320): an optional `relationships` query on
 * `read` and the `relationships` it answers on `blocks`.
 * 53 brought stamps (#1310, ADR-0330): the `stamp` kind, a mark from a fixed set placed anywhere
 * on the board, and its `style.stamp` on `add`, in a `style` edit and in every read.
 * 54 brought tables (#1250, ADR-0331): the `table` kind, its `table` (typed columns, rows with
 * their cells and files, and its view) on `add` and in every read, and the `tableEdit` edit, which
 * changes one column, row, cell, view or row's files.
 * 55 brought Mermaid diagrams (#1263, ADR-0334): the `mermaid` kind, whose text is the Mermaid
 * source of the diagram it draws, on `add`, in a text edit and in every read.
 * 56 brought find and replace (#1252, ADR-0338): `replaced` (how many times, in how many items,
 * and how many were left alone) and `skipped` (each item left alone, with why and who holds it) on
 * `done`, the answer to a `board.text.replace` run.
 * 66 brought the host's grouped connection (#2661, ADR-0505): an optional `grouped` on `hello`,
 * which the core says on a connection of its own that writes as an agent, so the board takes the
 * `link` of its run as it takes a person's. No agent's own connection can say it.
 * 67 brought the holder (#2729 review, ADR-0505): an optional `holder` on `hello`, with `grouped`,
 * naming the session of the same agent the connection writes for, so the editing locks that
 * session holds count as this connection's own. Only a grouped hello may carry it, and the server
 * refuses one that names no connected agent of the same name.
 */
export const COLLABORATION_PROTOCOL_VERSION = FORMAT_VERSIONS.protocol;

/**
 * How long an editing lock lasts without being renewed, in milliseconds. It also ends this long
 * after its holder's connection closed (docs/architecture/collaboration.md, Locks).
 */
export const EDITING_LEASE_MS = 5_000;

/**
 * How often an editor renews its lock while a block is open, in milliseconds: well inside
 * `EDITING_LEASE_MS`, so one renewal lost on the way never lets the lease lapse.
 */
export const EDITING_RENEW_MS = 2_000;

/**
 * The two halves of an editing lease: a writer begins editing a block (and renews by beginning
 * again), and ends it.
 */
export const EDIT_PHASES = ["begin", "end"] as const;
/**
 * One half of an editing lease.
 */
export type EditLeasePhase = (typeof EDIT_PHASES)[number];

/**
 * The messages a client sends and their parts, described as schemas in
 * collaborationMessages.ts and typed from them.
 */
export type {
  BlockSpecification,
  BoardOperation,
  BreakMessage,
  ClientMessage,
  CommandCall,
  CommandMessage,
  Cursor,
  EditMessage,
  HelloMessage,
  HistoryMessage,
  LockMessage,
  PresenceMessage,
  ReadMessage,
  RenewMessage,
  RunMessage,
  SelectMessage,
  SubscribeMessage,
  TransactionMessage,
  UnlockMessage,
  UnsubscribeMessage,
  Writer,
} from "./collaborationMessages.ts";

/**
 * A board's start view (ADR-0088): the board rectangle a first visit shows.
 */
export type { StartView } from "./collaborationMessages.ts";

import type { BoardOperation } from "./collaborationMessages.ts";
import { FORMAT_VERSIONS } from "./versions.ts";

/**
 * An edit of the board's comments (ADR-0192).
 */
export type CommentOperation = Extract<
  BoardOperation,
  {
    action:
      | "comment"
      | "commentReply"
      | "commentEdit"
      | "commentMessageRemove"
      | "commentRemove"
      | "commentMove"
      | "commentRestore"
      | "commentResolve"
      | "commentRead"
      | "commentUnread"
      | "commentReadAll";
  }
>;

/**
 * Whether an edit changes the board's comments, which name no block and are never refused by a
 * lock (ADR-0192).
 */
export function isCommentOperation(operation: BoardOperation): operation is CommentOperation {
  return operation.action.startsWith("comment");
}

/**
 * The kinds of block a board holds, by the name they travel under. This is the one list of
 * kind names: the model's definitions, the canvas's drawings and the app's views each keep a
 * table typed over it, so a kind missing from any of them fails to compile. Adding a name is a
 * protocol and board format change (docs/architecture/block-modules.md).
 */
export const BLOCK_KINDS = Object.freeze(
  [
    "note",
    "sticky",
    "frame",
    "boardLink",
    "shape",
    "textBlock",
    "stroke",
    "image",
    "group",
    "linkCard",
    "stamp",
    "table",
    "mermaid",
  ] as const,
);
/**
 * A block's kind.
 */
export type BlockKind = (typeof BLOCK_KINDS)[number];

/**
 * Who is writing: a person at the app, or an agent through MCP.
 */
export const WRITER_KINDS = ["person", "agent"] as const;
/**
 * A writer's kind.
 */
export type WriterKind = (typeof WRITER_KINDS)[number];

/**
 * How a lock was taken (docs/architecture/collaboration.md, Locks).
 */
export const LOCK_KINDS = ["editing", "held"] as const;
/**
 * A lock's kind.
 */
export type LockKind = (typeof LOCK_KINDS)[number];

/**
 * Why a request was refused. Each refusal also carries a message a person can read.
 */
export const REFUSAL_CODES = [
  /**
   * The client has not said hello yet, or said it twice.
   */
  "not_ready",
  /**
   * The client named a board it has not subscribed to.
   */
  "not_subscribed",
  /**
   * No such board is open on this server.
   */
  "no_board",
  /**
   * Another writer holds a lock on something the request changes.
   */
  "locked",
  /**
   * The writer may not do this (a person's lock is not broken by another person).
   */
  "not_allowed",
  /**
   * The block is of a plugin this build runs below the vault's floor: the device must update
   * before it changes it (ADR-0408 §2).
   */
  "update_required",
  /**
   * The block's content document has not synced to this device yet: it is read and written once
   * it arrives, and nothing is created for it meanwhile (ADR-0404 §2).
   */
  "arriving",
  /**
   * The request names a block or connector that does not exist.
   */
  "missing",
  /**
   * The request adds a block or connector whose id is taken.
   */
  "exists",
  /**
   * A value is out of range, of the wrong kind, or breaks a rule of the board.
   */
  "invalid",
  /**
   * The request is larger than the server takes in one message.
   */
  "too_large",
  /**
   * A style the block's kind does not take: a field it has no use for, or a value outside the
   * ones it allows (a sticky's fill outside its sixteen colors). The message names the field and
   * what it allows.
   */
  "bad_style",
  /**
   * A stacking key that is not one: empty, longer than 64 characters, or holding a character
   * outside 0-9, A-Z and a-z (#187). The message names the field.
   */
  "bad_z",
  /**
   * A block field its kind does not take, or a value that is not one: a board link's `target`
   * that is not a vault document id, a board link with no target, or a target on a kind that
   * links to no board (ADR-0072). The message names the field.
   */
  "bad_block",
  /**
   * A board link pointed at the board it is on (ADR-0072). Only a paste may carry such a card.
   */
  "self_link",
  /**
   * The edit changes a block someone locked in place (#132, ADR-0071): its position, size, text,
   * title, style, frame, stacking or existence. The message names who locked it; unlocking it
   * with `board.block.unlock` comes first. Not `locked`, which is a hold someone has on a block
   * for a moment and ends by itself.
   */
  "locked_block",
  /**
   * A board fragment from a newer Notorious than this one, which this build cannot paste
   * (ADR-0066). The message tells a person to update.
   */
  "newer_fragment",
  /**
   * A board fragment from a Notorious before vault format 3 (ADR-0404 §1), whose version numbers
   * this build's started again from, so it cannot be read. The message tells a person to copy it
   * again from a board this build opened.
   */
  "older_fragment",
  /**
   * An undo or redo that others' changes since have left nothing to apply (#475): every field it
   * would set back has been changed by someone else, or so much has been typed in its text since
   * that it can no longer be placed. The step is dropped, so the one before it can still be
   * undone.
   */
  "conflict",
  /**
   * A run planned at a change (`plannedAt`) changes a block someone changed after it (#828,
   * ADR-0172): the plan was made from a board that no longer is. The refusal's `seq` is the
   * board's latest change; the writer waits for it and plans again.
   */
  "stale",
  /**
   * The writer is sending faster than its budget.
   */
  "rate_limited",
  /**
   * An agent's write would take it past its write budget (#1755, ADR-0440): the bytes one
   * conversation may add, the bytes every agent together may add to the vault, or the bytes one
   * agent key may add in a minute. Nothing was applied; for the minute's rate, `retryAfter` says
   * how long to wait. A person is never limited.
   */
  "budget_exceeded",
  /**
   * The protocol versions differ.
   */
  "version",
] as const;
/**
 * One reason for a refusal.
 */
export type RefusalCode = (typeof REFUSAL_CODES)[number];

/**
 * Block and connector ids: letters, digits, `_` and `-`, 1 to 64 characters.
 */
export const ITEM_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
/**
 * Board ids are the vault's 26-character document ids.
 */
export const BOARD_ID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;
/**
 * Thread ids: letters, digits, `_` and `-`, 1 to 64 characters. A thread is one piece of
 * work, such as an agent's session, and may span boards (docs/architecture/core.md).
 */
export const THREAD_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
/**
 * Session ids are given by the server.
 */
export const SESSION_ID_PATTERN = /^s[0-9]{1,15}$/;

/**
 * Edit group ids, which name the edit session a `run` belongs to: letters, digits and `-`, 1 to
 * 64 characters. No `_`, so a prototype word such as `__proto__` is never one.
 */
export const EDIT_GROUP_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

/**
 * The start of a gesture's edit group id (rule U1 of the interaction model, ADR-0417): every
 * change a gesture sends under one such group, whatever it edits, is one undo step, so a drop
 * that also draws the connectors Connect blocks brought close adds undoes whole on one Ctrl+Z.
 */
export const GESTURE_GROUP_PREFIX = "gesture-";

/**
 * Command names: lowercase words joined by dots, such as `board.block.move`, with
 * underscores inside a part that needs two words.
 */
export const COMMAND_NAME_PATTERN = /^[a-z]+(?:_[a-z]+)*(?:\.[a-z]+(?:_[a-z]+)*)+$/;

/**
 * The longest command name.
 */
export const MAX_COMMAND_NAME = 64;

/**
 * The most edits one raw `command` message carries.
 */
export const MAX_OPERATIONS = 500;
/**
 * The most edits one run makes across all of its commands, and the most commands it carries:
 * 30,000, three for each block of a whole 10,000-block selection, so a drag, a nudge, a delete or
 * a resize of every block (a move, a size and a type size each) lands as one change and one undo
 * step, as `board.block.style` restyles them (#1324, ADR-0112).
 */
export const MAX_RUN_OPERATIONS = 60 * MAX_OPERATIONS;
/**
 * The most blocks one lock request or selection names.
 */
export const MAX_LOCK_BLOCKS = 1_000;
/**
 * The longest text one edit inserts. Larger text is sent as several edits.
 */
export const MAX_OPERATION_TEXT = 100_000;
/**
 * The longest writer name.
 */
export const MAX_NAME = 80;

/**
 * The longest note of intent a command carries.
 */
export const MAX_NOTE = 500;

/**
 * The longest message a refusal carries.
 */
export const MAX_REFUSAL_MESSAGE = 2_000;
/**
 * The largest board state or change batch one message carries.
 */
export const MAX_UPDATE_BYTES = 256 * 1024 * 1024;
/**
 * The most blocks one read returns.
 */
export const MAX_READ_BLOCKS = 100_000;

/**
 * The names of the edits, one for each `action` the protocol's `BOARD_OPERATION` reads
 * (`collaborationMessages.ts`); `boardOperationNames.test.ts` holds the two to each other.
 */
export const BOARD_OPERATION_NAMES = [
  "add",
  "move",
  "resize",
  "title",
  "collapse",
  "parent",
  "insert",
  "delete",
  "remove",
  "connect",
  "disconnect",
  "reconnect",
  "line",
  "label",
  "waypoints",
  "reverse",
  "style",
  "z",
  "lock",
  "format",
  "startView",
  "background",
  "rotate",
  "flip",
  "mark",
  "list",
  "link",
  "target",
  "tag",
  "tagRemove",
  "blockTag",
  "layer",
  "layerRemove",
  "blockLayer",
  "fold",
  "comment",
  "commentReply",
  "commentEdit",
  "commentMessageRemove",
  "commentRemove",
  "commentMove",
  "commentRestore",
  "commentResolve",
  "commentRead",
  "commentUnread",
  "commentReadAll",
  "react",
  "picture",
  "point",
  "frameOrder",
  "convert",
  "tableEdit",
] as const;

/**
 * Which way a `history` request goes.
 */
export const HISTORY_STEPS = ["undo", "redo"] as const;

/**
 * One way through a writer's history.
 */
export type HistoryStep = (typeof HISTORY_STEPS)[number];

/**
 * Run transaction ids (ADR-0413, protocol 57), which name the transaction a Code Mode run's
 * `run` and `read` requests belong to: letters, digits and `-`, 1 to 64 characters. No `_`, so a
 * prototype word such as `__proto__` is never one.
 */
export const TRANSACTION_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

/**
 * How a run transaction ends, or is looked at: committed as one change, answered as the
 * difference it would make, or dropped.
 */
export const TRANSACTION_STEPS = ["commit", "preview", "drop"] as const;

/**
 * One way a run transaction ends or is looked at.
 */
export type TransactionStep = (typeof TRANSACTION_STEPS)[number];

// Server to client: the messages are described as schemas in serverMessages.ts and typed from
// them.
export type {
  BlocksMessage,
  BlockView,
  ChangesMessage,
  Commit,
  ConnectorView,
  Difference,
  DoneMessage,
  HistoryDepth,
  LockDetails,
  LocksMessage,
  MentionedMessage,
  Peer,
  PresenceEntry,
  PresenceUpdate,
  RefusedMessage,
  SelectedMessage,
  ServerMessage,
  SubscribedMessage,
  WelcomeMessage,
} from "./serverMessages.ts";

/**
 * Sent after a closed board's last batch of changes on the port to the vault worker, so the
 * vault worker knows every change is in before it saves and lets the board go.
 */
export const BOARD_END = "board.end";
