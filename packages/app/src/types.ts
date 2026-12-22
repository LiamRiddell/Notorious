/**
 * @module
 * The shapes the core sends the page, as the page reads them. Each is the shared model in
 * `@notorious/protocol`, typed from the schema the core's answers and events are read through,
 * so the page and the core cannot describe one shape two ways. Where a screen accepts less than
 * the core sends, `Lenient` names the fields it may go without. The board's blocks, connectors
 * and locks keep the canvas's own scene types, which the board screen draws from.
 */
import type { SceneBlock, SceneConnector, SceneLock } from "@notorious/canvas";
import type {
  ApprovalRequest as ProtocolApprovalRequest,
  AppSnapshotView,
  BLOCK_REMOVER,
  BoardBackgroundName,
  BoardSummaryView,
  CommentThread,
  HistoryDepth as ProtocolHistoryDepth,
  Layer,
  NOTE_RESULTS,
  PreferencesView,
  PresenceEntry as ProtocolPresenceEntry,
  RECENT_VAULT,
  REMOVAL_LISTING,
  StartView,
  Tag,
  TreeChangeView,
  TreeEntryView,
  UPDATE_STATUS,
  VAULT_HEALTH,
  VaultSnapshotView,
  VoteState,
  WHATS_NEW,
  WriteResultView,
} from "@notorious/protocol";
import type { InferReadonly } from "@notorious/validation";

/**
 * `Model` with the fields named in `Loose` left optional: what a screen accepts where the core
 * always sends the whole model, so a story, a test or a screen that has not heard a field yet
 * can leave it out and the screen falls back to its default.
 */
export type Lenient<Model, Loose extends keyof Model> =
  & Omit<Model, Loose>
  & Partial<Pick<Model, Loose>>;

/**
 * A project or a board in the vault's tree.
 */
export type TreeEntry = TreeEntryView;

/**
 * A vault the app has opened before.
 */
export type VaultRecord = Lenient<InferReadonly<typeof RECENT_VAULT>, "status">;

/**
 * The app as the core first describes it.
 */
export type AppSnapshot =
  & Lenient<
    Omit<AppSnapshotView, "recent" | "summaries" | "preferences" | "whatsNew">,
    Exclude<
      keyof AppSnapshotView,
      | "vault"
      | "entries"
      | "recent"
      | "defaultLocation"
      | "person"
      | "summaries"
      | "preferences"
      | "whatsNew"
    >
  >
  & {
    readonly recent: readonly VaultRecord[];
    readonly summaries?: Readonly<Record<string, BoardSummary>>;
    readonly preferences?: Preferences;
    readonly whatsNew?: WhatsNew | null;
  };

/**
 * The open vault as its topic first sends it: its tree, what each board holds, what was
 * deleted and can come back, whether it saves, and the boards agents work on.
 */
export type VaultState = VaultSnapshotView;

/**
 * A version's release notes, and whether they have not been shown yet.
 */
export type WhatsNew = Lenient<InferReadonly<typeof WHATS_NEW>, "unseen">;

/**
 * Where an update stands: none, ready to install on a restart, or failed.
 */
export type UpdateStatus = InferReadonly<typeof UPDATE_STATUS>;

/**
 * How the open vault is keeping.
 */
export type VaultHealth = InferReadonly<typeof VAULT_HEALTH>;

/**
 * This device's settings (S-SETTINGS).
 */
export type Preferences = Lenient<
  PreferencesView,
  | "close"
  | "singleKeys"
  | "exchangeRates"
  | "minimap"
  | "navigation"
  | "wheel"
  | "cursors"
  | "alignment"
  | "bringing"
  | "toolbar"
  | "grid"
  | "spelling"
  | "proximity"
  | "smartDrawing"
  | "linkPreviews"
  | "updates"
  | "language"
  | "motion"
  | "contrast"
  | "precise"
>;

/**
 * An agent asking to reach more (S-AGENT-ADD), or one whose request expired.
 */
export type ApprovalRequest = ProtocolApprovalRequest;

/**
 * A deleted project or board this device can put back.
 */
export type Removal = InferReadonly<typeof REMOVAL_LISTING>;

/**
 * What a board holds, as its card on the home shows it.
 */
export type BoardSummary = Lenient<BoardSummaryView, "tiles">;

/**
 * What a tree edit answers.
 */
export type TreeChange = TreeChangeView;

/**
 * Someone on a board, and where they point.
 */
export type PresenceEntry = ProtocolPresenceEntry;

/**
 * Someone on the board as the person's screen names them: their session, name and kind. The
 * people bar's own avatar names the person this way, and the presence plugin the one followed.
 */
export interface FollowedPeer {
  readonly session: string;
  readonly name: string;
  readonly kind: PresenceEntry["kind"];
}

/**
 * A whole board, as the page is first sent it.
 */
export interface BoardSnapshot {
  readonly board: string;
  readonly seq: number;
  readonly blocks: readonly SceneBlock[];
  readonly connectors: readonly SceneConnector[];
  readonly locks: readonly SceneLock[];
  readonly presence: readonly PresenceEntry[];
  readonly session: string;
  /**
   * The Solve results of the notes worked out so far; the rest arrive as events.
   */
  readonly results: readonly NoteResults[];
  /**
   * How many of the person's own changes can be undone and redone; an older core sends none.
   */
  readonly history?: HistoryDepth;
  /**
   * The board's start view (ADR-0088), or null for none; an older core sends none.
   */
  readonly startView?: StartView | null;
  /**
   * The board's background (#222, ADR-0254): a name, or null for the theme's own ground; an older
   * core sends none.
   */
  readonly background?: BoardBackgroundName | null;
  /**
   * The board's layers from the bottom up (ADR-0134); an older core sends none, which reads as
   * Default alone.
   */
  readonly layers?: readonly Layer[];
  /**
   * The board's open dot vote as the person sees it (#1010, ADR-0243), or null for none; an older
   * core sends none.
   */
  readonly vote?: VoteState | null;
  /**
   * The board's comment threads, oldest first (ADR-0192); an older core sends none.
   */
  readonly comments?: readonly CommentThread[];
  /**
   * How far the person has read each thread (#209); empty for an agent and from an older core.
   */
  readonly commentReads?: readonly {
    readonly thread: string;
    readonly message: string;
  }[];
  /**
   * The board's tags (ADR-0123), in name order; an older core sends none.
   */
  readonly tags?: readonly Tag[];
}

/**
 * How many of the person's own changes to a board can be undone and redone.
 */
export type HistoryDepth = ProtocolHistoryDepth;

/**
 * A note's Solve results, line by line.
 */
export type NoteResults = InferReadonly<typeof NOTE_RESULTS>;

/**
 * What changed on a board.
 */
export interface BoardPatch {
  readonly board: string;
  readonly seq: number;
  readonly blocks: readonly SceneBlock[];
  readonly removed: readonly string[];
  /**
   * Who removed each removed block, as the core names them.
   */
  readonly removedBy?: readonly BlockRemover[];
  /**
   * The blocks someone else (another person or an agent) changed, as the core names them
   * (ADR-0166); absent when none.
   */
  readonly changedByOthers?: readonly string[];
  /**
   * The blocks an agent changed, its undo and redo too, which the board flashes once (#1715);
   * absent when none.
   */
  readonly changedByAgents?: readonly string[];
  readonly connectors: readonly SceneConnector[];
  readonly disconnected: readonly string[];
  /**
   * The start view when the change set it, null when it cleared it; absent when unchanged.
   */
  readonly startView?: StartView | null;
  /**
   * The background when the change set it, null when it cleared it; absent when unchanged.
   */
  readonly background?: BoardBackgroundName | null;
  /**
   * The board's layers from the bottom up when the change altered them (ADR-0134); absent when
   * unchanged.
   */
  readonly layers?: readonly Layer[];
  /**
   * Every tag of the board when the change added, renamed, recolored or removed one (ADR-0123);
   * absent when none changed.
   */
  readonly tags?: readonly Tag[];
}

/**
 * Who removed a block: their name, or null when they are no longer on the board, and whether
 * it was the person's own session.
 */
export type BlockRemover = InferReadonly<typeof BLOCK_REMOVER>;

/**
 * What a write answers.
 */
export type WriteResult = WriteResultView;
