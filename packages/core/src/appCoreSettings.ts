/**
 * @module
 *
 * The core's power saving, previews, files, retention, templates, presets, colors and removals.
 */
import { logFailure } from "./failureLog.ts";
import { loggedFallback } from "@notorious/validation/errorReports";
import { ArgumentError, FormatError, InvalidOperationError } from "@notorious/validation/errors";
import { decodeBase64, encodeBase64 } from "@std/encoding";
import { IMAGE_SCALES } from "@notorious/commands";
import {
  type BoardPreviewView,
  type BrandColor,
  type EmbedPreviewView,
  type ImageAsset,
  isRetention,
  type LastStyles,
  MAX_PREVIEW_BYTES,
  MAX_PREVIEW_SIDE,
  type PenPresets,
  type PreviewLook,
  type RowFile,
  type StylePreset,
  type Template,
} from "@notorious/protocol";
import { ownField } from "@notorious/validation";
import { newId } from "@notorious/vault";
import { readImageHeader, readRowFile } from "@notorious/model/blocks";
import { type SavedFileSource } from "./savedFiles.ts";
import { runBrandColorCommand } from "./brandColors.ts";
import { copyBuiltInTemplate, runTemplateChange, templateBlocks } from "./templates.ts";
import { runStylePresetCommand } from "./stylePresets.ts";
import { type PaintedPreview, type PreviewPainterPorts } from "./previewPainter.ts";
import { MAIN_WINDOW } from "./windowSession.ts";
import { readKeptStatus } from "./keptVaultStatus.ts";
import { AttachedVault } from "./attachedVault.ts";
import { shownRecord } from "./vaultFiles.ts";
import { decodeBase64Sliced, encodeBase64Sliced } from "./base64Slices.ts";
import { rememberStored } from "./storedAssets.ts";
import { COPY_IMAGE_COMMAND } from "./imageRequests.ts";
import { pictureBlocks } from "./exportPicture.ts";
import { readPreferences } from "./preferences.ts";
import { writeFilesToFolder } from "./exportThread.ts";
import { type BoardSummary, readSummary, summaryKey } from "./boardSummary.ts";
import { recentBoardsSetting } from "./recentBoards.ts";
import { lastStylesKey, readLastStyles } from "./lastStyles.ts";
import { listing, readRemovals, type Removal, removalsKey } from "./removals.ts";
import { MY_COLORS_SETTING, readMyColors } from "./myColors.ts";
import { PEN_PRESETS_SETTING, readPenPresets } from "./penPresets.ts";
import { type RecentVault, statusKey } from "./vaultStatus.ts";
import {
  type AgentSessions,
  type AppSnapshot,
  boardMissing,
  shownBoardSetting,
  vaultClosed,
} from "./appCoreTypes.ts";
import { AppCoreDialogs } from "./appCoreDialogs.ts";

/**
 * The core's power saving, previews, files, retention, templates, presets, colors and removals.
 */
export abstract class AppCoreSettings extends AppCoreDialogs {
  protected abstract exportFolder(folder: string, window: string): Promise<string>;
  protected abstract fromBoardWorker(board: string, vault: string, data: unknown): void;

  /**
   * The host tells the core whether the system is saving power; no preview is painted while it is.
   */
  setPowerSaving(saving: boolean): void {
    this.painter?.setLowPower(saving);
  }

  /**
   * What the painter of previews needs of the core.
   */
  protected override previewPorts(): PreviewPainterPorts {
    // Each port is one call into what the core already has; the painter holds the rules.
    const attachedFor = (vault: string): AttachedVault => {
      const attached = this.attached.get(vault);
      if (attached === undefined) throw vaultClosed("the vault is not open");
      return attached;
    };
    return {
      now: () => Date.now(),
      later: (run, ms) => {
        const timer = setTimeout(run, ms);
        return () => clearTimeout(timer);
      },
      boards: (vault) => {
        const shown = this.vault;
        if (shown === null || shown.id !== vault) return [];
        return shown.entries.flatMap((entry) =>
          entry.kind === "board" && entry.documentId !== null ? [entry.documentId] : []
        );
      },
      followed: (board) => this.images.showing(board),
      renderBusy: () => this.render?.busy ?? true,
      stamp: (vault, board) => attachedFor(vault).thread.boardStamp(board),
      needsPaint: (vault, board, look, stamp) =>
        this.previews.needsPaint(vault, board, look, stamp),
      paint: (vault, board, look) => this.paintPreview(vault, board, look),
      save: (vault, board, look, painted, stamp) =>
        this.previews.save(vault, board, {
          look,
          seq: 0,
          area: painted.area,
          width: painted.width,
          height: painted.height,
          data: encodeBase64(painted.png),
        }, stamp),
      saved: (vault, board) => this.emit({ type: "vault.preview", vault, board }),
    };
  }

  /**
   * Paints a board's preview with the render window, asking again at half the size, twice at
   * most, when the picture is past what a preview may be. "empty" for a board with no blocks,
   * null when nothing could be painted.
   */
  protected async paintPreview(
    vault: string,
    board: string,
    look: PreviewLook,
  ): Promise<PaintedPreview | "empty" | null> {
    try {
      return await this.painted(board, vault, async () => {
        const blocks = pictureBlocks((await this.openBoard(board)).blocks);
        if (blocks.length === 0) return "empty" as const;
        for (let shrink = 0; shrink <= 2; shrink++) {
          const outcome = await this.images.requestPreview(board, blocks, look, shrink);
          if (!outcome.ok || !("image" in outcome)) return null;
          const { image } = outcome;
          const png = decodeBase64(image.data);
          if (image.area === undefined) return null;
          const small = png.length <= MAX_PREVIEW_BYTES && image.width <= MAX_PREVIEW_SIDE &&
            image.height <= MAX_PREVIEW_SIDE;
          if (small) return { png, width: image.width, height: image.height, area: image.area };
        }
        return null;
      }, () => null);
    } catch (error) {
      // A preview that could not be painted is painted on a later pass; why is logged.
      logFailure(error);
      return null;
    }
  }

  /**
   * The preview picture this device kept for a board of the open vault in `look`, or null.
   */
  async readBoardPreview(
    board: string,
    look: PreviewLook,
    window: string = MAIN_WINDOW,
  ): Promise<{ readonly preview: BoardPreviewView | null }> {
    const vault = this.vaultAt(window);
    if (vault === null || !this.holdsBoard(board, window)) return { preview: null };
    // The look the first window reads in is the look it is in, which the background paints in.
    if (window === MAIN_WINDOW) this.painter?.setLook(look);
    return { preview: await this.previews.view(vault.record.id, board, look) };
  }

  /**
   * The title and thumbnail of the video `href` plays as (#182, ADR-0268), or null: Link
   * previews is off (then nothing is read or asked of any site), the address is not a listed
   * provider's video, or nothing could be fetched or kept.
   */
  async readEmbedPreview(href: string): Promise<{ readonly preview: EmbedPreviewView | null }> {
    const { linkPreviews } = await readPreferences(this.options.appState);
    return { preview: await this.embeds.view(href, linkPreviews === "on") };
  }

  /**
   * Stores a picture file, sent as base64, in the open vault once by its content hash (ADR-0117),
   * answering its blob and its size in pixels. A file that is not a picture Notorious shows, or is
   * past its limits, is refused with the reason before it reaches the vault.
   */
  async storeImage(
    data: string,
    vault: string | null = null,
    window: string = MAIN_WINDOW,
  ): Promise<ImageAsset> {
    const attached = this.vaultIn(vault, window);
    const bytes = await decodeBase64Sliced(data);
    const header = readImageHeader(bytes);
    if (!header.ok) throw new FormatError({ message: header.message });
    return rememberStored(attached.thread, await attached.thread.putImage(bytes));
  }

  /**
   * A picture file of the open vault, by its blob name, as base64 for the page, which shows it
   * from a `blob:` address it makes and never learns the file's path (ADR-0117).
   */
  async readImage(asset: string, window: string = MAIN_WINDOW): Promise<{ readonly data: string }> {
    const bytes = await this.vaultIn(null, window).thread.getImage(asset);
    return { data: await encodeBase64Sliced(bytes) };
  }

  /**
   * Stores a file a table's row is given (#1411), sent as base64, in the open vault once by its
   * content hash, answering it as a row names it: its blob, its name, its size and a picture's
   * size in pixels. A file the vault does not keep (past 100 MB, a picture its header refuses, a
   * kind it does not hold, bytes that are not the kind its name says) is refused with the reason
   * before it reaches the vault, and the vault worker reads it again.
   */
  async storeRowFile(
    data: string,
    name: string,
    vault: string | null = null,
    window: string = MAIN_WINDOW,
  ): Promise<RowFile> {
    const attached = this.vaultIn(vault, window);
    const bytes = await decodeBase64Sliced(data);
    const kind = readRowFile(name, bytes);
    if (!kind.ok) throw new ArgumentError({ message: kind.message, context: { argument: "data" } });
    return rememberStored(attached.thread, await attached.thread.putFile(bytes, name));
  }

  /**
   * What writing a vault file outside the vault reaches in this core (`savedFiles.ts`): the
   * board's blocks, the folder the person chose, the vault's blobs and the export worker.
   */
  protected savedFiles(window: string): SavedFileSource {
    return {
      blocks: async (board) => {
        if (this.boards(window).find((entry) => entry.id === board) === undefined) {
          throw boardMissing(`no board ${board.slice(0, 64)}`);
        }
        return (await this.openBoard(board)).blocks;
      },
      folder: (path) => this.exportFolder(path, window),
      read: (asset, picture) => {
        const thread = this.vaultIn(null, window).thread;
        return picture ? thread.getImage(asset) : thread.getFile(asset);
      },
      write: async (name, bytes, folder) =>
        this.wrote(
          await writeFilesToFolder([{ name, saved: bytes }], folder, this.exportProgress, {
            space: this.space,
          }),
        ),
    };
  }

  /**
   * Whether a window's vault holds `board` as a board.
   */
  protected override holdsBoard(board: string, window: string = MAIN_WINDOW): boolean {
    return this.vaultAt(window)?.thread.entries.some((entry) =>
      entry.kind === "board" && entry.documentId === board
    ) === true;
  }

  /**
   * The board the window last showed in `vault`, when the vault still holds it; else null.
   */
  protected override async shownBoard(
    vault: AttachedVault,
    window: string,
  ): Promise<string | null> {
    // A render window shows the one board it was opened for and remembers nothing (#564).
    const rendered = this.sessions.get(window)?.render ?? null;
    if (rendered !== null) return vault.has(rendered) ? rendered : null;
    const board = await this.options.appState.getSetting(shownBoardSetting(vault.record.id))
      .catch((error) => loggedFallback(error, null, "core"));
    if (typeof board !== "string") return null;
    return vault.thread.entries.some((entry) => entry.documentId === board) ? board : null;
  }

  /**
   * Sets how long the vault on screen keeps every change, and answers the app with it. Any
   * other window reads the app again, since the setting is part of the vault it shows.
   */
  async setRetention(retention: string, window: string = MAIN_WINDOW): Promise<AppSnapshot> {
    if (!isRetention(retention)) {
      throw new ArgumentError({
        message: "retention is 7d, 30d, 90d or forever",
        context: { argument: "retention" },
      });
    }
    await this.vaultIn(null, window).thread.setRetention(retention);
    this.emit({ type: "app.changed" });
    return await this.snapshot(window);
  }

  /**
   * Runs a brand color command (ADR-0182), its input read, in the vault on screen or in `vault`
   * when an agent's scope names one, and answers the colors as they now are. Every window reads
   * the app again, since the colors are part of the vault it shows.
   */
  protected async changeBrandColors(
    name: string,
    input: unknown,
    vault: string | null,
  ): Promise<readonly BrandColor[]> {
    const colors = await runBrandColorCommand(this.vaultIn(vault).thread, name, input, newId);
    this.emit({ type: "app.changed" });
    return colors;
  }

  /**
   * Runs a template command (#228, ADR-0232), its input read, in the vault on screen or in
   * `vault` when an agent's scope names one, and answers the templates as they now are. Every
   * window reads the app again, since the templates are part of the vault it shows.
   */
  protected async changeTemplates(
    name: string,
    input: unknown,
    vault: string | null,
  ): Promise<readonly Template[]> {
    const attached = this.vaultIn(vault);
    const given = (key: string) => {
      const value = ownField(input, key);
      return typeof value === "string" ? value : null;
    };
    const templates = name === "vault.template.save"
      ? await this.saveTemplate(attached, input)
      : name === "vault.template.copy"
      ? await copyBuiltInTemplate(
        attached.thread,
        given("template") ?? "",
        given("name"),
        newId,
        (feature) => this.plugins.host.isFeatureOn(feature),
      )
      : await runTemplateChange(attached.thread, name, input);
    this.emit({ type: "app.changed" });
    return templates;
  }

  /**
   * Saves blocks of a board as a template: the fragment of them as the board stands, and a
   * picture of them when a window shows the board. Only a board of the vault on screen is read,
   * since the person's view of a board is opened in that vault alone.
   */
  protected async saveTemplate(
    attached: AttachedVault,
    input: unknown,
  ): Promise<readonly Template[]> {
    const board = String(ownField(input, "board") ?? "");
    const named = ownField(input, "blocks");
    const ids = Array.isArray(named) ? named.filter((id) => typeof id === "string") : [];
    if (!this.isShown(attached.id) || !attached.has(board)) {
      throw new InvalidOperationError({
        message: "a template is saved from a board of the vault on screen",
      });
    }
    const snapshot = await this.openBoard(board);
    const saved = templateBlocks(snapshot.blocks, snapshot.connectors, ids);
    const description = ownField(input, "description");
    return await attached.thread.addTemplate(
      newId(),
      String(ownField(input, "name") ?? ""),
      typeof description === "string" ? description : "",
      saved.blocks,
      saved.fragment,
      await this.templatePreview(board, ids),
    );
  }

  /**
   * A picture of blocks for a template's preview, painted by the window showing their board, or
   * null when no window shows it or it could not paint them: a template saves without one.
   */
  protected async templatePreview(
    board: string,
    ids: readonly string[],
  ): Promise<Uint8Array | null> {
    if (!this.images.showing(board)) return null;
    try {
      const outcome = await this.images.request(COPY_IMAGE_COMMAND, board, {
        blocks: ids,
        scale: IMAGE_SCALES.min,
      });
      return outcome.ok && "image" in outcome ? decodeBase64(outcome.image.data) : null;
    } catch (error) {
      // No picture goes with the copy; why is logged.
      logFailure(error);
      return null;
    }
  }

  /**
   * Runs a style preset command (ADR-0233), its input read, in the vault on screen or in `vault`
   * when an agent's scope names one, and answers the presets as they now are. Every window reads
   * the app again after a change, since the presets are part of the vault it shows.
   */
  protected async changeStylePresets(
    name: string,
    input: unknown,
    vault: string | null,
  ): Promise<readonly StylePreset[]> {
    const presets = await runStylePresetCommand(this.vaultIn(vault).thread, name, input, newId);
    if (name !== "vault.style.preset.list") this.emit({ type: "app.changed" });
    return presets;
  }

  /**
   * Records where agents connect, once the endpoint is serving, so onboarding can show it, and
   * whether it is on a port other than its usual one (`moved`, ADR-0684), which an agent set up
   * earlier on the usual address needs to be told.
   */
  setAgentEndpoint(url: string | null, moved = false): void {
    this.agentEndpoint = url;
    this.agentEndpointMoved = url !== null && moved;
  }

  /**
   * Gives the core the endpoint's sessions, so revoking an agent also disconnects it (#841)
   * and deciding a thread moves the agents still working in it to a new one (ADR-0173).
   */
  setAgentSessions(sessions: AgentSessions | null): void {
    this.agentSessions = sessions;
  }

  /**
   * The vaults opened before, each with its status from the last time it was tried.
   */
  protected override async recent(): Promise<RecentVault[]> {
    const state = this.options.appState;
    const records = await state.listVaults();
    return await Promise.all(records.map(async (record) => {
      const status = readKeptStatus(await state.getSetting(statusKey(record.id)));
      return { ...shownRecord(record), status };
    }));
  }

  /**
   * Forgets a recent vault: it leaves the list, and its folder is untouched.
   */
  async forgetVault(vault: string, window: string = MAIN_WINDOW): Promise<AppSnapshot> {
    this.session(window);
    await this.options.appState.forgetVault(vault);
    await this.options.appState.setSetting(statusKey(vault), null);
    // What the device kept for the vault's screen goes with it; the folder is untouched.
    await this.options.appState.setSetting(recentBoardsSetting(vault), null);
    await this.options.appState.setSetting(shownBoardSetting(vault), null);
    await this.lastLooked.forgetVault(vault);
    return await this.snapshot(window);
  }

  /**
   * The style a person last used for each kind on a board of the open vault (#200, ADR-0195),
   * on this device; none for a board the vault does not hold.
   */
  async readLastStyles(
    board: string,
    window: string = MAIN_WINDOW,
  ): Promise<{ readonly styles: LastStyles }> {
    if (!this.holdsBoard(board, window)) return { styles: {} };
    const kept = await this.options.appState.getSetting(lastStylesKey(board))
      .catch((error) => loggedFallback(error, null, "core"));
    return { styles: readLastStyles(kept) };
  }

  /**
   * Changes a board's last styles, one change at a time, and answers them; a board the open
   * vault does not hold keeps none, so nothing can fill app state for boards that do not exist.
   */
  async changeLastStyles(
    board: string,
    change: (styles: LastStyles) => LastStyles,
    window: string = MAIN_WINDOW,
  ): Promise<{ readonly styles: LastStyles }> {
    if (!this.holdsBoard(board, window)) return { styles: {} };
    const state = this.options.appState;
    const key = lastStylesKey(board);
    let styles: LastStyles = {};
    const run = this.styleWrites.then(async () => {
      styles = change(
        readLastStyles(
          await state.getSetting(key).catch((error) => loggedFallback(error, null, "core")),
        ),
      );
      await state.setSetting(key, JSON.stringify(styles));
    });
    // A failed write leaves the queue usable for the next one; this one still fails, thrown by
    // the await below.
    this.styleWrites = Promise.allSettled([run]).then(() => {});
    await run;
    return { styles };
  }

  /**
   * Changes My colors (#219), one change at a time, so two windows adding at once each keep
   * their color; every window hears it, and the snapshot answers.
   */
  protected async changeColors(
    change: (colors: readonly string[]) => readonly string[],
    window: string,
  ): Promise<AppSnapshot> {
    const state = this.options.appState;
    const run = this.colorWrites.then(async () => {
      const colors = readMyColors(await state.getSetting(MY_COLORS_SETTING));
      await state.setSetting(MY_COLORS_SETTING, JSON.stringify(change(colors)));
    });
    // A failed write leaves the queue usable for the next one; this one still fails, thrown by
    // the await below.
    this.colorWrites = Promise.allSettled([run]).then(() => {});
    await run;
    this.emit({ type: "app.changed" });
    return await this.snapshot(window);
  }

  /**
   * Changes the pen's presets (#1100), one change at a time, so two windows changing at once each
   * keep theirs; every window hears it, and the snapshot answers. A write the app state refuses
   * (a full disk) fails the call and leaves the presets as they were.
   */
  protected async changePenPresets(
    change: (presets: PenPresets) => PenPresets,
    window: string,
  ): Promise<AppSnapshot> {
    const state = this.options.appState;
    const run = this.penWrites.then(async () => {
      const presets = readPenPresets(await state.getSetting(PEN_PRESETS_SETTING));
      await state.setSetting(PEN_PRESETS_SETTING, JSON.stringify(change(presets)));
    });
    // A failed write leaves the queue usable for the next one; this one still fails, thrown by
    // the await below.
    this.penWrites = Promise.allSettled([run]).then(() => {});
    await run;
    this.emit({ type: "app.changed" });
    return await this.snapshot(window);
  }

  /**
   * A vault's kept removals, newest first: the vault on screen's unless another is named.
   */
  protected override async removals(vault: AttachedVault | null): Promise<Removal[]> {
    if (vault === null) return [];
    return readRemovals(await this.options.appState.getSetting(removalsKey(vault.id)));
  }

  /**
   * Keeps a vault's removals and tells the page.
   */
  protected async keepRemovals(vault: AttachedVault, removals: readonly Removal[]): Promise<void> {
    await this.options.appState.setSetting(removalsKey(vault.id), JSON.stringify(removals));
    this.emit({ type: "vault.removed", vault: vault.id, removed: removals.map(listing) });
  }

  /**
   * The stored summary of every board in the open vault that has one.
   */
  protected override async summaries(window: string): Promise<Record<string, BoardSummary>> {
    const found: Record<string, BoardSummary> = {};
    for (const board of this.boards(window)) {
      const summary = readSummary(await this.options.appState.getSetting(summaryKey(board.id)));
      if (summary !== null) found[board.id] = summary;
    }
    return found;
  }

  /**
   * Listens for `board`'s summaries on `port`, replacing the port of an earlier opening (a
   * board opened again after its worker failed).
   */
  protected listenForSummaries(board: string, vault: string, port: MessagePort): void {
    this.summaryPorts.get(board)?.close();
    this.summaryPorts.set(board, port);
    port.onmessage = (event) => this.fromBoardWorker(board, vault, event.data);
  }
}
