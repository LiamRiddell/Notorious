/**
 * @module
 *
 * The core's fields and its constructor, with no behavior of its own.
 */
import { type CollaborationClient } from "@notorious/collaboration-server";
import { type CrashReport } from "./lastSession.ts";
import { type CommandRegistry, createPluginRegistry } from "@notorious/commands";
import { type UnsavedChanges } from "@notorious/vault";
import { type SolvePool } from "@notorious/solve-engine";
import { ExchangeRatesKeeper } from "./exchangeRates.ts";
import { EmbedPreviews, FolderEmbedStore, MemoryEmbedStore } from "./embedPreviews.ts";
import * as links from "./linkPreviews.ts";
import { NO_WINDOWS_STATE, type WindowsState } from "./windowPort.ts";
import { NO_RENDERS } from "./renderPort.ts";
import { RenderHost } from "./renderHost.ts";
import { PreviewPainter, type PreviewPainterPorts } from "./previewPainter.ts";
import { MAIN_WINDOW, WindowSession } from "./windowSession.ts";
import { NO_EMBED_PREVIEW_SOURCE } from "./embedPreviewPort.ts";
import { PluginSettings } from "./pluginSettings.ts";
import { UpdateCheck } from "./updateCheck.ts";
import { BoardPool } from "./boardPool.ts";
import { openedView } from "./openedViews.ts";
import { signingDevicesOf } from "./vaultDeviceRows.ts";
import { contentViewPlugin, pointedContent, vaultFloorOf } from "./contentPointers.ts";
import { ContentResidency, poolParts } from "./contentResidency.ts";
import { SolvePlugin } from "./solvePlugin.ts";
import { ConnectionFeed } from "./connectionFeed.ts";
import {
  FolderRelationshipFiles,
  NO_RELATIONSHIP_FILES,
  type RelationshipFiles,
} from "./relationshipFiles.ts";
import { BoardResidency } from "./boardResidency.ts";
import { Supervisor } from "./supervisor.ts";
import { AttachedVault } from "./attachedVault.ts";
import { type ReleaseNotes } from "./whatsNew.ts";
import type { IndexHost } from "./agentReach.ts";
import { ReplayService } from "./replayService.ts";
import { ContentViews, LazyContentPool, loadFromVault } from "./contentViews.ts";
import { ContentGroups } from "./contentGroups.ts";
import { personContentOf } from "./personContentParts.ts";
import { pasteContentParts } from "./contentPaste.ts";
import type { AgentContentRuns } from "./agentContentWrites.ts";
import { type ContentActivityParts, recordContentWrite } from "./contentActivity.ts";
import { SearchService, type VaultSealing } from "./searchService.ts";
import { namesOfBoards } from "@notorious/search";
import { PageSearch } from "./pageSearch.ts";
import { type AgentWriterHost } from "./agentWriter.ts";
import { type BoardSnapshot, BoardView } from "./boardView.ts";
import { type FolderDialogPort } from "./folderDialogPort.ts";
import type {
  AccessCheck,
  AccessRequest,
  McpGateway,
  RunnerScope,
  VaultRunner,
} from "@notorious/mcp-gateway";
import { APP_CODE_MODE, type RenderOutcome, type RenderRunner } from "@notorious/mcp-gateway";
import { type CodeModeWatch, watchCodeMode } from "./codeModeWatch.ts";
import {
  EXPORT_DIAGRAM_COMMAND,
  EXPORT_IMAGE_COMMAND,
  EXPORT_PDF_COMMAND,
  EXPORT_SVG_COMMAND,
  ImageRequests,
} from "./imageRequests.ts";
import { PictureRefusal } from "./exportPicture.ts";
import { agentImage, agentPdf, agentSvg, type PictureHost } from "./boardPictures.ts";
import { AgentApprovals, type Reach } from "./agentApprovals.ts";
import { AgentKeys, keyedVaultRunner } from "./agentKeys.ts";
import { agentKeyStoreOver } from "./agentApprovalMigration.ts";
import { reachScope } from "./agentPermissions.ts";
import { type ExportResult, type ExportRun, type SpaceProbe } from "./exportThread.ts";
import { BoardPreviews, FolderPreviewStore, MemoryPreviewStore } from "./boardPreview.ts";
import { ModelsPart } from "./modelsPart.ts";
import { AgentRuns } from "./agentRuns.ts";
import { NO_SECRETS } from "./secretPort.ts";
import { StorageSecrets } from "./storageSecrets.ts";
import { DeviceSeeds } from "./deviceSeeds.ts";
import { VaultEncryptions } from "./vaultEncryption.ts";
import { SyncPlugin } from "./syncPlugin.ts";
import { ActivityLog } from "./activityLog.ts";
import { type AgentSessions, type AppEvent, pointNotHeld, vaultClosed } from "./appCoreTypes.ts";
import { missingPictures } from "./vaultAssetCalls.ts";
import type { AppCoreOptions } from "./appCoreOptions.ts";
import { LastLooked, type LastLookedPorts, SYSTEM_LOOK_CLOCK } from "./lastLooked.ts";

/**
 * Where the boards' previews are kept: in `folder` when there is one, in memory otherwise.
 */
function previewStoreIn(folder: string | undefined): MemoryPreviewStore | FolderPreviewStore {
  return folder === undefined ? new MemoryPreviewStore() : new FolderPreviewStore(folder);
}

/**
 * The core's fields and its constructor, with no behavior of its own.
 */
export abstract class AppCoreState {
  /**
   * Runs a vault command for an agent, in the vault its scope names (declared here for the field
   * initializers that pass this core on as a runner; the last layer implements it).
   */
  abstract runAgentCommand(
    name: string,
    input: unknown,
    vault: string | null,
    scope?: RunnerScope | null,
    agent?: string | null,
  ): Promise<unknown>;
  protected abstract activityOf(vault: string): ActivityLog;
  protected abstract agentVault(vault: string | null): Promise<AttachedVault>;
  protected abstract boardName(board: string): string;
  protected abstract boardState(vault: string, board: string): Promise<Uint8Array>;
  protected abstract copyImage(
    command: string,
    board: string,
    input: unknown,
    vault: string | null,
    visible?: readonly string[],
  ): Promise<RenderOutcome>;
  protected abstract dialog(): FolderDialogPort;
  protected abstract emit(event: AppEvent): void;
  protected abstract endRender(window: string, board: string, message: string): Promise<void>;
  protected abstract ensureOpen(board: string): Promise<void>;
  protected abstract exportDiagram(
    board: string,
    input: unknown,
    vault: string | null,
  ): Promise<RenderOutcome>;
  abstract openBoard(board: string): Promise<BoardSnapshot>;
  abstract openRender(window: string, vault: string, board: string): Promise<void>;
  protected abstract painted<Result>(
    board: string,
    vault: string | null,
    run: () => Promise<Result>,
    refuse: (code: "no_board" | "rate_limited", message: string) => Result,
  ): Promise<Result>;
  protected abstract previewPorts(): PreviewPainterPorts;
  protected abstract reloadBoards(boards: readonly string[]): void;
  protected abstract retireWriters(boards: readonly string[]): void;
  protected abstract scopeOf(
    reach: Reach,
    target: string | null,
    asked: string,
  ): ReturnType<typeof reachScope>;
  protected abstract searchSealing(id: string): Promise<VaultSealing>;
  protected abstract unloadBoard(board: string, stillIdle: () => boolean): Promise<boolean>;
  protected abstract get vault(): AttachedVault | null;
  protected abstract vaultAt(window: string): AttachedVault | null;
  protected abstract vaultOfBoard(board: string): AttachedVault | null;
  protected abstract view(board: string): Promise<BoardView>;
  protected abstract wrote(result: ExportResult): ExportResult;

  protected readonly options: AppCoreOptions;

  protected readonly internalBoards: BoardPool;

  protected readonly replica: string;

  protected readonly pool: SolvePool;

  protected readonly listeners = new Set<(event: AppEvent) => void>();

  /**
   * The last write of a vault's recent boards, which the next one waits for.
   */
  protected recentWrites: Promise<void> = Promise.resolve();

  protected readonly views = new Map<string, Promise<BoardView>>();

  /**
   * The connection each board's view is making now, from its first word to the board's worker to
   * its subscription, so a worker that fails in between ends it in words that say so (#3898).
   */
  protected readonly connecting = new Map<string, CollaborationClient>();

  /**
   * How many times the worker of each board has failed and started again while the core ran, so
   * a view that was opening across a restart knows its failure is that restart (#3898).
   */
  protected readonly workerRestarts = new Map<string, number>();

  /**
   * Every collaboration session the core has opened for the person, on any board, so their own
   * cursor is never sent back as someone else's (#620). A few bytes for each board opened.
   */
  protected readonly ownSessions = new Set<string>();

  /**
   * Which boards are loaded and in use, unloading the idle ones (#257).
   */
  protected readonly internalResidency: BoardResidency;

  /**
   * Boards being opened on their board worker, so opens asked for at once share one.
   */
  protected readonly boardsOpening = new Map<string, Promise<void>>();

  /**
   * The person's views still opening, by board, each until it opened or failed to.
   */
  protected readonly viewsOpening = new Map<string, Promise<BoardView>>();

  /**
   * Boards being let go to open afresh after a newer schema turned out to have gone (ADR-0304),
   * which an open of one waits for, as it does for an idle board being unloaded.
   */
  protected readonly reopening = new Map<string, Promise<void>>();

  /**
   * The port each open board's summaries arrive on from its board worker.
   */
  protected readonly summaryPorts = new Map<string, MessagePort>();

  /**
   * What every board did to its connectors, for the page's `connections/<board>` topic and an
   * agent's `connections` resource (#531, ADR-0201).
   */
  protected readonly connections = new ConnectionFeed();

  /**
   * Each vault's activity stream, kept while the core runs (activityLog.ts).
   */
  protected readonly activity = new Map<string, ActivityLog>();

  /**
   * The last change to My colors, so the next waits for it (#219).
   */
  protected colorWrites: Promise<void> = Promise.resolve();

  /**
   * The last change to the pen's presets, so the next waits for it (#1100).
   */
  protected penWrites: Promise<void> = Promise.resolve();

  /**
   * The last style writes (#200), one at a time, so two windows remembering at once each keep
   * theirs.
   */
  protected styleWrites: Promise<void> = Promise.resolve();

  protected agentEndpoint: string | null = null;
  protected agentEndpointMoved = false;

  /**
   * The agent endpoint's sessions, once it is serving: ends a revoked agent's (#841) and moves
   * those in a thread the person decided (ADR-0173).
   */
  protected agentSessions: AgentSessions | null = null;

  /**
   * The gateway the built-in agent works through (#1441, ADR-0337), made on its first run. It is
   * the core's own, so no outside client can reach its sessions.
   */
  protected builtInGateway: McpGateway | null = null;

  /**
   * The built-in agent's runs under way, by the window that asked, each stopped by its Stop.
   */
  protected readonly agentRuns = new AgentRuns();

  protected folderDialog: FolderDialogPort | undefined;

  /**
   * The folders exports wrote in this session, which Show in File Explorer may open.
   */
  protected readonly exported = new Set<string>();

  /**
   * The folders the person chose in the system's own dialogs this run, resolved: the only
   * folders besides the default location and the known vaults that the page may name for a
   * vault or an export without the person confirming them (ADR-0170).
   */
  protected readonly chosen = new Set<string>();

  protected opening: string | null = null;

  /**
   * The last session, when it ended without a clean exit; shown once as a toast.
   */
  protected crash: CrashReport | null = null;

  /**
   * Watches the board workers; null only before the core has started.
   */
  protected supervisor: Supervisor | null = null;

  protected readonly codeMode: CodeModeWatch;

  /**
   * On a first run, a vault already in the place onboarding offers: the app data folder was
   * lost, not the vaults (S-WELCOME, app data lost).
   */
  protected lostVault: string | null = null;

  protected closeAsked = false;

  /**
   * How many folder windows the core has open to have a folder confirmed (ADR-0170), so the page
   * is told `folder.waiting` once as the first opens and once as the last closes.
   */
  protected folderWindowsOpen = 0;

  /**
   * Which vaults other windows hold, and whether one more window can open, as the host last
   * said.
   */
  protected windowsState: WindowsState = NO_WINDOWS_STATE;

  /**
   * The release notes What's new shows, read once at start.
   */
  protected notes: ReleaseNotes | null = null;

  /**
   * Edits a vault could not save before it was closed, by vault id, kept in memory until that
   * vault opens again in this session.
   */
  protected readonly stranded = new Map<string, UnsavedChanges[]>();

  protected readonly approvals = new AgentApprovals({
    vault: () => this.vault?.record.id ?? null,
    scope: (reach, target, vault) => this.scopeOf(reach, target, vault),

    changed: (approvals) => this.emit({ type: "agent.approvals", approvals }),
    newId: () => crypto.randomUUID(),
  });

  /**
   * The agents the person added by name, with their keys' hashes (#1558, ADR-0361).
   */
  protected readonly agentKeys = new AgentKeys(agentKeyStoreOver(() => this.options.appState), {
    entries: async (vault) => (await this.agentVault(vault)).entries,
    sessions: () => this.agentSessions,
  });

  /**
   * How many times the window watches each board (`watchBoard`), so a picture an agent asks for
   * goes only to a window that shows its board (#660).
   */
  protected readonly watched = new Map<string, number>();

  /**
   * Pictures agents asked for, waiting for the window to paint them (ADR-0142).
   */
  protected readonly images = new ImageRequests({
    showing: (board) => (this.watched.get(board) ?? 0) > 0,
    send: (request) => this.emit({ type: "board.image.request", ...request }),
    newId: () => crypto.randomUUID(),
  });

  /**
   * The hidden render window that paints pictures of boards no window shows, or null where the
   * host cannot open one (#564, ADR-0273).
   */
  protected readonly render: RenderHost | null;

  /**
   * Paints previews of boards nobody opens with the render window, or null where there is none
   * (#160, ADR-0280).
   */
  protected readonly painter: PreviewPainter | null;

  /**
   * Every vault the core holds open, by id: the one the window shows and each one an agent
   * works in (#256).
   */
  protected readonly attached = new Map<string, AttachedVault>();

  /**
   * The session of each window, by window name: the first window's (`main`), which the app starts
   * with, and one for each window beyond it that the host opened (#246, ADR-0271). A session
   * holds the vault its window shows.
   */
  protected readonly sessions = new Map<string, WindowSession>([[
    MAIN_WINDOW,
    new WindowSession(MAIN_WINDOW),
  ]]);

  /**
   * The last vault open under way, so vaults open one at a time whichever window asked: two
   * windows racing for one folder cannot start two workers on it.
   */
  protected opens: Promise<unknown> = Promise.resolve();

  /**
   * Vaults attached for an agent that has not connected to a board yet, each with the timer
   * that lets it go if none does.
   */
  protected readonly lingering = new Map<string, ReturnType<typeof setTimeout>>();

  /**
   * Vaults being attached for an agent, so calls asked for at once share one worker.
   */
  protected readonly attaching = new Map<string, Promise<AttachedVault>>();

  /**
   * Vaults being let go: each saves its boards' last changes and stops its worker. A vault is
   * opened again only once these finish, so one folder never has two workers writing (#386).
   */
  protected readonly detaching = new Set<Promise<void>>();

  /**
   * The vaults of `detaching`, by id. Nothing new reaches one, but the marks of where the person
   * last looked still ask its worker for the version they name (#4330).
   */
  protected readonly leaving = new Map<string, AttachedVault>();

  /**
   * Where the person last looked at each board, on this device (#4330, ADR-0719).
   */
  protected readonly lastLooked: LastLooked;

  /**
   * The decision on each thread being made, by vault and thread: a discard or an accept waits
   * for the one before it on the same thread, so two never plan from the same state (#824).
   */
  protected readonly deciding = new Map<string, Promise<unknown>>();

  /**
   * The replays of boards' histories, served by the history worker it starts when one is
   * first asked for (#339).
   */
  /**
   * The time of the last thread message this core posted, so the next is never earlier.
   */
  protected lastMessageAt = 0;

  protected readonly replay = new ReplayService({
    notify: (notice) => this.emit(notice),
    devicesOf: async (vault) =>
      signingDevicesOf(await this.attached.get(vault)?.thread.devices() ?? []),
    missingPictures: async (vault, pictures) => {
      const thread = this.attached.get(vault)?.thread;
      if (thread === undefined) throw vaultClosed("the vault is not open");
      return await missingPictures(thread, pictures);
    },
  });

  protected readonly contentPool = new LazyContentPool(() => this.supervisor, () => this.replica);

  /**
   * Loaded content's own budget, 200 MB, viewed least recently unloaded first (#1667).
   */
  protected readonly contentResidency = new ContentResidency(
    poolParts(() => this.contentPool.get()),
  );

  /**
   * Block views' content windows (#1754, ADR-0434 §12): each opens the document the block's own
   * pointer names on the person's view of its board (#1666, `contentPointers.ts`).
   */
  readonly contentRuns: AgentContentRuns = {
    views: { openFor: (board, pointer) => this.contentViews.openFor(board, pointer) },
    pool: () => this.contentPool.get(),
    enabled: (owner) => this.plugins.host.isEnabled(owner),
    written: (write) => recordContentWrite(this.#contentActivity, write),
  };

  readonly contentViews = new ContentViews({
    pool: () => this.contentPool.get(),
    pointerOf: async (board, block) =>
      pointedContent((await openedView(this.view(board)))?.client.replica(board), block),
    plugin: (type) => contentViewPlugin(type, this.plugins.host),
    floorOf: (board, plugin) => vaultFloorOf(this.vaultOfBoard(board), plugin),
    load: (board, document) =>
      loadFromVault(this.vaultOfBoard(board)?.thread ?? null, board, document),
    emit: (event) => this.emit(event),
    residency: this.contentResidency,
  });

  readonly #contentActivity: ContentActivityParts = {
    vaultOf: (board) => {
      const vault = this.vaultOfBoard(board);
      if (vault === null || vault === undefined) return null;
      return { id: vault.id, boards: new Set(vault.boardList().map((each) => each.id)) };
    },
    places: (asset, boards) => this.search.placesOf(asset, boards),
    pointsAt: async (board, block, asset) => {
      const index = (await openedView(this.view(board)))?.client.replica(board);
      return pointedContent(index, block)?.document === asset;
    },
    record: (vault, changes) => {
      const entries = this.activityOf(vault).add(changes);
      this.emit({ type: "activity.added", vault, entries });
    },
  };

  protected readonly pasteParts = pasteContentParts(
    (board) => this.vaultOfBoard(board),
    (owner) => this.plugins.host.isEnabled(owner),
  );

  protected readonly person = personContentOf(this.contentRuns, {
    lookup: (name) => this.registry.get(name),
    view: (board) => openedView(this.view(board)),
    pool: () => this.contentPool.get(),
  });

  // The person's commands over a board and its content as one group, and their undo (#1673).
  protected readonly contentGroups = new ContentGroups({
    pool: () => this.contentPool.get(),
    open: (board, pointer) => this.contentViews.openFor(board, pointer),
  });

  /**
   * The search index of every attached vault's boards, kept in the search worker (ADR-0149).
   */
  protected readonly search: SearchService;

  /**
   * The page's search over the vault on screen (`search.query`, `search.describe`).
   */
  readonly pageSearch = new PageSearch(
    () => this.search,
    (window) => this.vaultAt(window),
    (vault, board) => this.boardState(vault, board),
  );

  protected readonly previews: BoardPreviews;

  /**
   * Where each board's relationship index is kept between runs (#1270).
   */
  protected readonly relationshipFiles: RelationshipFiles;

  /**
   * The exchange rates every Solve worker converts with; null only before the core has started.
   */
  protected rates: ExchangeRatesKeeper | null = null;

  /**
   * The plugins (ADR-0357): this device's choices and the developer's environment value.
   */
  protected readonly plugins: PluginSettings;

  /**
   * Every command the plugins that are on allow, which the vault and app commands the core runs,
   * and the agents' tools, are read from; it follows the plugins as they are turned on and off.
   */
  protected readonly registry: CommandRegistry;

  /**
   * The update check, while Check for updates is on (#1203, ADR-0313); null only before the core
   * has started.
   */
  protected updateCheck: UpdateCheck | null = null;

  /**
   * The titles and thumbnails of video links this device keeps (#182, ADR-0268).
   */
  protected readonly embeds: EmbedPreviews;

  protected readonly links: links.LinkPreviews;

  /**
   * The providers with their one credential each, what the person chose, the migration of the
   * models added before them and the discovery of their models (#926, ADR-0539).
   */
  protected models: ModelsPart | null = null;

  /**
   * The storage backends of every vault on this device and their syncs, which run only while the
   * sync plugin is on (#1424, ADR-0383).
   */
  protected syncing: SyncPlugin | null = null;

  /**
   * Where the keys of encrypted vaults are kept, the same store as the sync keys (#1483).
   */
  protected secrets: StorageSecrets | null = null;

  // This device's keys for its vaults (ADR-0404 section 4), from the key store or app state.
  protected readonly deviceSeeds: DeviceSeeds;

  /**
   * The encrypted vaults' keys and the conversions under way (#1484).
   */
  protected encryptions: VaultEncryptions | null = null;

  // Works out a note in the Solve pool while the Solve plugin is on (#1564).
  protected readonly solve = new SolvePlugin(() => this.pool, () => this.plugins.host);

  /**
   * Tells the page how far the export under way has got, so a long one shows its progress.
   */
  protected readonly exportProgress = (written: number, total: number): void =>
    this.emit({ type: "export.progress", written, total });

  /**
   * Whether an agent may connect, for the MCP endpoint: by its key alone (ADR-0361). An agent
   * without one is refused with `missing_key`, which points the person at Settings, Agents.
   */
  readonly agentAccess: AccessCheck = (token) => this.agentKeys.access(token);

  /**
   * Runs a vault command for an agent; an agent command for the agent its key names (ADR-0361).
   */
  readonly agentVaultRunner: VaultRunner = keyedVaultRunner(this.agentKeys, this);

  /**
   * Whether a connected agent may reach more than it does: the person is asked with the
   * wider-scope dialog, and their answer is its new scope (agentApprovals.ts).
   */
  readonly agentWiden: AccessRequest = (agent, reason) => this.approvals.widen(agent, reason);

  /**
   * Asks the window showing a board for a picture of blocks on it, for an agent (#660,
   * ADR-0142): refused `no_board` when no window shows it. An agent limited to some boards
   * (`visible`) gets a board link card pointing at any other painted as hidden (ADR-0072
   * addendum).
   */
  readonly agentRender: RenderRunner = (command, board, input, vault, visible) =>
    command === EXPORT_IMAGE_COMMAND
      ? agentImage(this.pictureHost, board, input, vault, visible)
      : command === EXPORT_PDF_COMMAND
      ? agentPdf(this.pictureHost, board, this.boardName(board), input, vault, visible)
      : command === EXPORT_SVG_COMMAND
      ? agentSvg(this.pictureHost, board, input, vault, visible)
      : command === EXPORT_DIAGRAM_COMMAND
      ? this.exportDiagram(board, input, vault)
      : this.copyImage(command, board, input, vault, visible);

  /**
   * What the picture exports ask of the core: the board's blocks, a window to paint them and the
   * export worker's progress and drive check (boardPictures.ts).
   */
  protected readonly pictureHost: PictureHost = {
    images: this.images,
    blocks: async (board) => (await this.openBoard(board)).blocks,
    painted: (board, vault, run, refuse) => this.painted(board, vault, run, refuse),
    wrote: (result) => this.wrote(result),
    progress: this.exportProgress,
    space: (folder) => this.space(folder),
  };

  /**
   * The picture, PDF or SVG export a person may cancel in each window, while it runs (#1735): one
   * at a time in a window, so a Cancel in one window never stops another's export.
   */
  protected readonly exportRuns = new Map<string, { run: ExportRun; stop: () => void }>();

  /**
   * Asks the shell for the free space of an export folder's drive (#1381); null where the dialog
   * cannot ask it, and the export then writes without knowing it.
   */
  protected readonly space: SpaceProbe = (folder) =>
    this.dialog().freeSpace?.(folder) ?? Promise.resolve(null);

  /**
   * Refuses a picture the way a person's export does: by throwing the refusal.
   */
  protected readonly refusePicture = (
    code: "no_board" | "rate_limited",
    message: string,
  ): never => {
    throw new PictureRefusal(code, message);
  };

  // How a run as an agent reaches its board: the core's own connection to it (agentWriter.ts).
  protected readonly agentWriterHost: AgentWriterHost = {
    use: (board) => this.internalResidency.use(board),
    open: (board) => this.ensureOpen(board),
    connect: (board) => this.internalBoards.connect(board),
    worked: (board) => this.vaultOfBoard(board)?.agentWorked(board),
  };

  // How the agent reach check reads a board's index, as the person (agentReach.ts).
  protected readonly indexHost: IndexHost = {
    use: (board) => this.internalResidency.use(board),
    open: (board) => this.ensureOpen(board),
    connect: (board) => this.internalBoards.connect(board),
    person: () => this.options.person,
    own: (session) => this.ownSessions.add(session),
  };

  protected constructor(
    options: AppCoreOptions,
    boards: BoardPool,
    replica: string,
    pool: SolvePool,
  ) {
    // The parts every window shares: the app state, the board workers and the Solve pool.
    this.options = options;
    this.codeMode = watchCodeMode(APP_CODE_MODE, options.crashLog);
    this.codeMode.onChange(() => this.emit({ type: "app.changed" }));
    this.plugins = new PluginSettings(options);
    this.registry = createPluginRegistry(this.plugins.host, options.pluginCommands ?? []);
    this.internalBoards = boards;
    boards.useWriter(replica);
    this.replica = replica;
    this.pool = pool;
    this.deviceSeeds = new DeviceSeeds(
      new StorageSecrets(options.secrets ?? NO_SECRETS),
      options.appState,
    );
    const renders = options.renders ?? NO_RENDERS;
    this.render = renders.available
      ? new RenderHost(renders, {
        open: (window, vault, board) => this.openRender(window, vault, board),
        close: (window, board, message) => this.endRender(window, board, message),
        followed: (board) => this.images.showing(board),
      }, options.renderLimits === undefined ? {} : { limits: options.renderLimits })
      : null;
    this.relationshipFiles = options.relationshipFolder === undefined
      ? NO_RELATIONSHIP_FILES
      : new FolderRelationshipFiles(options.relationshipFolder);
    // Pictures kept for boards and embeds live in folders when given, in memory otherwise.
    this.previews = new BoardPreviews(previewStoreIn(options.previewFolder));
    this.painter = this.render === null
      ? null
      : new PreviewPainter(this.previewPorts(), options.previewTiming);
    this.links = links.linkPreviewsFrom(options.linkPreviews);
    this.embeds = new EmbedPreviews({
      store: options.embedPreviews?.folder === undefined || options.embedPreviews.folder === null
        ? new MemoryEmbedStore()
        : new FolderEmbedStore(options.embedPreviews.folder),
      source: options.embedPreviews?.source ?? NO_EMBED_PREVIEW_SOURCE,
    });
    // Search reads boards' history through the core and keeps its index in its folder.
    this.search = new SearchService({
      history: (vault, board) => this.boardState(vault, board),
      folder: options.searchFolder ?? null,
      sealing: (vault) => this.searchSealing(vault),
      boardNames: (boards) =>
        namesOfBoards([...this.attached.values()].map((vault) => vault.thread.entries), boards),
    }).takeContent(
      this.contentPool,
      (board) => this.vaultOfBoard(board),
      (vault) => this.attached.get(vault) ?? null,
    );
    this.internalResidency = new BoardResidency({
      ...options.residency,
      unload: (board, stillIdle) => this.unloadBoard(board, stillIdle),
    });
    this.watchBoardFailures(boards);
    this.lastLooked = new LastLooked(this.lookPorts(options));
  }

  /**
   * What the marks of where the person last looked need of the core.
   */
  private lookPorts(options: AppCoreOptions): LastLookedPorts {
    const holding = (vault: string) => this.attached.get(vault) ?? this.leaving.get(vault);
    return {
      appState: options.appState,
      clock: options.lookClock ?? SYSTEM_LOOK_CLOCK,
      holds: (vault, board) => holding(vault)?.has(board) === true,
      savedHeads: async (vault, board) => await holding(vault)?.thread.savedHeads(board) ?? null,
      changedSince: async (vault, board, point) => {
        // A vault being let go is not compared: closing never waits for the history worker, and
        // the mark stays where it was until the board opens again.
        const attached = this.attached.get(vault);
        if (attached === undefined) throw vaultClosed("the vault closed");
        const answer = await this.replay.changedSince(
          vault,
          () => attached.thread.boardHistory(board),
          {
            point,
            until: null,
            self: { kind: "person", name: options.person },
            from: 0,
            count: 1,
          },
        );
        if (typeof answer === "string") throw pointNotHeld(answer);
        return answer;
      },
    };
  }

  /**
   * Hears the board pool's failures: the moment a worker is let go, the vault worker stops taking
   * the batches it sent (#3900); once its replacement runs, its boards are reloaded.
   */
  private watchBoardFailures(boards: BoardPool): void {
    boards.onFailing((failing) => this.retireWriters(failing));
    boards.onLost((lost) => this.reloadBoards(lost));
  }
}
