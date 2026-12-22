/**
 * @module
 *
 * The keys, problems, errors and records the board works with.
 */
import { ArgumentError } from "@notorious/validation/errors";
import {
  type ConnectorAnchor,
  type ConnectorLabel,
  type ConnectorStyle,
  type ConnectorTarget,
  type FramePreset,
  type LockOwner,
  type Waypoint,
} from "@notorious/protocol";

/**
 * The key of the board's start view in its `meta` map (ADR-0088).
 */
export const START_VIEW_KEY = "startView";

/**
 * The key of the board's background in its `meta` map (#222, ADR-0254).
 */
export const BACKGROUND_KEY = "background";

/**
 * Why a board edit was refused.
 */
export type BoardProblem =
  | "bad_id"
  | "bad_kind"
  | "bad_number"
  | "bad_text"
  | "exists"
  | "missing"
  | "bad_parent"
  | "bad_style"
  | "bad_z"
  | "bad_block"
  | "bad_connector"
  | "locked_block"
  | "bad_layer"
  | "bad_comment"
  | "not_author";

/**
 * The most unsynced comment messages `unsyncedMessages` names.
 */
export const MAX_UNSYNCED_MESSAGES = 10_000;

/**
 * A board edit that was refused, with the reason.
 */
export class BoardError extends ArgumentError {
  readonly problem: BoardProblem;

  constructor(problem: BoardProblem, message: string, options: { readonly cause?: unknown } = {}) {
    super({ code: "board.edit-refused", message, context: { problem }, cause: options.cause });
    this.name = "BoardError";
    this.problem = problem;
  }
}

/**
 * A connector between two blocks, or with an end free at a point on the board (ADR-0089).
 */
export interface Connector {
  readonly id: string;
  /**
   * The block each end attaches to, or the point on the board where a free end lies.
   */
  readonly from: ConnectorTarget;
  readonly to: ConnectorTarget;
  /**
   * The text of its first label along the line, or `""` with none: what reads answered before
   * labels had places.
   */
  readonly label: string;
  /**
   * Its labels in order along the line (ADR-0176), left out when it has none.
   */
  readonly labels?: ConnectorLabel[];
  /**
   * The points its line bends through, in order from its `from` end to its `to` end (ADR-0198),
   * left out when it has none.
   */
  readonly waypoints?: Waypoint[];
  /**
   * Its stacking key in the upper band (#187), or `""` when it has none or a malformed one.
   */
  readonly z: string;
  /**
   * Where each end attaches to its block (ADR-0083): `auto` for one that holds no anchor or one
   * this build cannot read, and for a free end.
   */
  readonly fromAnchor: ConnectorAnchor;
  readonly toAnchor: ConnectorAnchor;
  /**
   * How it is drawn (ADR-0100): the style fields it sets, each left out reading as its default;
   * left out when it sets none.
   */
  readonly style?: ConnectorStyle;
  /**
   * Whether it is locked in place (#1099, ADR-0300), left out when it is not: a locked line keeps
   * its ends, bends, labels, style, stacking and existence until someone unlocks it.
   */
  readonly locked?: true;
  /**
   * Who locked it, a person or an agent, left out when it is not locked or the stored owner
   * cannot be read.
   */
  readonly lockedBy?: LockOwner;
}

/**
 * Where a new connector's ends attach, an end left out attaching `auto`, and how it is drawn
 * (ADR-0100), checked by the board.
 */
export interface ConnectorAnchors {
  readonly fromAnchor?: ConnectorAnchor;
  readonly toAnchor?: ConnectorAnchor;
  readonly style?: unknown;
  /**
   * Its labels along the line (ADR-0176), checked by the board; not with a `label` string.
   */
  readonly labels?: unknown;
  /**
   * The points its line bends through (ADR-0198), checked by the board.
   */
  readonly waypoints?: unknown;
}

/**
 * The fields of a block that one edit sets whole: its place, its size, its title, whether it is
 * folded, its frame, a board link's target, a frame's preset, hidden content and clipping, how
 * far it is turned, and whether it is mirrored either way (ADR-0218). What `Board.fieldOf` reads.
 */
export const BLOCK_FIELDS = Object.freeze(
  [
    "x",
    "y",
    "w",
    "h",
    "title",
    "collapsed",
    "parent",
    "target",
    "preset",
    "contentHidden",
    "clip",
    "rotation",
    "flipX",
    "flipY",
    "href",
    "folded",
    "frameOrder",
  ] as const,
);

/**
 * One of `BLOCK_FIELDS`.
 */
export type BlockField = (typeof BLOCK_FIELDS)[number];

/**
 * Whether a block is locked in place and who locked it (#132), as `Board.lockOf` reads it.
 */
export interface BlockLock {
  readonly locked: boolean;
  readonly by: LockOwner | null;
}

/**
 * An unlocked block's lock, shared.
 */
export const UNLOCKED: BlockLock = Object.freeze({ locked: false, by: null });

/**
 * A frame's preset, hidden content and clipping, as one edit sets some of them (ADR-0090): a field
 * left out stays as it is.
 */
export interface FrameOptions {
  readonly preset?: FramePreset;
  readonly contentHidden?: boolean;
  readonly clip?: boolean;
}

/**
 * A block's flip flags as checked: each true or false, or left out to stay as it is.
 */
export interface FlipFlags {
  readonly flipX?: boolean;
  readonly flipY?: boolean;
}

/**
 * A pass of `Board.readAhead`: the ids of the blocks to read, how many it has read, and whether it
 * has checked for the fold records and prepared to place an import in a block.
 */
export interface ReadAheadPass {
  readonly ids: readonly string[];
  at: number;
  foldsRead: boolean;
  placed: boolean;
}
