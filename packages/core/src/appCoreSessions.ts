/**
 * @module
 *
 * The core's render windows, sessions, attaching, lingering and starting of vaults.
 */
import { logFailure } from "./failureLog.ts";
import { loggedFallback } from "@notorious/validation/errorReports";
import {
  InvalidOperationError,
  IOError,
  NotFoundError,
  NotSupportedError,
} from "@notorious/validation/errors";
import { basename } from "@std/path";
import { newId, type VaultRecord } from "@notorious/vault";
import { RenderRefused } from "./renderHost.ts";
import {
  isRenderName,
  MAIN_WINDOW,
  MAX_RENDER_SESSIONS,
  SessionRefusal,
  type SessionRefusalReason,
  WindowSession,
} from "./windowSession.ts";
import { openedView } from "./openedViews.ts";
import { keptStatus } from "./keptVaultStatus.ts";
import { AttachedVault } from "./attachedVault.ts";
import {
  checkRemembered,
  isNewerVault,
  rememberedRecord,
  vaultFileIn,
  vaultIdIn,
} from "./vaultFiles.ts";
import { VaultThread } from "./vaultThread.ts";
import { VAULT_WORKER_GONE, VaultRefusal } from "./vaultRefusals.ts";
import { readPreferences } from "./preferences.ts";
import * as rail from "./railLayoutVault.ts";
import { journalOf, startNewVault } from "./newVault.ts";
import { VaultSpawn } from "./vaultSpawn.ts";
import { VaultEncryptions } from "./vaultEncryption.ts";
import {
  FolderRefusal,
  KEY_MESSAGES,
  STATUS_MESSAGES,
  statusKey,
  statusOf,
} from "./vaultStatus.ts";
import { AGENT_LINGER_MS, type AppSnapshot, vaultClosed } from "./appCoreTypes.ts";
import { AppCoreVaults } from "./appCoreVaults.ts";

/**
 * The core's render windows, sessions, attaching, lingering and starting of vaults.
 */
export abstract class AppCoreSessions extends AppCoreVaults {
  protected abstract carryOver(thread: VaultThread): Promise<void>;
  protected abstract reopenReturned(vault: AttachedVault, boards: readonly string[]): void;
  protected abstract restartVault(vault: AttachedVault): Promise<void>;

  /**
   * How many windows a person has open: the render windows are not counted.
   */
  protected override visibleSessions(): number {
    let visible = 0;
    for (const session of this.sessions.values()) if (session.render === null) visible++;
    return visible;
  }

  /**
   * The shell closed the render window `window` on its own: the render host ends its run, and the
   * pictures waiting on it are refused (#564).
   */
  renderWindowClosed(window: string): void {
    this.render?.windowClosed(window);
  }

  /**
   * Gives the render window `window` its session (#564, ADR-0273): read-only, on `board` of the
   * vault `vault`, which is attached for as long as the window lives. It never takes the vault from
   * a window that shows it, and at most MAX_RENDER_SESSIONS exist. Rejects with `RenderRefused`.
   */
  override async openRender(window: string, vault: string, board: string): Promise<void> {
    if (!isRenderName(window) || this.sessions.has(window)) throw new RenderRefused("open_failed");
    let renders = 0;
    for (const session of this.sessions.values()) if (session.render !== null) renders++;
    if (renders >= MAX_RENDER_SESSIONS) throw new RenderRefused("busy");
    // Claimed before anything waits, so two calls past the limit cannot both pass.
    const session = new WindowSession(window);
    session.render = board;
    this.sessions.set(window, session);
    try {
      const attached = await this.agentVault(vault);
      if (!attached.has(board)) throw new RenderRefused("unknown_board");
      if (!(await this.stillAt(attached))) throw new RenderRefused("vault_moved");
      session.shown = attached.id;
    } catch (error) {
      this.sessions.delete(window);
      session.ended = true;
      throw error instanceof RenderRefused ? error : new RenderRefused("open_failed", error);
    }
  }

  /**
   * Ends a render window's session: the pictures still waiting on its board are refused unless
   * another window follows the board, and the vault is let go unless something else holds it. Its
   * boards are not saved or closed, because a render window changes nothing and shares the
   * person's views.
   */
  protected async closeRender(session: WindowSession): Promise<void> {
    session.ended = true;
    this.sessions.delete(session.id);
    const vault = session.shown === null ? null : this.attached.get(session.shown) ?? null;
    session.shown = null;
    if (vault === null) return;
    await this.release(vault);
  }

  /**
   * Ends a render window's session at the render host's word, refusing the pictures that were
   * still waiting on `board` when no other window follows it.
   */
  protected override async endRender(
    window: string,
    board: string,
    message: string,
  ): Promise<void> {
    await this.closeWindow(window);
    if (!this.images.showing(board)) this.images.refuseBoards(new Set([board]), message);
  }

  /**
   * Runs `run` after the opens before it, one at a time.
   */
  protected override queued<Result>(run: () => Promise<Result>): Promise<Result> {
    // `#opens` only ever settles well: it waits for `next` to settle, and the caller of `next`
    // hears it fail.
    const next = this.opens.then(run);
    this.opens = Promise.allSettled([next]).then(() => {});
    return next;
  }

  /**
   * The refusal a failed window open is told as: the core's own reason, `vault_moved` when the
   * folder no longer holds the vault, and `open_failed` for anything else (the folder's path and
   * the system's wording stay in the core).
   */
  protected override async whyNotOpened(
    error: unknown,
    vault: string,
    folder: string,
  ): Promise<SessionRefusal> {
    if (error instanceof SessionRefusal) return error;
    const reason: SessionRefusalReason = (await vaultIdIn(folder)) === vault
      ? "open_failed"
      : "vault_moved";
    return new SessionRefusal(reason);
  }

  /**
   * Ends a window's session after its saves settle (#246, ADR-0271): the vault's boards are
   * written, the person's views of them close and the vault is let go unless an agent still works
   * in it. Other windows are not touched. A save that failed is reported after the session has
   * ended, and the unsaved edits are kept in memory until the vault opens again. A window that
   * is not open, or has closed already, is left as it is; the first window cannot be closed here.
   */
  async closeWindow(window: string): Promise<void> {
    if (window === MAIN_WINDOW) throw new SessionRefusal("bad_window");
    const session = this.sessions.get(window);
    if (session === undefined || session.ended) return;
    if (session.render !== null) return await this.closeRender(session);
    // Out of the list first: later requests for this window are refused, and its vault is free.
    session.ended = true;
    this.sessions.delete(window);
    // The agent's runs for this window end and its cards, allowances and turns go (ADR-0541).
    this.agentRuns.release(window);
    // Its page may close without a word; letting the vault go below waits for this (#4330).
    void this.lastLooked.leaveWindow(window);
    const vault = session.shown === null ? null : this.attached.get(session.shown) ?? null;
    session.shown = null;
    if (vault === null) return;
    this.images.refuseBoards(vault.boards, "the window closed before it painted the picture");
    let failure: unknown = null;
    for (const board of [...vault.boards]) {
      await vault.thread.flushBoard(board).catch((error: unknown) => (failure = error));
    }
    for (const board of [...vault.boards]) await this.closeView(board);
    await this.release(vault);
    if (failure !== null) {
      throw new IOError({
        message: "the window's vault could not be saved",
        part: "core",
        cause: failure,
      });
    }
  }

  /**
   * Whether an attached vault's folder still holds it, rather than it having been moved away.
   */
  protected override async stillAt(vault: AttachedVault): Promise<boolean> {
    return (await vaultIdIn(vault.record.path)) === vault.id;
  }

  /**
   * Starts the worker for a vault the person chose, turning a refusal into the reason the page
   * shows, and checking a Locate found the vault it looked for.
   */
  protected override async startShown(
    path: string,
    folder: string,
    create: boolean,
    expect: string | undefined,
    encrypted = false,
  ): Promise<VaultThread> {
    let thread: VaultThread;
    await this.vaultsLetGo();
    try {
      thread = await this.startVault(folder, create, encrypted);
    } catch (error) {
      if (!(error instanceof VaultRefusal) || create) throw error;
      // A plain folder chosen to open: the page offers to make a vault there.
      if (error.problem === "not_a_vault" && expect === undefined) {
        throw new FolderRefusal("not_a_vault", "This folder isn't a Notorious vault");
      }
      if (error.problem === "cant_read") {
        throw new FolderRefusal("cant_read", "Windows isn't letting Notorious read this folder");
      }
      // A recent vault that did not open keeps its reason, for its row in the launcher.
      const status = statusOf(error.problem);
      const known = (await this.options.appState.listVaults()).find((record) =>
        record.path === folder || record.path === path
      );
      // An encrypted vault whose key this device lacks, or holds wrong, says so in its own words.
      // Nothing was changed: its row is locked, not damaged. A key store that could not be
      // reached is a passing trouble and the row keeps no status.
      const keyWords = KEY_MESSAGES[error.problem];
      if (keyWords !== undefined) {
        if (known !== undefined && status === "locked") {
          await this.options.appState.setSetting(statusKey(known.id), keptStatus(status));
        }
        throw new InvalidOperationError({ message: keyWords, cause: error });
      }
      if (known !== undefined) {
        await this.options.appState.setSetting(statusKey(known.id), keptStatus(status));
      }
      throw new InvalidOperationError({
        message: error.problem === "not_a_vault" && known === undefined
          ? error.message
          : STATUS_MESSAGES[status],
        cause: error,
      });
    }
    // Locate checks it found the vault it was looking for before anything changes.
    if (expect !== undefined && thread.manifestId !== expect) {
      await thread.close();
      const wanted = (await this.options.appState.getVault(expect))?.name ?? "that vault";
      throw new FolderRefusal(
        "wrong_vault",
        `This is the vault ${basename(folder) || folder}, not ${wanted}`,
      );
    }
    return thread;
  }

  /**
   * Holds a vault open on a worker already started: its unsaved edits from earlier in this
   * session are carried over, saving is watched, and the supervisor watches its worker.
   */
  protected override async attach(
    record: VaultRecord,
    thread: VaultThread,
  ): Promise<AttachedVault> {
    const vault: AttachedVault = new AttachedVault(
      record,
      thread,
      (event) => this.emit(event),
      (boards) => this.reopenReturned(vault, boards),
    );
    this.attached.set(vault.id, vault);
    // Its backends start syncing beside the open, never before it.
    void this.refreshSyncs();
    this.search.watchVault(vault.id, vault.boardList().map((board) => board.id));
    await this.carryOver(thread);
    await rail.seedRailLayout(this.options.appState, thread);
    vault.watchHealth();
    if (this.supervisor !== null) {
      vault.supervise(this.supervisor, () => this.restartVault(vault));
    }
    // A vault found half way through being encrypted carries on (#1484).
    void this.resumeEncryption(vault);
    return vault;
  }

  /**
   * Shows an attached vault in the window, remembered as the vault opened last. The vault shown
   * before is left: agents waiting to be let into it are refused, the person's views of its
   * boards close, and it is let go unless an agent works in it.
   */
  protected override async show(
    vault: AttachedVault,
    window: string = MAIN_WINDOW,
  ): Promise<AppSnapshot> {
    const session = this.session(window);
    const before = this.vaultAt(window);
    // One window shows a vault at a time: each change folder has one writer.
    if (this.shownElsewhere(vault.id, window)) throw new SessionRefusal("vault_elsewhere");
    session.shown = vault.id;
    // The host follows the first window's vault; the others it opened itself.
    if (window === MAIN_WINDOW) {
      this.emit({ type: "vault.shown", id: vault.id });
      this.painter?.vaultOpened(vault.id);
    }
    if (before !== null && before !== vault) {
      // The run in the vault this window leaves cannot be asked or answered any more (ADR-0541).
      this.agentRuns.release(window);
      if (window === MAIN_WINDOW) this.approvals.refuseAll();
      this.images.refuseBoards(
        before.boards,
        "the window moved to another vault before it painted the picture",
      );
      for (const board of before.boards) await this.closeView(board);
      await this.release(before);
    }
    await this.options.appState.putVault(rememberedRecord(vault.record, vault.thread));
    await this.options.appState.setSetting(statusKey(vault.id), null);
    // The vault the next start reopens is the first window's.
    if (window === MAIN_WINDOW) await this.options.appState.setSetting("vault.last", vault.id);
    return await this.snapshot(window);
  }

  /**
   * Lets a vault go once nothing holds it: it is not on screen, no agent is connected to its
   * boards, and no agent that just listed them is about to.
   */
  protected override async release(vault: AttachedVault): Promise<void> {
    const held = this.isShown(vault.id) || this.isRendered(vault.id) || vault.agents > 0 ||
      this.lingering.has(vault.id);
    if (held || this.attached.get(vault.id) !== vault) return;
    await this.detach(vault);
  }

  /**
   * The vault an agent works in: the one its scope names, attached again from the vault's
   * known folder when it was let go (the agent's grant names it), or the vault on screen when
   * its scope names none. One attached for an agent only lingers for AGENT_LINGER_MS.
   */
  protected override async agentVault(vault: string | null): Promise<AttachedVault> {
    if (vault === null) return this.vaultIn(null);
    const attached = this.attached.get(vault);
    if (attached !== undefined) return attached;
    let attaching = this.attaching.get(vault);
    if (attaching === undefined) {
      attaching = this.attachKnown(vault).finally(() => this.attaching.delete(vault));
      this.attaching.set(vault, attaching);
    }
    const found = await attaching;
    this.linger(found);
    return found;
  }

  /**
   * Attaches a vault this device knows by its id, from the folder it was last opened in.
   */
  protected async attachKnown(id: string): Promise<AttachedVault> {
    const record = await this.options.appState.getVault(id);
    if (record === undefined) {
      throw new NotFoundError({
        message: "that vault is not known on this computer",
        context: { what: "vault" },
      });
    }
    await this.vaultsLetGo();
    const thread = await this.startVault(record.path, false);
    // A different vault now in that folder is never taken for the one the agent may reach.
    if (thread.manifestId !== id) {
      await thread.close().catch((error) =>
        loggedFallback(error, undefined, "core", ...VAULT_WORKER_GONE)
      );
      throw new NotFoundError({
        message: `${record.name} is no longer at ${record.path}`,
        context: { what: "vault" },
      });
    }
    return this.attached.get(id) ?? await this.attach(record, thread);
  }

  /**
   * Keeps a vault attached for an agent that has not connected to a board yet, for
   * AGENT_LINGER_MS, then lets it go if nothing else holds it.
   */
  protected linger(vault: AttachedVault): void {
    clearTimeout(this.lingering.get(vault.id));
    this.lingering.set(
      vault.id,
      setTimeout(() => {
        this.lingering.delete(vault.id);
        void this.release(vault);
      }, AGENT_LINGER_MS),
    );
  }

  /**
   * Closes the person's view of a board, if one is open.
   */
  protected async closeView(board: string): Promise<void> {
    const opening = this.views.get(board);
    if (opening === undefined) return;
    this.views.delete(board);
    const view = await openedView(opening);
    view?.close();
    view?.client.close();
  }

  /**
   * Starts a vault worker on `folder`, granted its crash journal when the app keeps one. The
   * journal is named by the vault's id, read from its vault file or chosen for a new vault. The
   * worker begins loading as soon as its folders are known, while the key store is read (ADR-0434 §19).
   */
  protected async startVault(
    folder: string,
    create: boolean,
    encrypted = false,
  ): Promise<VaultThread> {
    const journals = this.options.journalFolder;
    if (create && encrypted) return await this.startEncryptedVault(folder, journals);
    const replica = this.replica;
    if (create) {
      const id = newId();
      const spawn = VaultSpawn.begin(folder, journalOf(journals, id));
      const device = await spawn.during(() => this.deviceSeeds.seedFor(id));
      return await startNewVault({ folder, replica, device, id, key: null, journals }, spawn);
    }
    const found = await vaultFileIn(folder);
    // An encrypted vault gets its key from the key store for this one start (#1483); one a newer
    // Notorious wrote opens read-only, with no crash journal (ADR-0408).
    const journal = found === null || isNewerVault(found) ? null : journalOf(journals, found.id);
    const spawn = VaultSpawn.begin(folder, journal);
    await spawn.during(() => checkRemembered(this.options.appState, found));
    const key = found?.encrypted === true
      ? await spawn.during(() => this.vaultKey(found.id))
      : null;
    const device = await spawn.during(() => this.deviceSeeds.seedFor(found?.id ?? newId()));
    return await VaultThread.start(folder, replica, device, false, journal, key, null, spawn);
  }

  /**
   * Makes a new vault that is encrypted from its first file (#1484, ADR-0340). The vault's id is
   * chosen here so its key can be made and kept under it before anything is written: if the key
   * store cannot keep it, no vault is made and nothing is created. A vault that fails to make
   * after its key was kept takes the key back.
   */
  protected async startEncryptedVault(
    folder: string,
    journals: string | undefined,
  ): Promise<VaultThread> {
    const encryptions = this.encryptionsOrRefuse();
    const id = newId();
    const spawn = VaultSpawn.begin(folder, journalOf(journals, id));
    const key = await spawn.during(() => encryptions.makeKey(id));
    const device = await spawn.during(() => this.deviceSeeds.seedFor(id));
    const vault = { folder, replica: this.replica, device, id, key, journals };
    return await startNewVault(vault, spawn, () => encryptions.discardKey(id));
  }

  /**
   * The part that keeps the encrypted vaults' keys and conversions, or a refusal where the core
   * has none to give.
   */
  protected override encryptionsOrRefuse(): VaultEncryptions {
    const encryptions = this.encryptions;
    if (encryptions === null) throw vaultClosed("Encrypted vaults need the key store");
    return encryptions;
  }

  /**
   * The key of the encrypted vault `id`, from the key store. A key the store does not hold, and a
   * store that cannot be reached, each refuse the vault by name before its worker starts, and
   * neither opens the vault as empty.
   */
  protected override async vaultKey(id: string): Promise<Uint8Array> {
    const secrets = this.secrets;
    if (secrets === null || !secrets.available) {
      throw new VaultRefusal("key_unreachable", KEY_MESSAGES["key_unreachable"] ?? "");
    }
    let key: Uint8Array | null;
    try {
      key = await secrets.vaultKey(id);
    } catch (error) {
      // The store failed with a sentence of its own; it is logged and the vault refused.
      if (!(error instanceof IOError || error instanceof NotSupportedError)) throw error;
      logFailure(error);
      throw new VaultRefusal("key_unreachable", KEY_MESSAGES["key_unreachable"] ?? "");
    }
    if (key === null) throw new VaultRefusal("key_missing", KEY_MESSAGES["key_missing"] ?? "");
    return key;
  }

  /**
   * Opens the vault opened last, if it is still there. Answers whether one opened.
   */
  reopenLast(): Promise<boolean> {
    // From the moment it is asked, the page shows the launch screen (S-LAUNCH); the vault's
    // name joins it once it is read, and the page reads the app's state again at the end.
    this.opening = "";
    return this.reopen().finally(() => {
      this.opening = null;
      this.emit({ type: "app.changed" });
    });
  }

  /**
   * Opens the vault opened last, unless the person asked for the launcher on every launch
   * (S-SETTINGS, General). A vault moved or deleted since is left for the person to find again.
   */
  protected async reopen(): Promise<boolean> {
    const { launch } = await readPreferences(this.options.appState);
    if (launch === "launcher") return false;
    const last = await this.options.appState.getSetting("vault.last");
    const record = typeof last === "string"
      ? await this.options.appState.getVault(last)
      : undefined;
    if (record === undefined) return false;
    this.opening = record.name;
    try {
      await this.open(record.path, false);
      return true;
    } catch (error) {
      // A vault moved or deleted since is left for the person to find again; why it did not
      // open is logged unless it was a refusal.
      logFailure(error);
      return false;
    }
  }

  /**
   * An attached vault by id, or the vault on screen for null; a thrown error naming the
   * problem when there is none.
   */
  protected override vaultIn(vault: string | null, window: string = MAIN_WINDOW): AttachedVault {
    const found = vault === null ? this.vaultAt(window) : this.attached.get(vault) ?? null;
    if (found === null) {
      throw vaultClosed(vault === null ? "no vault is open" : "that vault is not open");
    }
    return found;
  }
}
