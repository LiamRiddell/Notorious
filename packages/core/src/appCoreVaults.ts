/**
 * @module
 *
 * The core's activity, connections, vault creation, encryption, unlocking and opening.
 */
import { logFailure } from "./failureLog.ts";
import { loggedFallback } from "@notorious/validation/errorReports";
import {
  ArgumentError,
  InvalidOperationError,
  NotFoundError,
  NotSupportedError,
} from "@notorious/validation/errors";
import { basename, join } from "@std/path";
import { canonicalFolder } from "./vaultLocations.ts";
import { readRelationshipsMessage } from "@notorious/collaboration-server";
import { type ActivityEntry, type ConnectionsBatch, MAX_ACTIVITY_PAGE } from "@notorious/protocol";
import { isWithin, type VaultRecord } from "@notorious/vault";
import {
  isRenderName,
  isWindowName,
  MAIN_WINDOW,
  MAX_SESSIONS,
  SessionRefusal,
  WindowSession,
} from "./windowSession.ts";
import { type ConnectionsRead, readConnectionsMessage } from "./connectionFeed.ts";
import { AttachedVault } from "./attachedVault.ts";
import { isVaultName } from "./vaultNames.ts";
import { VaultThread } from "./vaultThread.ts";
import { VAULT_WORKER_GONE, VaultRefusal } from "./vaultRefusals.ts";
import { type BoardSummary, readSummary, readSummaryMessage, summaryKey } from "./boardSummary.ts";
import { VaultEncryptions, vaultKeyBytes } from "./vaultEncryption.ts";
import {
  ACTIVITY_SNAPSHOT_ENTRIES,
  type ActivityFilter,
  ActivityLog,
  mergeThreads,
  readActivityMessage,
  threadRecordsOf,
} from "./activityLog.ts";
import { FolderRefusal, KEY_MESSAGES, statusKey } from "./vaultStatus.ts";
import {
  type ActivityListing,
  type AppSnapshot,
  stateOf,
  VAULT_ID,
  vaultClosed,
} from "./appCoreTypes.ts";
import { AppCoreSettings } from "./appCoreSettings.ts";

/**
 * The core's activity, connections, vault creation, encryption, unlocking and opening.
 */
export abstract class AppCoreVaults extends AppCoreSettings {
  protected abstract attach(record: VaultRecord, thread: VaultThread): Promise<AttachedVault>;
  protected abstract detach(vault: AttachedVault): Promise<void>;
  protected abstract encryptionsOrRefuse(): VaultEncryptions;
  protected abstract queued<Result>(run: () => Promise<Result>): Promise<Result>;
  protected abstract release(vault: AttachedVault): Promise<void>;
  protected abstract show(vault: AttachedVault, window?: string): Promise<AppSnapshot>;
  protected abstract startShown(
    path: string,
    folder: string,
    create: boolean,
    expect: string | undefined,
    encrypted?: boolean,
  ): Promise<VaultThread>;
  protected abstract stillAt(vault: AttachedVault): Promise<boolean>;
  protected abstract vaultKey(id: string): Promise<Uint8Array>;
  abstract vaultsLetGo(): Promise<void>;
  protected abstract visibleSessions(): number;
  protected abstract whyNotOpened(
    error: unknown,
    vault: string,
    folder: string,
  ): Promise<SessionRefusal>;

  /**
   * Handles a message on a board's summary port: the changes a batch committed, or a summary.
   */
  protected override fromBoardWorker(board: string, vault: string, data: unknown): void {
    const relationships = readRelationshipsMessage(data, board);
    if (relationships !== null) {
      // An index of a board removed meanwhile, or of a vault no longer attached, is dropped.
      if (this.attached.get(vault)?.has(board) !== true) return;
      void this.relationshipFiles.write(vault, board, relationships)
        .catch((error) => logFailure(error));
      return;
    }
    const batch = readConnectionsMessage(data, board);
    if (batch !== null) {
      // A report from a board removed meanwhile, or of a vault no longer attached, is dropped.
      if (this.attached.get(vault)?.has(board) !== true) return;
      this.connections.add(batch);
      this.emit({ type: "board.connections", batch });
      return;
    }
    const changes = readActivityMessage(data, board);
    if (changes === null) {
      void this.keepSummary(board, vault, data);
      return;
    }
    // Changes from a board removed meanwhile, or of a vault no longer attached, are dropped.
    if (changes.length === 0 || this.attached.get(vault)?.has(board) !== true) return;
    const entries = this.activityOf(vault).add(changes);
    this.emit({ type: "activity.added", vault, entries });
    this.search.changed(vault, board, changes);
    // The threads are kept in the vault, so they outlive the core; a save that fails shows in
    // the vault's health, and the stream keeps them meanwhile.
    void this.attached.get(vault)?.thread.recordThreads(threadRecordsOf(changes))
      .catch((error) => loggedFallback(error, undefined, "core", ...VAULT_WORKER_GONE));
  }

  /**
   * The activity stream of `vault`, made empty the first time it is asked for.
   */
  protected override activityOf(vault: string): ActivityLog {
    let log = this.activity.get(vault);
    if (log === undefined) {
      log = new ActivityLog();
      this.activity.set(vault, log);
    }
    return log;
  }

  /**
   * The latest entries of an attached vault's activity stream, newest last, for the
   * `activity/<vault>` topic's snapshot; null for a vault the core does not hold open.
   */
  activitySnapshot(vault: string, window: string = MAIN_WINDOW): ActivityEntry[] | null {
    if (!this.attached.has(vault)) return null;
    // A window beyond the first follows the activity of its own vault only.
    if (window !== MAIN_WINDOW && this.session(window).shown !== vault) return null;
    return this.activity.get(vault)?.latest(ACTIVITY_SNAPSHOT_ENTRIES) ?? [];
  }

  /**
   * The first event of a board's `connections/<board>` topic: the board and its change number
   * now; null for a board the open vault does not hold.
   */
  connectionsSnapshot(
    board: string,
    window: string = MAIN_WINDOW,
  ): { readonly board: string; readonly seq: number } | null {
    if (this.vaultAt(window)?.has(board) !== true) return null;
    return { board, seq: this.connections.seq(board) };
  }

  /**
   * A board's recent connector events for an agent, only when the board is one of the vault the
   * agent's scope names (the one on screen when it names none); null for any other board, so an
   * agent out of its vault is told nothing.
   */
  async agentConnections(board: string, vault: string | null): Promise<ConnectionsRead | null> {
    const attached = await this.agentVault(vault);
    if (!attached.has(board)) return null;
    return this.connections.read(board);
  }

  /**
   * Calls `listener` with each batch of connector events on a board of the agent's vault from now
   * on. Answers the function that stops it, or null for a board outside the vault or when the
   * board's feed is full.
   */
  async agentListenConnections(
    board: string,
    vault: string | null,
    listener: (batch: ConnectionsBatch) => void,
  ): Promise<(() => void) | null> {
    const attached = await this.agentVault(vault);
    if (!attached.has(board)) return null;
    return this.connections.listen(board, listener);
  }

  /**
   * The entries of an attached vault's stream that `filter` matches, newest first, and the
   * threads that changed the board it names (or every thread, naming none): those in the stream
   * first, then those the vault's thread index keeps from before. Null for a vault the core
   * does not hold open.
   */
  async activityList(
    vault: string,
    filter: ActivityFilter,
  ): Promise<ActivityListing | null> {
    const attached = this.attached.get(vault);
    if (attached === undefined) return null;
    const log = this.activity.get(vault);
    const live = log?.threadsOn(filter.board) ?? [];
    // The index answers what earlier sessions recorded, and where each thread's work stands; a
    // vault worker that fails answers only the stream's threads, as open, rather than nothing.
    const saved = await attached.thread.listThreads(filter.board, MAX_ACTIVITY_PAGE)
      .catch((error) => loggedFallback(error, [], "core", ...VAULT_WORKER_GONE));
    const threads = mergeThreads(live, saved.map((thread) => thread.id), MAX_ACTIVITY_PAGE);
    const known = new Map(saved.map((summary) => [summary.id, stateOf(summary)]));
    const states = threads.map((thread) =>
      known.get(thread) ?? { thread, state: "open" as const, stateAt: null }
    );
    return { entries: log?.list(filter) ?? [], threads, states };
  }

  /**
   * Keeps a summary a board worker sent and tells the page. Its edit time is now when the
   * board changed, and the last one kept when it was only opened. A summary for a board that
   * was removed, or of a vault no longer attached, is dropped, so it leaves nothing behind.
   */
  protected async keepSummary(board: string, vault: string, data: unknown): Promise<void> {
    const sent = readSummaryMessage(data, board);
    const current = () => this.attached.get(vault)?.has(board) === true;
    if (sent === null || !current()) return;
    // A summary is a convenience: app state that refuses the write leaves the card as it was
    // rather than failing anything, and the next change tries again.
    try {
      const key = summaryKey(board);
      const before = readSummary(await this.options.appState.getSetting(key));
      const editedAt = sent.edited ? new Date().toISOString() : before?.editedAt ?? null;
      // An edit, by a person or an agent, keeps the background previews waiting and puts that
      // board in line for a new picture (ADR-0280, #3973).
      if (sent.edited) this.painter?.noteActivity(board);
      const summary: BoardSummary = { ...sent.summary, editedAt };
      if (!current()) return;
      await this.options.appState.setSetting(key, JSON.stringify(summary));
      this.emit({ type: "vault.summary", vault, board, summary });
    } catch (error) {
      // The next change tries again; why this one failed is logged.
      logFailure(error);
    }
  }

  /**
   * Makes a new vault called `name` inside `location`, and opens it.
   */
  async createVault(
    name: string,
    location: string,
    window: string = MAIN_WINDOW,
    encrypted = false,
  ): Promise<AppSnapshot> {
    // Only the first window makes vaults: a later window shows one vault for its life.
    this.session(window);
    if (window !== MAIN_WINDOW) {
      throw new InvalidOperationError({
        message: "Make a new vault from the first window; this window shows one vault",
      });
    }
    const clean = name.trim();
    if (!isVaultName(clean)) {
      throw new ArgumentError({
        message:
          'a vault name is 1 to 100 characters, without < > : " / \\ | ? or *, not ending in ' +
          "a dot, and not a name Windows keeps for a device, such as CON",
        context: { argument: "name" },
      });
    }
    const place = await this.personChose(location, "Choose where to make the vault");
    const inside = await this.vaultHolding(place);
    if (inside !== null) {
      throw new FolderRefusal("inside_vault", `This folder is inside the vault ${inside}`);
    }
    try {
      await Deno.mkdir(place, { recursive: true });
    } catch (error) {
      if (
        error instanceof Deno.errors.PermissionDenied || error instanceof Deno.errors.NotCapable
      ) {
        throw new FolderRefusal("cant_write", "Windows won't let Notorious write to this folder");
      }
      throw error;
    }
    return await this.open(join(place, clean), true, undefined, MAIN_WINDOW, encrypted);
  }

  /**
   * Turns the vault the window shows into an encrypted one while it stays open (#1484, ADR-0340).
   * The vault's key is the one kept for it, or a new one kept first; if it cannot be kept nothing
   * is changed. Sealing then goes on in the background, and this answers as soon as it has begun.
   * A vault that syncs to a backend is refused by name: the backend's files were sealed before the
   * vault was, and the person is told what to do. A conversion that stopped is carried on by
   * asking again.
   */
  async encryptVault(window: string = MAIN_WINDOW): Promise<AppSnapshot> {
    const vault = this.vaultAt(window);
    if (vault === null) throw vaultClosed("Open a vault first");
    const encryptions = this.encryptionsOrRefuse();
    if (vault.thread.encryption === "encrypted") {
      throw new InvalidOperationError({ message: "This vault is encrypted already." });
    }
    if (vault.thread.encryption === "plain" && await this.syncsTo(vault.id)) {
      throw new InvalidOperationError({
        message: "Nothing was changed. This vault syncs to a storage backend, whose files were " +
          "sealed before this vault was. Remove the backend in Settings, Storage (the files " +
          "there stay), encrypt the vault, then add the backend again to an empty folder.",
      });
    }
    const key = await encryptions.keyToEncrypt(vault.id);
    await encryptions.begin(vault.thread, vault.id, key);
    return await this.snapshot(window);
  }

  /**
   * Whether the vault has a storage backend on this device, paused or not.
   */
  protected async syncsTo(vault: string): Promise<boolean> {
    const kept = await this.syncing?.kept() ?? [];
    return kept.some((backend) => backend.vault === vault);
  }

  /**
   * Carries on a conversion the vault was found in the middle of when it opened, with the key kept
   * for it. A failure is logged: the vault stays a mix of sealed and plain files, which opens, and
   * Settings offers to carry on.
   */
  protected async resumeEncryption(vault: AttachedVault): Promise<void> {
    if (!vault.thread.resumable || this.encryptions === null) return;
    try {
      await this.encryptions.begin(vault.thread, vault.id, await this.vaultKey(vault.id));
    } catch (error) {
      logFailure(error);
    }
  }

  /**
   * The key of the encrypted vault the window shows, as text, for the person to copy to another
   * device. It answers the window that asked and no one else, and only for an encrypted vault.
   */
  protected async showVaultKey(window: string): Promise<string> {
    const vault = this.vaultAt(window);
    if (vault === null) throw vaultClosed("Open a vault first");
    if (vault.thread.encryption === "plain") {
      throw new InvalidOperationError({ message: "This vault is not encrypted." });
    }
    return await this.encryptionsOrRefuse().show(vault.id);
  }

  /**
   * Opens the file the keys of the models are kept in with the person's passphrase, or makes it
   * with that one the first time (#1462, ADR-0352), and moves the keys an earlier version left in
   * the interim file into it. Only a Linux computer with no running keyring has such a file; any
   * other core refuses by name. A passphrase that does not open the file is refused by name and
   * the file stays shut.
   */
  async unlockKeys(passphrase: string): Promise<void> {
    const unlocking = this.options.keyStore?.unlocking;
    if (unlocking === undefined) {
      throw new NotSupportedError({
        message: "The keys of your models are not kept in a file that needs a passphrase.",
      });
    }
    await unlocking.unlock(passphrase);
    // The models that waited for the key file are carried over now.
    await this.models?.resume();
  }

  /**
   * Opens a locked vault from the recent list with a key copied from a device that opens it
   * (#1484). The key is tried on the vault before it is kept: a key that is not the vault's is
   * refused by name, nothing is kept and nothing is changed. A vault that is not encrypted is
   * never given a key.
   */
  async unlockVault(
    vault: string,
    key: string,
    window: string = MAIN_WINDOW,
  ): Promise<AppSnapshot> {
    this.session(window);
    const encryptions = this.encryptionsOrRefuse();
    const record = await this.options.appState.getVault(vault);
    if (record === undefined) {
      throw new NotFoundError({
        message: "that vault is not known on this computer",
        context: { what: "vault" },
      });
    }
    const bytes = vaultKeyBytes(key);
    await this.tryKey(record, bytes);
    await encryptions.keepGiven(vault, key);
    await this.options.appState.setSetting(statusKey(vault), null);
    return await this.openVault(record.path, vault, window);
  }

  /**
   * Starts the vault with the key, to see whether it is the vault's, and lets it go again. A key
   * that is not, and a vault that needs none, are each refused by name.
   */
  protected async tryKey(record: VaultRecord, key: Uint8Array): Promise<void> {
    await this.vaultsLetGo();
    let probe: VaultThread;
    try {
      const device = await this.deviceSeeds.seedFor(record.id);
      probe = await VaultThread.start(record.path, this.replica, device, false, null, key);
    } catch (error) {
      if (error instanceof VaultRefusal && error.problem === "other_key") {
        throw new InvalidOperationError({ message: KEY_MESSAGES["other_key"] ?? "", cause: error });
      }
      throw error;
    }
    await probe.close().catch((error) =>
      loggedFallback(error, undefined, "core", ...VAULT_WORKER_GONE)
    );
    if (probe.manifestId !== record.id) {
      throw new FolderRefusal("wrong_vault", `This folder no longer holds ${record.name}`);
    }
    if (probe.encryption === "plain") {
      throw new InvalidOperationError({
        message: "This vault is not encrypted, so it needs no key.",
      });
    }
  }

  /**
   * The name of the known vault whose folder holds `folder`, or null.
   */
  protected async vaultHolding(folder: string): Promise<string | null> {
    const resolved = await canonicalFolder(folder)
      .catch((error) => loggedFallback(error, folder, "core", Deno.errors.NotFound));
    for (const record of await this.options.appState.listVaults()) {
      if (resolved === record.path || isWithin(record.path, resolved)) return record.name;
    }
    return null;
  }

  /**
   * Opens the vault in `path`.
   */
  async openVault(
    path: string,
    expect?: string,
    window: string = MAIN_WINDOW,
  ): Promise<AppSnapshot> {
    this.session(window);
    const folder = await this.personChose(path, "Choose the vault's folder");
    const held = await this.heldElsewhere(folder);
    if (held !== null) return await this.openInWindow(held, window);
    // A window beyond the first shows one vault for its whole life: another is opened in a
    // window of its own, and only a vault the person already knows.
    if (window !== MAIN_WINDOW) return await this.openBeside(folder, window);
    return await this.open(folder, false, expect);
  }

  /**
   * A window beyond the first was asked to open the vault in `folder`: it is opened in a window
   * of its own when the recent list holds it, and refused otherwise.
   */
  protected async openBeside(folder: string, window: string): Promise<AppSnapshot> {
    const wanted = await canonicalFolder(folder)
      .catch((error) => loggedFallback(error, folder, "core", Deno.errors.NotFound));
    for (const record of await this.options.appState.listVaults()) {
      const there = await canonicalFolder(record.path)
        .catch((error) => loggedFallback(error, record.path, "core", Deno.errors.NotFound));
      if (there === wanted) return await this.openInWindow(record.id, window);
    }
    throw new InvalidOperationError({
      message: "Open a vault that is not on your list from the first window",
    });
  }

  /**
   * Shows the vault in `path` in a window. A vault already attached (an agent works in it) is
   * shown as it is; otherwise its worker starts. The vault the window showed before stays
   * attached while an agent works in it, and is let go otherwise. Vaults open one at a time,
   * whichever window asks.
   */
  protected open(
    path: string,
    create: boolean,
    expect?: string,
    window: string = MAIN_WINDOW,
    encrypted = false,
  ): Promise<AppSnapshot> {
    return this.queued(() => this.openNow(path, create, expect, window, encrypted));
  }

  protected async openNow(
    path: string,
    create: boolean,
    expect: string | undefined,
    window: string,
    encrypted = false,
  ): Promise<AppSnapshot> {
    this.session(window);
    const folder = await canonicalFolder(path)
      .catch((error) => loggedFallback(error, path, "core", Deno.errors.NotFound));
    const attached = [...this.attached.values()].find((vault) => vault.record.path === folder);
    if (attached !== undefined && !create && (expect === undefined || attached.id === expect)) {
      return await this.show(attached, window);
    }
    const thread = await this.startShown(path, folder, create, expect, encrypted);
    const same = this.attached.get(thread.manifestId);
    if (same !== undefined && (await this.stillAt(same))) {
      // The same vault reached through another spelling of its path is shown as it is; a copy
      // of an attached vault, with the same identity in another folder, is refused by name.
      await thread.close().catch((error) =>
        loggedFallback(error, undefined, "core", ...VAULT_WORKER_GONE)
      );
      if (same.record.path !== folder && (await canonicalFolder(same.record.path)) !== folder) {
        throw new InvalidOperationError({
          message: `${same.record.name} is already open from ${same.record.path}`,
        });
      }
      return await this.show(same, window);
    }
    // A vault another window shows is never replaced under it, wherever it was found.
    if (same !== undefined && this.shownElsewhere(same.id, window)) {
      await thread.close().catch((error) =>
        loggedFallback(error, undefined, "core", ...VAULT_WORKER_GONE)
      );
      throw new SessionRefusal("vault_elsewhere");
    }
    // A vault found at a new place (Locate after it was moved) replaces the copy held at the
    // old one; the edits that could not be saved there carry over to the new place.
    if (same !== undefined) await this.detach(same);
    const record: VaultRecord = {
      id: thread.manifestId,
      path: folder,
      name: basename(folder) || folder,
      lastOpened: new Date().toISOString(),
    };
    return await this.show(await this.attach(record, thread), window);
  }

  /**
   * Gives a window beyond the first its session, showing the vault `vault` from `folder` (#246,
   * ADR-0271). The vault must be on this device's recent list at that folder and be shown by no
   * other window; a window name already in use or past sixteen windows is refused. Any failure
   * leaves no session behind, and each refusal has a fixed reason.
   */
  async openWindow(window: string, vault: string, folder: string): Promise<void> {
    // Only the core names a render window, and only `openRender` gives one a session.
    if (!isWindowName(window) || window === MAIN_WINDOW || isRenderName(window)) {
      throw new SessionRefusal("bad_window");
    }
    if (this.sessions.has(window)) throw new SessionRefusal("window_exists");
    if (this.visibleSessions() >= MAX_SESSIONS) throw new SessionRefusal("too_many_windows");
    if (!VAULT_ID.test(vault)) throw new SessionRefusal("unknown_vault");
    // Claimed before anything waits, so two calls for one name or past the limit cannot both pass.
    const session = new WindowSession(window);
    this.sessions.set(window, session);
    try {
      const record = await this.options.appState.getVault(vault);
      if (record === undefined || record.path !== folder) throw new SessionRefusal("unknown_vault");
      await this.queued(async () => {
        if (this.shownElsewhere(vault, window)) throw new SessionRefusal("vault_elsewhere");
        await this.openNow(record.path, false, vault, window);
      });
    } catch (error) {
      // A session that did not get its vault is gone, and so is anything it started.
      this.sessions.delete(window);
      session.ended = true;
      session.shown = null;
      const attached = this.attached.get(vault);
      if (attached !== undefined) void this.release(attached);
      throw await this.whyNotOpened(error, vault, folder);
    }
  }
}
