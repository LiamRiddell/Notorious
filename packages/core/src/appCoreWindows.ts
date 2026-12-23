/**
 * @module
 *
 * The core's windows, vault checks, start-up, syncs, listeners and snapshots.
 */
import { logFailure } from "./failureLog.ts";
import { loggedFallback } from "@notorious/validation/errorReports";
import { type CommandRegistry, EXPORT_DIAGRAM_INPUT, IMAGE_SCALES } from "@notorious/commands";
import { check } from "@notorious/validation";
import { type RatesState } from "@notorious/solve-engine";
import { ratesTold } from "./exchangeRates.ts";
import { type WindowPort } from "./windowPort.ts";
import { MAIN_WINDOW, SessionRefusal, WindowSession } from "./windowSession.ts";
import { whenOpened } from "./openedViews.ts";
import { keysFileFacts } from "./keysFileFacts.ts";
import { AttachedVault, HEALTHY } from "./attachedVault.ts";
import { NO_UPDATES, type UpdateSource } from "./whatsNew.ts";
import { rememberEncrypted } from "./vaultFiles.ts";
import { type RenderOutcome } from "@notorious/mcp-gateway";
import { COPY_IMAGE_COMMAND } from "./imageRequests.ts";
import { answerDiagram } from "./diagramExport.ts";
import { pictureLook } from "./exportPicture.ts";
import { readPreferences } from "./preferences.ts";
import { type ApprovalAnswer } from "./agentApprovals.ts";
import { type BoardSummary } from "./boardSummary.ts";
import * as rail from "./railLayoutVault.ts";
import { ModelsPart, NO_MODELS } from "./modelsPart.ts";
import { NO_MODEL_SOURCE } from "./modelSourcePort.ts";
import { MemoryKeyStore } from "./keyStore.ts";
import { NO_SECRETS } from "./secretPort.ts";
import { StorageSecrets } from "./storageSecrets.ts";
import { VaultEncryptions } from "./vaultEncryption.ts";
import { type HeardStatus, NO_SYNC } from "./storageSync.ts";
import { SyncPlugin } from "./syncPlugin.ts";
import { listing, type Removal } from "./removals.ts";
import { MY_COLORS_SETTING, readMyColors } from "./myColors.ts";
import { PEN_PRESETS_SETTING, readPenPresets } from "./penPresets.ts";
import { type RecentVault } from "./vaultStatus.ts";
import {
  APP_VERSION,
  type AppEvent,
  type AppSnapshot,
  BOARD_WORKER_RESTARTED,
  boardMissing,
  vaultClosed,
  WHATS_NEW_SETTING,
} from "./appCoreTypes.ts";
import type { AppCoreOptions } from "./appCoreOptions.ts";
import { AppCoreState } from "./appCoreState.ts";

/**
 * The core's windows, vault checks, start-up, syncs, listeners and snapshots.
 */
export abstract class AppCoreWindows extends AppCoreState {
  /**
   * The exchange-rate broadcasts to the Solve workers that have not ended.
   */
  protected readonly pendingRatesTold = new Set<Promise<void>>();

  abstract boards(window?: string): { readonly id: string; readonly name: string }[];
  protected abstract recent(): Promise<RecentVault[]>;
  protected abstract recentBoards(vault: AttachedVault): Promise<string[]>;
  protected abstract removals(vault: AttachedVault | null): Promise<Removal[]>;
  abstract searchSealingChanged(id: string): void;
  protected abstract shownBoard(vault: AttachedVault, window: string): Promise<string | null>;
  protected abstract summaries(window: string): Promise<Record<string, BoardSummary>>;
  protected abstract windowPort(): WindowPort;

  /**
   * The vault the first window shows, or null with none open: what an agent that names no vault
   * works in, and what the app's own pages (the tray, the close check) mean by the open vault.
   */
  protected override get vault(): AttachedVault | null {
    return this.vaultAt(MAIN_WINDOW);
  }

  /**
   * A window's session. A window that was never opened, or has closed, is refused by name.
   */
  protected session(window: string): WindowSession {
    const found = this.sessions.get(window);
    if (found === undefined || found.ended) throw new SessionRefusal("window_gone");
    return found;
  }

  /**
   * The vault a window shows, or null when it shows none.
   */
  protected override vaultAt(window: string): AttachedVault | null {
    const shown = this.session(window).shown;
    return shown === null ? null : this.attached.get(shown) ?? null;
  }

  /**
   * Whether a window other than `except` shows the vault.
   */
  protected shownElsewhere(vault: string, except: string): boolean {
    for (const session of this.sessions.values()) {
      if (session.id === except || session.ended || session.render !== null) continue;
      if (session.shown === vault) return true;
    }
    return false;
  }

  /**
   * Whether a render window is open on the vault (#564): it holds the vault attached for as long
   * as it lives but never keeps a visible window from showing it.
   */
  protected isRendered(vault: string): boolean {
    for (const session of this.sessions.values()) {
      if (!session.ended && session.render !== null && session.shown === vault) return true;
    }
    return false;
  }

  /**
   * Whether any window shows the vault.
   */
  protected isShown(vault: string): boolean {
    return this.shownElsewhere(vault, "");
  }

  /**
   * Whether the window is open: the first always is, the others until they close.
   */
  hasWindow(window: string): boolean {
    const found = this.sessions.get(window);
    return found !== undefined && !found.ended;
  }

  /**
   * The board a render window paints (#564, ADR-0273), or null for a window a person uses or
   * one that is not open.
   */
  renderBoardOf(window: string): string | null {
    const found = this.sessions.get(window);
    return found === undefined || found.ended ? null : found.render;
  }

  /**
   * The id of the vault a window shows, or null; a window that is not open is refused by name.
   */
  windowVault(window: string): string | null {
    return this.session(window).shown;
  }

  /**
   * Whether the vault the window shows holds `board`. A page reaches boards of its own window's
   * vault only; the bridge asks before it runs a method on a board.
   */
  windowHolds(window: string, board: string): boolean {
    return this.vaultAt(window)?.has(board) === true;
  }

  /**
   * Refuses, as a board that does not exist, a board the window's vault does not hold: a window
   * reaches the boards of the vault it shows and no other, the first window included. A window
   * that is not open is refused by name.
   */
  checkBoard(window: string, board: string): void {
    this.session(window);
    if (!this.windowHolds(window, board)) throw boardMissing(`no board ${board.slice(0, 64)}`);
  }

  /**
   * Refuses, as a vault that is not open, a vault a window beyond the first does not show.
   */
  checkVault(window: string, vault: string): void {
    const own = this.session(window).shown;
    if (window !== MAIN_WINDOW && own !== vault) throw vaultClosed("that vault is not open");
  }

  protected updates(): UpdateSource {
    return this.options.updates ?? this.updateCheck ?? NO_UPDATES;
  }

  /**
   * Whether a board is stopped after failing too often, until it is reopened.
   */
  isBoardUnavailable(board: string): boolean {
    return this.internalBoards.isUnavailable(board);
  }

  /**
   * Lets a board stopped after failing too often open again (the window's Reopen), and tells
   * the page to load it.
   */
  async reopenBoard(
    board: string,
    window: string = MAIN_WINDOW,
  ): Promise<{ readonly reopened: boolean }> {
    if (!this.boards(window).some((known) => known.id === board)) {
      throw boardMissing(`no board ${board}`);
    }
    await this.internalBoards.reopen(board);
    this.emit({ type: "board.reloaded", board });
    return { reopened: true };
  }

  /**
   * Restarts the board worker hosting `board`, as a failure would, and answers the boards it
   * held; they open again from the vault. The supervisor (#267) and the tests use it.
   */
  restartBoardWorkerOf(board: string): Promise<readonly string[]> {
    return this.internalBoards.restartWorkerOf(board);
  }

  /**
   * After a board worker failed and was restarted: the views of the boards it held are let go,
   * and the page is told to open each again, which reloads it from the vault worker with every
   * change the failed worker had sent.
   */
  protected override reloadBoards(boards: readonly string[]): void {
    for (const board of boards) {
      const opening = this.views.get(board);
      this.views.delete(board);
      this.workerRestarts.set(board, (this.workerRestarts.get(board) ?? 0) + 1);
      // A view still connecting has no view to close yet: its connection waits on the worker that
      // is gone, so it is ended here in the words of the restart, not left to time out (#3898).
      this.connecting.get(board)?.close(BOARD_WORKER_RESTARTED);
      if (opening !== undefined) {
        whenOpened(opening, (view) => {
          view.close();
          // A request the failed worker held is refused in words that say what happened, never
          // as a bare "closed" while the core is open (#1436).
          view.client.close(BOARD_WORKER_RESTARTED);
        });
      }
      this.emit({ type: "board.reloaded", board });
      const vault = [...this.attached.values()].find((attached) => attached.has(board));
      if (vault !== undefined) this.search.readAgain(vault.id, board);
    }
  }

  /**
   * Makes the parts that keep secrets: the models the person added with their keys (#926), and
   * the storage backends with their credentials and the vaults' sync keys (#1424).
   */
  protected keepSecrets(options: AppCoreOptions, newId: () => string): void {
    this.models = new ModelsPart(
      options.appState,
      options.keyStore ?? new MemoryKeyStore(),
      newId,
      options.models ?? NO_MODEL_SOURCE,
      options.modelListFolder ?? null,
      () => this.emit({ type: "app.changed" }),
    );
    // Carried over and asked in the background: the first paint waits for neither.
    this.models.start();
    const secrets = new StorageSecrets(options.secrets ?? NO_SECRETS);
    this.secrets = secrets;
    this.encryptions = new VaultEncryptions(
      secrets,
      () => this.emit({ type: "app.changed" }),
      // A vault converted while the app runs keeps its search files sealed from now on (#1485).
      (vault) => {
        this.searchSealingChanged(vault);
        void rememberEncrypted(options.appState, vault).catch((error) => logFailure(error));
      },
    );
    this.syncing = new SyncPlugin({
      state: options.appState,
      secrets,
      ...(options.storageProber === undefined ? {} : { prober: options.storageProber }),
      port: options.syncs ?? NO_SYNC,
      newId,
      host: this.plugins.host,
      // A vault a newer build wrote is only read, and never synced from here (ADR-0408).
      open: () => new Map(this.writable().map((one) => [one.id, one.record.path])),
      warden: (vault) => this.attached.get(vault)?.thread.wardenPort() ?? Promise.resolve(null),
      changed: () => this.emit({ type: "app.changed" }),
    });
  }

  /**
   * Starts and stops the syncs to match the vaults open now, their backends and the sync plugin
   * (#1424, ADR-0383). It never waits on the network and never rejects.
   */
  protected refreshSyncs(): Promise<void> {
    this.plugins.refreshRequired();
    return this.syncing?.refresh() ?? Promise.resolve();
  }

  /**
   * The vaults attached now that this build may write: every one but those a newer build wrote.
   */
  protected writable(): AttachedVault[] {
    return [...this.attached.values()].filter((vault) => !vault.thread.newer);
  }

  /**
   * Whether a vault open now is encrypted, or being encrypted (ADR-0362).
   */
  protected anyEncrypted(): boolean {
    return [...this.attached.values()].some((vault) => vault.thread.encryption !== "plain");
  }

  /**
   * A status the sync worker of a backend told, as the host passes it on (#1424).
   */
  storageSyncHeard(backend: string, status: HeardStatus): void {
    this.syncing?.heard(backend, status);
  }

  /**
   * New exchange rates, or the setting changed: every Solve worker takes them, every note
   * open is worked out again with them, and the page hears that Settings has changed.
   */
  protected ratesChanged(state: RatesState): void {
    const told = this.pool.setRates(ratesTold(this.plugins.host, state)).then(() => {
      for (const opening of this.views.values()) {
        whenOpened(opening, (view) => view.recalculate());
      }
      this.emit({ type: "app.changed" });
    });
    this.pendingRatesTold.add(told);
    const done = () => void this.pendingRatesTold.delete(told);
    void told.then(done, (error: unknown) => {
      logFailure(error);
      done();
    });
  }

  /**
   * Settles when the work the start began in the background has ended and told the windows: the
   * model list and the exchange rates handed to the Solve workers. After it, no event of the
   * start is still to come, so a test can count the events its own commands cause. It never
   * rejects.
   */
  async startupSettled(): Promise<void> {
    await this.models?.started();
    await Promise.allSettled([...this.pendingRatesTold]);
  }

  /**
   * Fetches the latest exchange rates now, when the person has them turned on; true when
   * newer rates were kept. The core also does this on its own while they are on.
   */
  refreshExchangeRates(): Promise<boolean> {
    return this.rates?.refresh() ?? Promise.resolve(false);
  }

  /**
   * Tells `listener` about every event; answers a function that stops it.
   */
  listen(listener: (event: AppEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  protected override emit(event: AppEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  /**
   * The commands the plugins that are on allow, which the agent endpoint offers as tools.
   */
  get commands(): CommandRegistry {
    return this.registry;
  }

  /**
   * The app as it is now.
   */
  async snapshot(window: string = MAIN_WINDOW): Promise<AppSnapshot> {
    const vault = this.vaultAt(window);
    const first = window === MAIN_WINDOW;
    // Everything the window draws, read fresh: the vault, its tree and summaries, the device's
    // choices, and how saving, agents and updates stand.
    return {
      vault: vault === null ? null : await this.vaultView(vault, window),
      entries: vault?.thread.entries ?? [],
      recent: await this.recent(),
      defaultLocation: this.options.defaultLocation,
      person: this.options.person,
      summaries: await this.summaries(window),
      removed: (await this.removals(vault)).map(listing),
      agentEndpoint: this.agentEndpoint,
      agentEndpointMoved: this.agentEndpointMoved,
      folderDialog: this.dialog().available,
      // Agents ask about the vault the first window shows, so that window answers them.
      approvals: first ? this.approvals.list() : [],
      preferences: await readPreferences(this.options.appState),
      plugins: this.plugins.view(vault?.outdatedPlugins, vault?.heldDocuments),
      ...this.codeMode.snapshot(vault?.record.id ?? null),
      colors: readMyColors(await this.options.appState.getSetting(MY_COLORS_SETTING)),
      penPresets: readPenPresets(
        await this.options.appState.getSetting(PEN_PRESETS_SETTING).catch((error) =>
          loggedFallback(error, null, "core")
        ),
      ),
      exchangeRates: this.rates?.status ?? { day: null, checked: null, problem: null },
      ...await this.models?.snapshot() ?? NO_MODELS,
      keyStore: this.options.keyStore?.kind ?? "memory",
      keysLocked: this.options.keyStore?.unlocking?.locked ?? false,
      ...await keysFileFacts(this.options.keyStore?.unlocking),
      storage: vault === null ? null : await this.syncing?.view(vault.record.id) ?? null,
      encryption: vault === null
        ? null
        : this.encryptions?.view(vault.record.id, vault.thread.encryption) ?? null,
      version: APP_VERSION,
      opening: first ? this.opening : null,
      health: vault?.health ?? HEALTHY,
      crash: this.crash,
      working: vault?.working ?? [],
      whatsNew: this.notes === null ? null : {
        ...this.notes,
        unseen: (await this.options.appState.getSetting(WHATS_NEW_SETTING)) !==
          this.notes.version,
      },
      update: this.updates().status(),
      lostVault: this.lostVault,
      closeAsked: first && this.closeAsked,
      windows: {
        canOpen: this.windowPort().available && this.windowsState.canOpen,
        elsewhere: this.heldByOthers(window),
      },
    };
  }

  /**
   * The vault a window shows, as the snapshot holds it.
   */
  protected async vaultView(
    vault: AttachedVault,
    window: string,
  ): Promise<NonNullable<AppSnapshot["vault"]>> {
    return {
      id: vault.record.id,
      name: vault.record.name,
      path: vault.record.path,
      retention: vault.thread.retention,
      railLayout: rail.railPinned(vault.thread.railLayout),
      brandColors: vault.thread.brandColors,
      templates: vault.thread.templates,
      stylePresets: vault.thread.stylePresets,
      board: await this.shownBoard(vault, window),
      recentBoards: await this.recentBoards(vault),
    };
  }

  /**
   * The vaults a window other than `window` holds, as the window's launcher and vault switcher
   * show them: what the host reports other windows hold, and the vault the first window shows
   * when `window` is another. Never the window's own vault; sorted, each once.
   */
  protected heldByOthers(window: string): string[] {
    const ids = new Set(this.windowsState.elsewhere);
    const main = this.sessions.get(MAIN_WINDOW)?.shown ?? null;
    if (window !== MAIN_WINDOW && main !== null) ids.add(main);
    const own = this.sessions.get(window)?.shown ?? null;
    if (own !== null) ids.delete(own);
    return [...ids].sort();
  }

  /**
   * Runs one of the storage commands (#1424), registered only while the sync plugin is on
   * (ADR-0383), on the vault the window shows, answering the app or the vault's sync key.
   */
  protected async storageCommand(
    name: string,
    input: unknown,
    window: string,
  ): Promise<AppSnapshot | { readonly key: string }> {
    const vault = this.vaultAt(window);
    const syncing = this.syncing;
    if (vault === null || syncing === null) throw vaultClosed("Open a vault first");
    const converting = vault.thread.encryption === "converting";
    const key = await syncing.command(name, input, { id: vault.record.id, converting });
    if (key !== null) return { key };
    this.plugins.refreshRequired();
    return await this.snapshot(window);
  }

  /**
   * Refuses every agent waiting for the person, as the app quits: the agent endpoint closes
   * next, and nothing would answer them (#844).
   */
  refuseAgents(): void {
    this.approvals.refuseAll();
  }

  /**
   * The person's answer to an agent waiting to connect.
   */
  answerApproval(id: string, answer: ApprovalAnswer): Promise<void> {
    return this.approvals.answer(id, answer);
  }

  /**
   * Answers `board.mermaid.export` (#1263): one Mermaid diagram's source from the board, or its
   * drawing as SVG or a PNG of its card from the window that can draw the board.
   */
  protected override async exportDiagram(
    board: string,
    input: unknown,
    vault: string | null,
  ): Promise<RenderOutcome> {
    // The input is read again here, as everything from outside, and refused before any window.
    const read = check(EXPORT_DIAGRAM_INPUT, input, "arguments");
    if (!read.ok) {
      return {
        ok: false,
        code: "invalid",
        message: `${read.problem.path} ${read.problem.message}`,
      };
    }
    const { block, format } = read.value;
    try {
      // A source is read from the board; a drawing and a picture are asked of the window that
      // can draw the board, in the look asked.
      return await answerDiagram(block, format, {
        blocks: async () => (await this.openBoard(board)).blocks,
        painted: (run) =>
          this.painted(board, vault, run, (code, message) => ({ ok: false, code, message })),
        drawing: (id) => this.images.requestDrawing(board, id, read.value.theme ?? null),
        picture: (id) =>
          this.images.request(COPY_IMAGE_COMMAND, board, {
            blocks: [id],
            scale: read.value.scale ?? IMAGE_SCALES.default,
            ...pictureLook(read.value),
          }),
      });
    } catch (error) {
      // A board that could not be read is logged, and the agent told so.
      logFailure(error);
      return { ok: false, code: "no_board", message: "the board could not be read" };
    }
  }
}
