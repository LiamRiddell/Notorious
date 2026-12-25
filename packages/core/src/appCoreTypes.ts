/**
 * @module
 *
 * The snapshot, events, limits, settings names and records the core works with.
 */
import { type CrashReport } from "./lastSession.ts";
import { InvalidOperationError, NotFoundError } from "@notorious/validation/errors";
import {
  type ActivityEntry,
  type BrandColor,
  type CLOSE_CHECK,
  type CommandCall,
  type ConnectionsBatch,
  type EncryptionView,
  type ExchangeRatesStatusView,
  type ImageRequest,
  type KeyStoreKind,
  type PenPresets,
  type PluginsView,
  type Retention,
  type StorageView,
  type StylePreset,
  type Template,
  type ThreadMessageView,
  type ThreadStateView,
  type ThreadSummaryView,
  type WriteResultView,
} from "@notorious/protocol";
import { type InferReadonly } from "@notorious/validation";
import { type VaultHealth } from "@notorious/vault";
import { type TreeEntry } from "@notorious/model";
import { type WindowsState } from "./windowPort.ts";
import { type AttachedVaultEvent } from "./attachedVault.ts";
import { type ReleaseNotes, type UpdateStatus } from "./whatsNew.ts";
import { type ReplayNotice } from "./replayService.ts";
import { type ContentWindowEvent } from "./contentViews.ts";
import { type BoardEvent } from "./boardView.ts";
import type { McpEndpoint } from "@notorious/mcp-gateway";
import { type CodeModeSnapshot } from "./codeModeWatch.ts";
import { type Preferences } from "./preferences.ts";
import coreConfig from "../deno.json" with { type: "json" };
import { type ApprovalRequest } from "./agentApprovals.ts";
import { type BoardSummary } from "./boardSummary.ts";
import { type ModelsSnapshot } from "./modelsPart.ts";
import { type RunProgressEvent } from "./runProgress.ts";
import { type RemovalListing } from "./removals.ts";
import { type RecentVault } from "./vaultStatus.ts";

/**
 * The app's version, from the core package's deno.json; every package and the desktop app
 * share one version.
 */
export const APP_VERSION: string = coreConfig.version;

/**
 * The app as the page first sees it.
 */
export interface AppSnapshot extends ModelsSnapshot, CodeModeSnapshot {
  readonly vault: {
    readonly id: string;
    readonly name: string;
    readonly path: string;
    /**
     * How long the vault keeps every change.
     */
    readonly retention: Retention;
    readonly railLayout: readonly string[] | null;
    /**
     * The vault's brand colors in their order, which every palette shows first (ADR-0182).
     */
    readonly brandColors: readonly BrandColor[];
    /**
     * The vault's templates by name, which every board of the vault can place (#228).
     */
    readonly templates: readonly Template[];
    /**
     * The vault's style presets by name, which More's Apply preset lists (ADR-0233).
     */
    readonly stylePresets: readonly StylePreset[];
    /**
     * The board the window last showed in this vault, or null for Home (`app.board.shown`).
     */
    readonly board: string | null;
    /**
     * The boards shown lately in this vault, newest first, at most twelve, each one the vault
     * still holds (ADR-0279).
     */
    readonly recentBoards: readonly string[];
  } | null;
  readonly entries: readonly TreeEntry[];
  readonly recent: readonly RecentVault[];
  /**
   * Where a new vault goes unless the person picks another place.
   */
  readonly defaultLocation: string;
  readonly person: string;
  /**
   * What each board of the open vault holds, by document id, as far as this device has seen.
   */
  readonly summaries: Readonly<Record<string, BoardSummary>>;
  /**
   * What was deleted from the open vault and can still come back, newest first.
   */
  readonly removed: readonly RemovalListing[];
  /**
   * Where agents connect over MCP, or null when this app is not serving agents.
   */
  readonly agentEndpoint: string | null;
  /**
   * True when the endpoint is open on a port other than its usual one because another program
   * holds that (ADR-0684): an agent set up earlier on the usual address needs this one.
   */
  readonly agentEndpointMoved: boolean;
  /**
   * True when Browse can show Windows' own folder dialog (ADR-0010); otherwise folders are typed.
   */
  readonly folderDialog: boolean;
  /**
   * Agents waiting for the person to let them reach more, or whose request expired (S-AGENT-ADD).
   */
  readonly approvals: readonly ApprovalRequest[];
  /**
   * This device's settings.
   */
  readonly preferences: Preferences;
  /**
   * The person's custom colors, newest first (#219).
   */
  readonly colors: readonly string[];
  /**
   * The pen's presets and its pressure switch, on this device (#1100).
   */
  readonly penPresets: PenPresets;
  /**
   * The exchange rates Solve converts with (ADR-0073).
   */
  readonly exchangeRates: ExchangeRatesStatusView;
  /**
   * The plugins in effect on this device (ADR-0357).
   */
  readonly plugins?: PluginsView;

  /**
   * Where their keys are kept (#1439): Settings says so when it is the interim file.
   */
  readonly keyStore: KeyStoreKind;
  /**
   * Whether those keys wait for the person's passphrase (#1462): only the encrypted file does.
   */
  readonly keysLocked?: boolean;
  /**
   * Whether the locked keys' file exists (#1538): false means the next passphrase makes it. Left
   * out while the keys are not locked.
   */
  readonly keysFileMade?: boolean;
  /**
   * The open vault's storage backends and how each stands (#1424), never with a credential or
   * the sync key; null with no vault open.
   */
  readonly storage: StorageView | null;
  /**
   * Whether the open vault's files are plain, being sealed or sealed, and how far sealing has got
   * (#1484), never with the key; null with no vault open.
   */
  readonly encryption: EncryptionView | null;
  /**
   * The app's version, as About shows it.
   */
  readonly version: string;
  /**
   * The vault being reopened as the app starts, by name, or null (S-LAUNCH).
   */
  readonly opening: string | null;
  /**
   * Whether the open vault's saves go through, and the files skipped as damaged.
   */
  readonly health: VaultHealth;
  /**
   * The last session, when it ended without a clean exit, or null.
   */
  readonly crash: CrashReport | null;
  /**
   * The boards an agent is working on now, by document id.
   */
  readonly working: readonly string[];
  /**
   * The release notes, and whether this version's have not been shown yet.
   */
  readonly whatsNew: (ReleaseNotes & { readonly unseen: boolean }) | null;
  /**
   * Where an update stands.
   */
  readonly update: UpdateStatus;
  /**
   * On a first run, the folder of a vault found where onboarding puts the first one, or null.
   */
  readonly lostVault: string | null;
  /**
   * Windows closed the window (Alt+F4, the taskbar) when quitting would lose something, so the
   * window that opens again asks the person first.
   */
  readonly closeAsked: boolean;
  /**
   * Whether the host can show a vault in a window of its own, and which vaults other windows
   * hold (#246, ADR-0269).
   */
  readonly windows: WindowsState;
}

/**
 * A vault's id, as the vault file writes it.
 */
export const VAULT_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * The most vaults other windows are reported to hold: the host allows sixteen windows (ADR-0256).
 */
export const MAX_WINDOW_VAULTS = 16;

/**
 * How many times a board is loaded from its vault's worker when the worker restarts while it
 * loads (#1234): a worker that keeps restarting is its supervisor's to stop, and the open is
 * refused by name.
 */
export const LOAD_ATTEMPTS = 3;

/**
 * How long a vault attached for an agent that only listed its boards stays attached, waiting
 * for the agent to connect to one, in milliseconds.
 */
export const AGENT_LINGER_MS = 60_000;

/**
 * The refusal of a decision on a thread while the vault's thread index is newer than this build
 * reads (ADR-0308).
 */
export const THREADS_NEWER =
  "This vault's threads were updated by a newer version of Notorious. Update the app to accept or discard their work.";

/**
 * The app state setting that holds when the running session started; it is cleared on a clean
 * exit, so finding it at start means the last session ended without one.
 */
export const SESSION_SETTING = "session.running";

/**
 * The app state setting holding the board the window last showed in a vault.
 */
export function shownBoardSetting(vault: string): string {
  // A setting key's parts start with a lower case letter, and a vault id with a digit.
  return `vault.shown.v${vault}`;
}

/**
 * The app state setting holding the version whose release notes were last shown.
 */
export const WHATS_NEW_SETTING = "whatsNew.seen";

/**
 * The name onboarding offers for the first vault, where a lost app data folder is looked for.
 */
export const FIRST_VAULT_NAME = "My vault";

/**
 * What closing the window now would cost: changes that can't be saved, and the agents that
 * hold locks on an open board, in the middle of a change.
 */
export type CloseCheck = InferReadonly<typeof CLOSE_CHECK>;

/**
 * The most agents a close check names.
 */
export const MAX_NAMED_AGENTS = 10;

/**
 * Something the page is told without asking. An event about one vault names it, since the core
 * holds several open at once and the page follows only the one it shows.
 */
export type AppEvent =
  | BoardEvent
  | ContentWindowEvent
  | AttachedVaultEvent
  | ReplayNotice
  | {
    readonly type: "vault.tree";
    readonly vault: string;
    readonly entries: readonly TreeEntry[];
  }
  | {
    readonly type: "vault.removed";
    readonly vault: string;
    readonly removed: readonly RemovalListing[];
  }
  | {
    readonly type: "board.reloaded";
    readonly board: string;
  }
  | {
    readonly type: "app.changed";
  }
  | {
    /**
     * The window now shows this vault; the host keeps track of which window holds which.
     */
    readonly type: "vault.shown";
    readonly id: string;
  }
  | {
    readonly type: "board.connections";
    readonly batch: ConnectionsBatch;
  }
  | {
    readonly type: "agent.approvals";
    readonly approvals: readonly ApprovalRequest[];
  }
  | ({ readonly type: "board.image.request" } & ImageRequest)
  | {
    readonly type: "export.progress";
    readonly written: number;
    readonly total: number;
  }
  | {
    /**
     * Whether the core has the system's folder window open to have a folder confirmed.
     */
    readonly type: "folder.waiting";
    readonly waiting: boolean;
  }
  | {
    readonly type: "vault.summary";
    readonly vault: string;
    readonly board: string;
    readonly summary: BoardSummary;
  }
  | { readonly type: "vault.preview"; readonly vault: string; readonly board: string }
  | {
    readonly type: "activity.added";
    readonly vault: string;
    readonly entries: readonly ActivityEntry[];
  }
  | {
    readonly type: "thread.message";
    readonly vault: string;
    readonly thread: string;
    readonly message: ThreadMessageView;
  }
  | RunProgressEvent;

/**
 * What the activity log answers: the entries a filter matched, the threads that changed the
 * board it names, and where each of those threads' work stands, in the same order.
 */
export interface ActivityListing {
  readonly entries: ActivityEntry[];
  readonly threads: string[];
  readonly states: ThreadStateView[];
}

/**
 * Why a discard leaves a board as it was when its plan was stale twice (ADR-0172).
 */
export const KEPT_CHANGING = "the board kept changing while this was taken back; discard it again";

/**
 * Why a restore leaves a board as it was when its plan was stale twice (ADR-0244).
 */
export const KEPT_CHANGING_RESTORE =
  "the board kept changing while it was restored; restore it again";

/**
 * Why an undo of an author's changes leaves a board as it was when its plan was stale twice
 * (ADR-0245).
 */
export const KEPT_CHANGING_UNDO = "the board kept changing while it was undone; undo it again";

/**
 * What a request the board's worker held when it failed and started again is refused with
 * (#1436): the edit may or may not have been kept, so the board is read before it is sent again.
 */
export const BOARD_WORKER_RESTARTED =
  "the board's worker started again before it answered; read the board before trying again";

/**
 * What a plan to change a board holds that running it needs: the commands, those to run after
 * them as a further change, and the note the change carries.
 */
export interface PlannedChange {
  readonly calls: readonly CommandCall[];
  readonly afterwards: readonly CommandCall[];
  readonly note: string;
}

/**
 * Why a discard leaves out a board the thread changed that is in Recently deleted (#826).
 */
export const IN_RECENTLY_DELETED =
  "that board is in Recently deleted; restore it to discard its part, or accept the thread";

/**
 * What the core asks of the agent endpoint's sessions: to end a revoked agent's (#841), and to
 * move those working in a thread the person decided to a new thread (ADR-0173).
 */
export type AgentSessions = Pick<McpEndpoint, "closeAgents" | "moveThread" | "setAgentMode">;

/**
 * Why a thread already decided is refused another decision, by its state.
 */
export const DECIDED: Readonly<Record<"accepted" | "discarded", string>> = Object.freeze({
  accepted: "this thread's work was accepted, so it stays as it is",
  discarded: "this thread's work was already discarded",
});

/**
 * Where a thread of the vault's index stands, as the Core API answers it.
 */
export function stateOf(summary: ThreadSummaryView): ThreadStateView {
  return { thread: summary.id, state: summary.state, stateAt: summary.stateAt };
}

/**
 * A message to post to a thread (ADR-0056): the thread, what it says, whether it is the
 * request that started the thread, and who posts it.
 */
export interface ThreadPost {
  readonly thread: string;
  readonly text: string;
  readonly kind: ThreadMessageView["kind"];
  readonly author: ThreadMessageView["author"];
}

/**
 * What a write on a board answers: the Core API's `WRITE_RESULT`.
 */
export type WriteResult = WriteResultView;

/**
 * The refusal of a board the core does not hold for the request, with `message` saying which.
 */
export function boardMissing(message: string): NotFoundError {
  return new NotFoundError({ code: "core.board-missing", message, context: { what: "board" } });
}

/**
 * The refusal of a request for a vault that is not open, with `message` saying which.
 */
export function vaultClosed(message: string): InvalidOperationError {
  return new InvalidOperationError({ code: "core.vault-closed", message });
}

/**
 * The refusal of a point a board cannot list the changes since (ADR-0712): `unknown` for one the
 * board does not hold, `older` for one from before the full history a thinned board keeps.
 */
export function pointNotHeld(reason: "unknown" | "older"): InvalidOperationError {
  return new InvalidOperationError({
    code: "core.point-not-held",
    message: reason === "unknown"
      ? "This board doesn't hold that point."
      : "This point is older than the full history this board keeps.",
    context: { reason },
  });
}

/**
 * The setting that holds this device's replica id.
 */
export const REPLICA_SETTING = "device.replica";
