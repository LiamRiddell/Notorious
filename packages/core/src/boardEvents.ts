/**
 * @module
 * What a board's view tells the page: the patch a batch of changes makes, and the events about a
 * board (a patch, locks, presence, votes and a note's results). They are the shapes of the core's
 * messages to the page, apart from the view that makes them.
 */
import type { Block, Connector } from "@notorious/model";
import type {
  BoardBackgroundName,
  CommentReadPoints,
  CommentThread,
  Layer,
  LockDetails,
  PresenceEntry,
  StartView,
  Tag,
  VoteState,
} from "@notorious/protocol";
import type { NoteLine } from "@notorious/solve-engine";
import type { AgentStep, BlockRemover } from "./patchWriters.ts";

/**
 * A note's Solve results, line by line, and its Total when it has one (ADR-0163).
 */
export interface NoteResults {
  readonly block: string;
  readonly lines: readonly NoteLine[];
  readonly total?: string;
}

/**
 * What changed on a board since the last patch.
 */
export interface BoardPatch {
  readonly board: string;
  readonly seq: number;
  /**
   * Blocks added or changed, as they now are.
   */
  readonly blocks: readonly Block[];
  /**
   * Blocks removed.
   */
  readonly removed: readonly string[];
  /**
   * Who removed each removed block, in the order of `removed`, so an edit open on one can say
   * who took it away ("Sam removed this sticky").
   */
  readonly removedBy: readonly BlockRemover[];
  /**
   * The undo and redo steps agents took in the batch (#1738), for the person's toast; left out
   * when there were none.
   */
  readonly agentSteps?: readonly AgentStep[];
  /**
   * The blocks in `blocks` whose last change in the batch came from someone else: another person
   * or an agent, never the person's own sessions (ADR-0166), so the page can mark a collapsed
   * note changed while folded. Left out when there are none.
   */
  readonly changedByOthers?: readonly string[];
  /**
   * The blocks in `blocks` whose last change in the batch came from an agent (its ordinary edits
   * and its undo or redo), which the board flashes once (#1715); left out when there are none.
   */
  readonly changedByAgents?: readonly string[];
  readonly connectors: readonly Connector[];
  readonly disconnected: readonly string[];
  /**
   * The board's start view when the batch changed it, null when it was cleared; left out when
   * it did not change.
   */
  readonly startView?: StartView | null;
  /**
   * The board's background when the batch changed it, null when it was cleared; left out when it
   * did not change (#222, ADR-0254).
   */
  readonly background?: BoardBackgroundName | null;
  /**
   * Every tag of the board when the batch added, renamed, recolored or removed any (ADR-0123);
   * left out when none changed. The blocks carrying a changed tag come in `blocks`.
   */
  readonly tags?: readonly Tag[];
  /**
   * Every layer of the board when the batch added, changed or removed any (ADR-0134); left out
   * when none changed. No block is sent again for it: each block names its layer by id, and the
   * page reads the layers it names from these.
   */
  readonly layers?: readonly Layer[];
  /**
   * The comment threads the batch added or changed, whole (ADR-0192); left out when none did.
   */
  readonly comments?: readonly CommentThread[];
  /**
   * The ids of the comment threads the batch deleted; left out when none were.
   */
  readonly commentsRemoved?: readonly string[];
  /**
   * The person's read points, whole, when they changed (#209); left out when they did not.
   */
  readonly commentReads?: CommentReadPoints;
}

/**
 * Something the page is told about a board.
 */
export type BoardEvent =
  | { readonly type: "board.patch"; readonly patch: BoardPatch }
  | { readonly type: "board.locks"; readonly board: string; readonly locks: readonly LockDetails[] }
  | {
    readonly type: "board.presence";
    readonly board: string;
    readonly presence: readonly PresenceEntry[];
  }
  | { readonly type: "board.votes"; readonly board: string; readonly vote: VoteState | null }
  | { readonly type: "board.results"; readonly board: string; readonly results: NoteResults };
