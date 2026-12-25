/**
 * @module
 *
 * The core's image copies, exports in progress, dialogs, closing, folders and recent boards.
 */
import { loggedFallback } from "@notorious/validation/errorReports";
import {
  InvalidOperationError,
  NotFoundError,
  NotSupportedError,
  UnauthorizedError,
} from "@notorious/validation/errors";
import { dirname, resolve } from "@std/path";
import { canonicalFolder } from "./vaultLocations.ts";
import {
  type BoardCameraView,
  type BoardPreviewView,
  type DeviceStateRead,
  type ImageAnswer,
  readHref,
} from "@notorious/protocol";
import { isWithin, type VaultRecord } from "@notorious/vault";
import { NO_WINDOWS, WINDOW_REFUSAL_TEXT, type WindowPort } from "./windowPort.ts";
import { MAIN_WINDOW } from "./windowSession.ts";
import { openedView } from "./openedViews.ts";
import { AttachedVault } from "./attachedVault.ts";
import { VAULT_WORKER_GONE } from "./vaultRefusals.ts";
import {
  type FolderChoice,
  type FolderDialogPort,
  NO_FOLDER_DIALOG,
  type SaveChoice,
} from "./folderDialogPort.ts";
import { type RenderOutcome } from "@notorious/mcp-gateway";
import { NO_WINDOW } from "./imageRequests.ts";
import { type Reach } from "./agentApprovals.ts";
import { reachScope } from "./agentPermissions.ts";
import { type ExportResult } from "./exportThread.ts";
import { cameraKey, readCamera, writeCamera } from "./boardCamera.ts";
import * as rail from "./railLayoutVault.ts";
import {
  putFirst,
  readRecentBoards,
  recentBoardsSetting,
  writeRecentBoards,
} from "./recentBoards.ts";
import { FolderRefusal } from "./vaultStatus.ts";
import {
  type AppSnapshot,
  type CloseCheck,
  MAX_NAMED_AGENTS,
  MAX_WINDOW_VAULTS,
  shownBoardSetting,
  VAULT_ID,
} from "./appCoreTypes.ts";
import { AppCoreWindows } from "./appCoreWindows.ts";

/**
 * The core's image copies, exports in progress, dialogs, closing, folders and recent boards.
 */
export abstract class AppCoreDialogs extends AppCoreWindows {
  protected abstract holdsBoard(board: string, window?: string): boolean;
  protected abstract vaultIn(vault: string | null, window?: string): AttachedVault;

  /**
   * Answers `board.clipboard.copy_image`: the input is read before any window is asked, and a
   * board no window shows is painted by the render window (#564, ADR-0273).
   */
  protected override async copyImage(
    command: string,
    board: string,
    input: unknown,
    vault: string | null,
    visible?: readonly string[],
  ): Promise<RenderOutcome> {
    const early = this.images.precheck(command, input);
    if (early !== null) return early;
    return await this.painted(
      board,
      vault,
      () => this.images.request(command, board, input, visible),
      (code, message) => ({ ok: false, code, message }),
    );
  }

  /**
   * Runs `run` once a window can paint `board`: the window that follows it, or else the hidden
   * render window, held until `run` is done (#564, ADR-0273). `refuse` makes the result when no
   * window can: `no_board`, or `rate_limited` when pictures are already waiting for the render
   * window. A vault shown by a visible window is painted by that window as before; the render
   * window never takes it, and it opens only for a board the agent's vault holds.
   */
  protected override async painted<Result>(
    board: string,
    vault: string | null,
    run: () => Promise<Result>,
    refuse: (code: "no_board" | "rate_limited", message: string) => Result,
  ): Promise<Result> {
    // A render window on this board is joined, not just used: its lease keeps it open for the
    // whole picture, or its 2 s linger from an earlier picture would close it mid-paint.
    if (this.images.showing(board) && this.render?.board !== board) return await run();
    const holder = vault ?? this.vault?.id ?? this.vaultOfBoard(board)?.id ?? null;
    if (this.render === null || holder === null) return refuse("no_board", NO_WINDOW);
    const got = await this.render.acquire(holder, board);
    if (!got.ok) return refuse(got.reason === "busy" ? "rate_limited" : "no_board", got.message);
    try {
      return await run();
    } finally {
      got.lease.release();
    }
  }

  /**
   * Stops the export under way in `window`, if one runs and has not begun writing its file: its
   * painting stops and nothing is written. Answers whether one was stopped; an export already
   * writing finishes whole and answers false.
   */
  cancelExport(window: string = MAIN_WINDOW): boolean {
    const running = this.exportRuns.get(window);
    if (running === undefined || running.run.writing || running.run.signal.aborted) return false;
    running.stop();
    return true;
  }

  /**
   * A board's name for a file or a title, "Board" for one the vault does not list.
   */
  protected override boardName(board: string): string {
    return this.boards().find((entry) => entry.id === board)?.name ?? "Board";
  }

  /**
   * The window's picture for an agent, or why it has none. An answer to a request no longer
   * waiting changes nothing.
   */
  answerImage(answer: ImageAnswer): void {
    this.images.answer(answer);
  }

  /**
   * The scope a reach gives in the vault `asked`, or null when its board or project is gone or
   * that vault is no longer the one on screen (#843).
   */
  protected override scopeOf(
    reach: Reach,
    target: string | null,
    asked: string,
  ): ReturnType<typeof reachScope> {
    return this.vault?.id === asked ? reachScope(reach, target, asked, this.vault.entries) : null;
  }

  /**
   * The folder dialog, made on first use.
   */
  protected override dialog(): FolderDialogPort {
    this.folderDialog ??= this.options.folderDialog ?? NO_FOLDER_DIALOG;
    return this.folderDialog;
  }

  /**
   * Shows Windows' own folder dialog and answers the chosen folder, or null when the person
   * canceled (dialogThread.ts).
   */
  /**
   * Opens File Explorer with `path` selected (Show in File Explorer). Only the open vault and
   * what is inside it, a recent vault's folder, and what an export wrote this session may be
   * shown; anything else is refused by name.
   */
  async showInExplorer(
    path: string,
    window: string = MAIN_WINDOW,
  ): Promise<{ readonly shown: boolean }> {
    const wanted = resolve(path);
    const open = this.vaultAt(window)?.record.path;
    const recent = (await this.options.appState.listVaults()).map((record) => record.path);
    const allowed = (open !== undefined && isWithin(open, wanted)) ||
      recent.includes(wanted) ||
      [...this.exported].some((folder) => isWithin(folder, wanted));
    if (!allowed) {
      throw new UnauthorizedError({
        message: "Notorious shows only its vaults and what it exported in File Explorer",
      });
    }
    return { shown: await this.dialog().show(wanted) };
  }

  /**
   * Opens a web page or an email address in the default browser or mail program (#226, ADR-0119).
   * Only `https:`, `http:` and `mailto:` addresses in the form `readHref` keeps are opened; a
   * block link, another scheme or anything else is refused by name, as it is where no window can
   * open links. Answers `shown: false` when the system could not open it, and refuses by name
   * where the host has no library to open links with (ADR-0676).
   */
  async openLink(href: string): Promise<{ readonly shown: boolean }> {
    const read = readHref(href);
    if (read === undefined || read.startsWith("notorious:")) {
      throw new NotSupportedError({
        message: "Notorious opens only web pages and email addresses in other programs",
      });
    }
    const dialog = this.dialog();
    const open = dialog.open;
    if (open === undefined || dialog.linksAvailable === false) {
      throw new NotSupportedError({ message: "links can't be opened from here" });
    }
    return { shown: await open.call(dialog, read) };
  }

  /**
   * What closing the window now would lose or interrupt (app-flows.md, section 14): changes
   * the vault can't save, and agents holding locks on an open board.
   */
  /**
   * The port that opens a vault in a window of its own, or the one that has none.
   */
  protected override windowPort(): WindowPort {
    return this.options.windows ?? NO_WINDOWS;
  }

  /**
   * The host says which vaults other windows hold and whether one more window can open. Only
   * well formed vault ids are kept, each once and at most sixteen, so a host that is wrong cannot
   * fill the snapshot, and the page hears of a change at once.
   */
  windowsChanged(
    state: { readonly canOpen: boolean; readonly elsewhere: readonly unknown[] },
  ): void {
    const ids = new Set<string>();
    for (const id of state.elsewhere) {
      if (typeof id === "string" && VAULT_ID.test(id)) ids.add(id);
      if (ids.size >= MAX_WINDOW_VAULTS) break;
    }
    const elsewhere = [...ids].sort();
    const before = this.windowsState;
    const same = before.canOpen === (state.canOpen === true) &&
      before.elsewhere.length === elsewhere.length &&
      before.elsewhere.every((id, index) => id === elsewhere[index]);
    if (same) return;
    this.windowsState = { canOpen: state.canOpen === true, elsewhere };
    this.emit({ type: "app.changed" });
  }

  /**
   * Shows a vault the person knows in a window of its own, or brings forward the window that
   * holds it (#246, ADR-0269). The vault must be on this device's recent list: a folder named by
   * anyone else is never opened this way. The vault on screen here is left as it is. A refusal
   * is thrown with its fixed reason in words.
   */
  async openInWindow(vault: string, window: string = MAIN_WINDOW): Promise<AppSnapshot> {
    this.session(window);
    const record = VAULT_ID.test(vault) ? await this.options.appState.getVault(vault) : undefined;
    if (record === undefined) {
      throw new NotFoundError({
        message: WINDOW_REFUSAL_TEXT.unknown_vault,
        context: { what: "vault" },
      });
    }
    if (this.session(window).shown === record.id) return await this.snapshot(window);
    const outcome = await this.windowPort().openVault(record.id, record.path);
    if (outcome.kind === "refused") {
      throw new InvalidOperationError({
        message: WINDOW_REFUSAL_TEXT[outcome.reason],
        context: { reason: outcome.reason },
      });
    }
    return await this.snapshot(window);
  }

  /**
   * The id of the vault another window holds when `folder` is its folder, or null: opening it
   * here would put a second writer on a change folder, so the window that holds it is brought
   * forward instead.
   */
  protected async heldElsewhere(folder: string): Promise<string | null> {
    if (this.windowsState.elsewhere.length === 0) return null;
    const recent = await this.options.appState.listVaults();
    const wanted = await canonicalFolder(folder)
      .catch((error) => loggedFallback(error, folder, "core", Deno.errors.NotFound));
    for (const record of recent) {
      if (!this.windowsState.elsewhere.includes(record.id)) continue;
      const there = await canonicalFolder(record.path)
        .catch((error) => loggedFallback(error, record.path, "core", Deno.errors.NotFound));
      if (there === wanted) return record.id;
    }
    return null;
  }

  /**
   * Has the next window ask whether to close, after Windows closed one without asking.
   */
  askToClose(): void {
    this.closeAsked = true;
    this.emit({ type: "app.changed" });
  }

  /**
   * The window has asked; the next one need not.
   */
  closeAskSeen(): null {
    this.closeAsked = false;
    return null;
  }

  async closeCheck(): Promise<CloseCheck> {
    // Every attached vault counts, not only the one on screen: closing saves them all.
    let unsaved = this.stranded.size > 0;
    for (const vault of this.attached.values()) {
      const health = await vault.thread.health()
        .catch((error) => loggedFallback(error, vault.health, "core", ...VAULT_WORKER_GONE));
      if (health.saveProblem !== null || health.reach !== "ok") unsaved = true;
    }
    const agents = new Set<string>();
    for (const [board, opening] of this.views) {
      const view = await openedView(opening);
      for (const lock of view?.client.locks(board) ?? []) {
        if (lock.holder.kind === "agent") agents.add(lock.holder.name.slice(0, 80));
      }
    }
    return { unsaved, agents: [...agents].sort().slice(0, MAX_NAMED_AGENTS) };
  }

  /**
   * Remembers a folder an export wrote, so Show in File Explorer may open it.
   */
  protected override wrote(result: ExportResult): ExportResult {
    this.exported.add(resolve(result.folder));
    return result;
  }

  /**
   * Shows the system's folder dialog and answers the folder the person chose, or null when
   * they canceled. The folder is kept as one the person chose (ADR-0170).
   */
  async chooseFolder(request: FolderChoice): Promise<string | null> {
    const chosen = await this.dialog().choose(request);
    if (chosen !== null) await this.keepChosen(chosen);
    return chosen;
  }

  /**
   * Keeps `folder`, resolved, as one the person chose in a system dialog this run.
   */
  protected async keepChosen(folder: string): Promise<void> {
    const resolved = await canonicalFolder(folder)
      .catch((error) => loggedFallback(error, resolve(folder), "core", Deno.errors.NotFound));
    this.chosen.add(resolved);
  }

  /**
   * The folder the page named for a vault or an export, once the person has chosen it (ADR-0170):
   * as it is when they chose it in a system dialog this run, or it is the default location or
   * inside it, or a vault this computer knows; otherwise the system's folder dialog opens at it
   * for the person to confirm, and the folder they choose there is the one used. Where there is
   * no dialog (not Windows), the folder is taken as named and nobody is asked: the person typed it
   * in the page, and nothing here can tell that from a page that made it up (#4218).
   */
  protected async personChose(folder: string, title: string): Promise<string> {
    const dialog = this.dialog();
    if (!dialog.available) return folder;
    const resolved = await canonicalFolder(folder)
      .catch((error) => loggedFallback(error, resolve(folder), "core", Deno.errors.NotFound));
    if (await this.trustedFolder(resolved)) return folder;
    const startIn = await canonicalFolder(folder)
      .catch((error) => loggedFallback(error, null, "core", Deno.errors.NotFound));
    const confirmed = await this.confirmInWindow(dialog, { title, startIn });
    if (confirmed === null) {
      throw new FolderRefusal("not_chosen", "Choose the folder in the dialog to use it");
    }
    await this.keepChosen(confirmed);
    return confirmed;
  }

  /**
   * Opens the system's folder window for the person to confirm a folder, and tells the page it is
   * waiting (`folder.waiting`) from the moment the window is asked for until it is gone, whichever
   * way it ends: a folder chosen, canceled, a failure or the host's own time limit. With two open at
   * once the page is told as the first opens and as the last closes. Nothing is asked or kept
   * differently from before (ADR-0170).
   */
  protected async confirmInWindow(
    dialog: FolderDialogPort,
    request: FolderChoice,
  ): Promise<string | null> {
    this.folderWindowsOpen += 1;
    if (this.folderWindowsOpen === 1) this.emit({ type: "folder.waiting", waiting: true });
    try {
      return await dialog.choose(request);
    } finally {
      this.folderWindowsOpen -= 1;
      if (this.folderWindowsOpen === 0) this.emit({ type: "folder.waiting", waiting: false });
    }
  }

  /**
   * Whether `resolved` is a folder the page may name without the person confirming it: one they
   * chose in a dialog this run, the default location or a folder inside it, or a vault this
   * computer knows.
   */
  protected async trustedFolder(resolved: string): Promise<boolean> {
    if (this.chosen.has(resolved)) return true;
    const location = this.options.defaultLocation;
    const home = await canonicalFolder(location)
      .catch((error) => loggedFallback(error, resolve(location), "core", Deno.errors.NotFound));
    if (resolved === home || isWithin(home, resolved)) return true;
    const records = await this.options.appState.listVaults()
      .catch((error) => loggedFallback<VaultRecord[]>(error, [], "core"));
    return records.some((record) => record.path === resolved);
  }

  /**
   * Shows Windows' save dialog for one file and answers the chosen file's full path, or null
   * when the person canceled.
   */
  async chooseSaveFile(request: SaveChoice): Promise<string | null> {
    const chosen = await this.dialog().save(request);
    // The folder the file goes in is one the person chose (ADR-0170).
    if (chosen !== null) await this.keepChosen(dirname(chosen));
    return chosen;
  }

  /**
   * Tries every failing save in the vault on screen again now ("Try again" on the full-disk
   * banner).
   */
  async retrySaves(window: string = MAIN_WINDOW): Promise<AppSnapshot> {
    const vault = this.vaultIn(null, window);
    vault.setHealth(await vault.thread.retrySaves());
    return await this.snapshot(window);
  }

  /**
   * Remembers the board the window shows in the open vault, or null for Home, so the next start
   * reopens on it (app-flows.md, "Restoring the last session"), and answers the app. A board the
   * vault does not hold is not remembered.
   */
  async setShownBoard(board: string | null, window: string = MAIN_WINDOW): Promise<AppSnapshot> {
    const vault = this.vaultAt(window);
    const known = board === null ||
      vault?.thread.entries.some((entry) => entry.documentId === board) === true;
    if (vault !== null && known) {
      await this.options.appState.setSetting(shownBoardSetting(vault.record.id), board);
      if (board !== null) await this.keepRecentBoard(vault, board);
    }
    return await this.snapshot(window);
  }

  /**
   * Puts a board first among the vault's recent boards on this device (ADR-0279). Each write
   * waits for the one before it, so two quick ones never read the same list.
   */
  protected keepRecentBoard(vault: AttachedVault, board: string): Promise<void> {
    const key = recentBoardsSetting(vault.record.id);
    const state = this.options.appState;
    const write = this.recentWrites.then(async () => {
      const kept = readRecentBoards(
        await state.getSetting(key).catch((error) => loggedFallback(error, null, "core")),
      );
      await state.setSetting(key, writeRecentBoards(putFirst(kept, board)));
    });
    // A full disk or a refusing state file loses the memory of this board, never the page's call;
    // why is logged.
    this.recentWrites = write.catch((error) => loggedFallback(error, undefined, "core"));
    return this.recentWrites;
  }

  /**
   * The vault's recent boards, newest first, without those it no longer holds.
   */
  protected override async recentBoards(vault: AttachedVault): Promise<string[]> {
    const kept = await this.options.appState.getSetting(recentBoardsSetting(vault.record.id))
      .catch((error) => loggedFallback(error, null, "core"));
    const held = new Set(vault.thread.entries.flatMap((entry) => entry.documentId ?? []));
    return readRecentBoards(kept).filter((board) => held.has(board));
  }

  /**
   * Keeps the camera a board of the open vault is shown at on this device, so it reopens there
   * (app-flows.md, "Restoring the last session"). A board the open vault does not hold is not
   * kept, so nothing can fill app state with cameras for boards that do not exist.
   */
  async saveBoardCamera(
    board: string,
    camera: BoardCameraView,
    window: string = MAIN_WINDOW,
  ): Promise<{ readonly saved: boolean }> {
    if (!this.holdsBoard(board, window)) return { saved: false };
    await this.options.appState.setSetting(cameraKey(board), writeCamera(camera));
    return { saved: true };
  }

  /**
   * The camera this device last showed a board of the open vault at, or null when it kept none
   * or what it kept no longer reads as a camera.
   */
  async readBoardCamera(
    board: string,
    window: string = MAIN_WINDOW,
  ): Promise<{ readonly camera: BoardCameraView | null }> {
    if (!this.holdsBoard(board, window)) return { camera: null };
    const kept = await this.options.appState.getSetting(cameraKey(board))
      .catch((error) => loggedFallback(error, null, "core"));
    return { camera: readCamera(kept) };
  }

  async readDeviceState(
    board: string | null,
    window: string = MAIN_WINDOW,
  ): Promise<DeviceStateRead> {
    const held = board !== null && this.holdsBoard(board, window) ? board : null;
    const vault = this.vaultAt(window)?.thread ?? null;
    return await rail.readDeviceWithVault(this.options.appState, held, vault);
  }

  async keepDeviceState(
    key: string,
    board: string | null,
    value: string,
    window: string = MAIN_WINDOW,
  ): Promise<{ readonly kept: boolean }> {
    if (board !== null && !this.holdsBoard(board, window)) return { kept: false };
    const vault = this.vaultAt(window)?.thread ?? null;
    return await rail.keepDeviceWithVault(this.options.appState, key, board, value, vault);
  }

  /**
   * Keeps a preview picture of a board of the open vault on this device (ADR-0264). A board the
   * open vault does not hold, a picture that is not the PNG its fields say, a preview older than
   * the one kept and a disk that cannot be written are not kept, and the file kept before stays.
   */
  async saveBoardPreview(
    board: string,
    preview: BoardPreviewView,
    window: string = MAIN_WINDOW,
  ): Promise<{ readonly saved: boolean }> {
    const vault = this.vaultAt(window);
    if (vault === null || !this.holdsBoard(board, window)) return { saved: false };
    if (window === MAIN_WINDOW) this.painter?.setLook(preview.look);
    // The board's stamp is kept with the picture, so a later change to the board shows (ADR-0280).
    const stamp = await vault.thread.boardStamp(board)
      .catch((error) => loggedFallback(error, undefined, "core", ...VAULT_WORKER_GONE));
    return { saved: await this.previews.save(vault.record.id, board, preview, stamp) };
  }

  /**
   * Puts a board of the vault the first window shows first among those whose preview the core
   * paints in the background (#160, ADR-0280). False for another window, a board the vault does
   * not hold, a core with no render window and a session past its limit.
   */
  hintBoardPreview(board: string, window: string = MAIN_WINDOW): { readonly queued: boolean } {
    if (window !== MAIN_WINDOW || this.painter === null || !this.holdsBoard(board, window)) {
      return { queued: false };
    }
    return { queued: this.painter.hint(board) };
  }
}
