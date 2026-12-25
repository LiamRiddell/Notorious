/**
 * @module
 *
 * The core's tree: projects, boards, renames, removals and restores, and its commands.
 */
import { logFailure } from "./failureLog.ts";
import { ArgumentError, NotFoundError } from "@notorious/validation/errors";
import type { CrashLogRead } from "@notorious/protocol/crashLog";
import {
  changedListInput,
  CONTENT_ADD_INPUT,
  type ContentAddInput,
  isAgentCommand,
  RECIPE_COMMAND_NAMES,
  VAULT_SEARCH_INPUT,
  type VaultSearchFound,
} from "@notorious/commands";
import {
  type AgentAnswer,
  type BoardAuthorUndoView,
  type BoardCameraView,
  type BoardPoint,
  type BoardPreviewView,
  type BoardRestoreView,
  type BrandColor,
  type ChangedPage,
  type ChangedWriter,
  type DeviceStateRead,
  type EmbedPreviewView,
  type HistoryStep,
  type ImageAsset,
  type LastStyle,
  type LastStyles,
  type LookSince,
  type OpenSourceNoticesView,
  type PictureLook,
  type Playhead,
  type RowFile,
  type ThreadDiscardedView,
  type ThreadStateView,
  type WriteResultView,
  type WriterKind,
} from "@notorious/protocol";
import type { ProviderModels, ProviderTest } from "@notorious/protocol/providers";
import { ownField } from "@notorious/validation";
import { newId } from "@notorious/vault";
import { EXPORT_FORMATS, type ExportFormat } from "@notorious/model";
import { saveImageFile, saveRowFile } from "./savedFiles.ts";
import { listTemplates, readAnyTemplate, type TemplateList } from "./templates.ts";
import { type RecipeAnswer, runRecipeCommand } from "./recipes.ts";
import { ratesMayFetch } from "./exchangeRates.ts";
import * as links from "./linkPreviews.ts";
import { MAIN_WINDOW, SessionRefusal } from "./windowSession.ts";
import { notAppCommand, pluginValueOf } from "./pluginSettings.ts";
import { AttachedVault } from "./attachedVault.ts";
import { type AssetAnswer, isAssetCommand, runAssetCommand } from "./vaultAssetCalls.ts";
import { shippedNotices } from "./openSourceNotices.ts";
import { restorePlayhead } from "./boardRestore.ts";
import { undoAuthorInput } from "./boardAuthorUndo.ts";
import { searchVaultBoards } from "./vaultSearch.ts";
import { type TreeChange, VaultThread } from "./vaultThread.ts";
import type { McpGateway, RunnerScope } from "@notorious/mcp-gateway";
import { type DiagramFileFormat } from "./diagramExport.ts";
import { pictureLook, pictureSelection } from "./exportPicture.ts";
import { writePreference } from "./preferences.ts";
import { type AgentCommandAnswer, PERSON } from "./agentKeys.ts";
import { type ExportResult } from "./exportThread.ts";
import { deviceStateOf } from "./deviceState.ts";
import { previewInput, previewLook } from "./boardPreview.ts";
import type { AgentQuestion } from "./agentRun.ts";
import { runOf } from "./runProgress.ts";
import { askOf } from "./agentRunInput.ts";
import { runTurnCommand, TURN_COMMANDS, type TurnAnswer } from "./agentTurnStep.ts";
import { withLastStyle, withoutLastStyle } from "./lastStyles.ts";
import { type Removal, subtreeOf, withRemoval } from "./removals.ts";
import { LOOK_COMMANDS, runLookCommand } from "./lastLookedCommands.ts";
import { withColor, withoutColor } from "./myColors.ts";
import { penToolOf, presetSetOf, withChosen, withPressure } from "./penPresets.ts";
import { type HomeAnswer, isHomeCommand, runHomeCommand } from "./homeCommands.ts";
import { type AppSnapshot, WHATS_NEW_SETTING, type WriteResult } from "./appCoreTypes.ts";
import { AppCoreSessions } from "./appCoreSessions.ts";

/**
 * The core's tree: projects, boards, renames, removals and restores, and its commands.
 */
export abstract class AppCoreTree extends AppCoreSessions {
  abstract acceptThread(thread: string, vault: string | null): Promise<ThreadStateView>;
  protected abstract addContent(
    input: ContentAddInput,
    vault: string | null,
    window: string,
    scope: RunnerScope | null,
    agent?: string | null,
  ): Promise<WriteResultView>;
  abstract askAgent(input: AgentQuestion, window?: string): Promise<AgentAnswer>;
  protected abstract builtIn(): McpGateway;
  abstract changedSince(
    board: string,
    point: BoardPoint | null,
    page: { readonly until: BoardPoint | null; readonly from: number; readonly count: number },
    caller: ChangedWriter,
    vault?: string | null,
  ): Promise<ChangedPage>;
  abstract discardThread(thread: string, vault: string | null): Promise<ThreadDiscardedView>;
  abstract exportBoard(
    board: string,
    format: ExportFormat,
    folder: string,
    fileName?: string | null,
    window?: string,
    options?: unknown,
  ): Promise<ExportResult>;
  abstract exportBoardDiagrams(
    board: string,
    format: DiagramFileFormat,
    folder: string,
    fileName: string | null,
    blocks: readonly string[] | null,
    look?: PictureLook,
    window?: string,
  ): Promise<ExportResult>;
  abstract exportProject(
    project: string,
    format: ExportFormat,
    folder: string,
    window?: string,
  ): Promise<ExportResult>;
  abstract exportVault(
    format: ExportFormat,
    folder: string,
    window?: string,
  ): Promise<ExportResult>;
  abstract history(board: string, step: HistoryStep): Promise<WriteResult>;
  protected abstract pictureExport(
    input: unknown,
    board: string,
    folder: string,
    fileName: string | null,
    window: string,
  ): Promise<ExportResult | null>;
  abstract restoreBoard(
    board: string,
    at: Playhead,
    vault: string | null,
    run: boolean,
  ): Promise<BoardRestoreView>;
  abstract stopAgents(window?: string): number;
  abstract undoAuthor(
    board: string,
    author: { readonly kind: WriterKind; readonly name: string },
    since: number,
    vault: string | null,
    run: boolean,
    thread?: string | null,
  ): Promise<BoardAuthorUndoView>;

  /**
   * Runs a tree edit on a vault and tells the page that vault's tree changed.
   */
  protected async tree(
    vault: AttachedVault,
    edit: (thread: VaultThread) => Promise<TreeChange>,
  ): Promise<TreeChange> {
    // An edit asked for while the vault's worker restarts goes to the fresh worker; one already
    // sent to the old worker is refused by name as VaultRestarted (#1234).
    await Promise.allSettled([vault.restart]);
    const result = await edit(vault.thread);
    this.emit({ type: "vault.tree", vault: vault.id, entries: result.entries });
    // A board made or put back is read into the search index, and one removed is forgotten,
    // with its saved relationship index.
    if (this.attached.get(vault.id) === vault) {
      const boards = vault.boardList().map((board) => board.id);
      this.search.watchVault(vault.id, boards);
      void this.relationshipFiles.prune(vault.id, new Set(boards))
        .catch((error) => logFailure(error));
    }
    return result;
  }

  /**
   * Makes a project in the vault on screen, or in `vault` when an agent names it.
   */
  createProject(
    name: string,
    parent: string | null,
    vault: string | null = null,
  ): Promise<TreeChange> {
    return this.tree(this.vaultIn(vault), (thread) => thread.createProject(name, parent));
  }

  /**
   * Makes a board in the vault on screen, or in `vault` when an agent names it.
   */
  createBoard(
    name: string,
    parent: string | null,
    vault: string | null = null,
  ): Promise<TreeChange> {
    return this.tree(this.vaultIn(vault), (thread) => thread.createBoard(name, parent));
  }

  /**
   * Renames a project or a board in the vault on screen, or in `vault`.
   */
  rename(entry: string, name: string, vault: string | null = null): Promise<TreeChange> {
    return this.tree(this.vaultIn(vault), (thread) => thread.rename(entry, name));
  }

  /**
   * Removes a project (with everything in it) or a board, and keeps what it was so it can come
   * back. Answers the tree with the kept removal's id, so Undo restores exactly that one (#1194).
   * A removal too large to keep still removes, answers a null removal, and cannot be undone.
   */
  async remove(entry: string, vault: string | null = null): Promise<TreeChange> {
    const target = this.vaultIn(vault);
    const removed = target.entries.find((item) => item.id === entry);
    const entries = subtreeOf(target.entries, entry);
    const boards = target.boardList().map((board) => board.id);
    const change = await this.tree(target, (thread) => thread.remove(entry));
    // A board put back starts with no mark, as one never opened here (#4330).
    void this.lastLooked.forgetBoards(target.id, boards.filter((board) => !target.has(board)));
    if (removed === undefined || entries === null) return { ...change, removal: null };
    const removal: Removal = {
      id: crypto.randomUUID(),
      removedAt: new Date().toISOString(),
      kind: removed.kind,
      name: removed.name,
      parent: removed.parent,
      entries,
    };
    await this.keepRemovals(target, withRemoval(await this.removals(target), removal));
    return { ...change, removal: removal.id };
  }

  /**
   * Puts a kept removal back where it was (or at the top when its project is gone).
   */
  async restore(removalId: string, vault: string | null = null): Promise<TreeChange> {
    const target = this.vaultIn(vault);
    const removals = await this.removals(target);
    const removal = removals.find((item) => item.id === removalId);
    if (removal === undefined) {
      throw new NotFoundError({
        message: "This can no longer be restored",
        context: { what: "removal" },
      });
    }
    const change = await this.tree(
      target,
      (thread) => thread.restore(removal.entries, removal.parent),
    );
    await this.keepRemovals(target, removals.filter((item) => item.id !== removalId));
    return change;
  }

  /**
   * The crash log's entries since the last seen, for Details (#1272); an empty reading when the
   * core keeps no log.
   */
  protected async readCrashes(): Promise<CrashLogRead> {
    return await this.options.crashLog?.readSinceSeen() ?? { entries: [], unseen: 0, total: 0 };
  }

  /**
   * Answers `vault.board.changed.list` for `caller`, whose own changes are left out. The caller is
   * the person or the agent itself, so each side of the core says who is asking (#4348).
   */
  protected async listChanged(
    input: unknown,
    vault: string | null,
    caller: ChangedWriter,
  ): Promise<ChangedPage> {
    const { board, point, page } = changedListInput(input);
    return await this.changedSince(board, point, page, caller, vault);
  }

  /**
   * Runs a registered vault or app command, from the page or from an agent, reading its input
   * against the command's schema. Answers what the command made: the tree after a vault
   * command, the app after an app command. A vault command runs in the vault on screen, or in
   * `vault` when an agent's scope names one.
   */
  async runCommand(
    name: string,
    raw: unknown,
    asked: string | null = null,
    window: string = MAIN_WINDOW,
  ): Promise<
    | TreeChange
    | AppSnapshot
    | ExportResult
    | { readonly shown: boolean }
    | { readonly reopened: boolean }
    | { readonly saved: boolean }
    | { readonly queued: boolean }
    | { readonly camera: BoardCameraView | null }
    | DeviceStateRead
    | { readonly kept: boolean }
    | { readonly preview: BoardPreviewView | null }
    | { readonly preview: EmbedPreviewView | null }
    | links.LinkPreviewAnswer
    | { readonly answer: AgentAnswer }
    | { readonly stopped: number }
    | { readonly test: ProviderTest }
    | ProviderModels
    | TurnAnswer
    | { readonly styles: LastStyles }
    | ThreadDiscardedView
    | BoardRestoreView
    | BoardAuthorUndoView
    | ChangedPage
    | LookSince
    | ThreadStateView
    | ImageAsset
    | { readonly file: RowFile }
    | { readonly fragment: string }
    | TemplateList
    | { readonly brandColors: readonly BrandColor[] }
    | VaultSearchFound
    | OpenSourceNoticesView
    | CrashLogRead
    | { readonly key: string }
    | AgentCommandAnswer
    | AssetAnswer
    | HomeAnswer
    | WriteResult
    | RecipeAnswer
  > {
    const command = this.registry.get(name);
    // One a held feature keeps out is refused as held back, so the caller is told the truth.
    if (command === undefined || (command.kind !== "vault" && command.kind !== "app")) {
      throw notAppCommand(this.registry, name);
    }
    // A command from a window beyond the first runs in that window's vault, never the first's.
    const own = this.session(window).shown;
    if (window !== MAIN_WINDOW && own === null) throw new SessionRefusal("window_gone");
    const vault = asked ?? (window === MAIN_WINDOW ? null : own);
    const input = command.input.read(raw, "input");
    const asPerson = isAgentCommand(name) ? this.vaultIn(vault, window).id : null;
    if (asPerson !== null) return await this.agentKeys.run(name, input, asPerson, PERSON);
    if (isHomeCommand(name)) {
      const home = {
        state: deviceStateOf(this.options.appState),
        vault: this.windowVault(window),
      };
      return await runHomeCommand(name, input, { ...home, boards: () => this.snapshot(window) });
    }
    if (isAssetCommand(name)) {
      return await runAssetCommand(name, input, this.vaultIn(vault), this.search);
    }
    if (LOOK_COMMANDS.has(name)) {
      return await runLookCommand(
        this.lastLooked,
        name,
        input,
        this.windowVault(window),
        window,
      );
    }
    // A recipe command is the person's own; its run goes through the core's own gateway (ADR-0511).
    if (RECIPE_COMMAND_NAMES.has(name) || name === "app.recipe.run") {
      const caller = { kind: "person", name: this.options.person } as const;
      const run = { vault: this.windowVault(window), gateway: () => this.builtIn() };
      return await runRecipeCommand(this.vaultIn(vault).thread, name, input, caller, newId, run);
    }
    // Answering a card and undoing a turn are the person's own, never an agent's (ADR-0541, ADR-0542).
    if (TURN_COMMANDS.has(name)) {
      return await runTurnCommand(
        {
          runs: this.agentRuns,
          window,
          undoAuthor: (board, author, thread, run) =>
            this.undoAuthor(board, { kind: "agent", name: author }, 0, vault, run, thread),
          depth: (board) => this.person.depth(board),
          step: (board, direction) => this.history(board, direction),
        },
        name,
        input,
      );
    }
    // The schema has checked every field; each command takes the ones it names.
    const given = (key: string) => {
      const value = ownField(input, key);
      return typeof value === "string" ? value : null;
    };
    const text = (key: string) => given(key) ?? "";
    const parent = given("parent");
    const format = EXPORT_FORMATS.find((known) => known === text("format")) ?? "canvas";
    switch (name) {
      case "vault.project.create":
        return await this.createProject(text("name"), parent, vault);
      case "vault.board.create":
        return await this.createBoard(text("name"), parent, vault);
      case "vault.entry.rename":
        return await this.rename(text("entry"), text("name"), vault);
      case "vault.entry.look":
        return await this.tree(
          this.vaultIn(vault),
          (thread) => thread.setLook(text("entry"), given("icon"), given("tone")),
        );
      case "vault.entry.star":
        return await this.tree(
          this.vaultIn(vault),
          (thread) => thread.setStar(text("entry"), ownField(input, "starred") === true),
        );
      case "vault.entry.move":
        return await this.tree(
          this.vaultIn(vault),
          (thread) => thread.move(text("entry"), parent),
        );
      case "vault.entry.remove":
        return await this.remove(text("entry"), vault);
      case "vault.entry.restore":
        return await this.restore(text("removal"), vault);
      case "vault.thread.discard":
        return await this.discardThread(text("thread"), vault);
      case "vault.thread.accept":
        return await this.acceptThread(text("thread"), vault);
      case "vault.board.writer.undo.plan":
      case "vault.board.writer.undo": {
        const { author, since } = undoAuthorInput(input);
        return await this.undoAuthor(
          text("board"),
          author,
          since,
          vault,
          name === "vault.board.writer.undo",
        );
      }
      case "vault.board.restore.plan":
      case "vault.board.restore":
        return await this.restoreBoard(
          text("board"),
          restorePlayhead(input),
          vault,
          name === "vault.board.restore",
        );
      case "vault.board.changed.list":
        return await this.listChanged(input, vault, { kind: "person", name: this.options.person });
      case "vault.content.add":
        return await this.addContent(CONTENT_ADD_INPUT.read(raw, "input"), vault, window, null);
      case "vault.image.store":
        return await this.storeImage(text("data"), vault, window);
      case "vault.file.store":
        return { file: await this.storeRowFile(text("data"), text("name"), vault, window) };
      case "vault.brand.color.add":
      case "vault.brand.color.rename":
      case "vault.brand.color.remove":
      case "vault.brand.color.reorder":
        await this.changeBrandColors(name, input, vault);
        return await this.snapshot(window);
      case "vault.brand.color.list":
        return { brandColors: this.vaultIn(vault).thread.brandColors };
      case "vault.search":
        return await searchVaultBoards(
          this.search,
          this.vaultIn(vault, window).boardList(),
          VAULT_SEARCH_INPUT.read(input, "input"),
        );
      case "vault.template.save":
      case "vault.template.rename":
      case "vault.template.remove":
        await this.changeTemplates(name, input, vault);
        return await this.snapshot(window);
      case "vault.template.copy":
        await this.changeTemplates(name, input, vault);
        return await this.snapshot(window);
      case "vault.template.list":
        return listTemplates(
          this.vaultIn(vault).thread,
          (feature) => this.plugins.host.isFeatureOn(feature),
        );
      case "vault.template.read":
        return {
          fragment: await readAnyTemplate(
            this.vaultIn(vault).thread,
            text("template"),
            (feature) => this.plugins.host.isFeatureOn(feature),
          ),
        };
      case "vault.style.preset.list":
      case "vault.style.preset.save":
      case "vault.style.preset.rename":
      case "vault.style.preset.remove":
        await this.changeStylePresets(name, input, vault);
        return await this.snapshot(window);
      case "app.vault.create":
        return await this.createVault(
          text("name"),
          text("location"),
          window,
          ownField(input, "encrypted") === true,
        );
      case "app.vault.encrypt":
        return await this.encryptVault(window);
      case "app.vault.key.show":
        return { key: await this.showVaultKey(window) };
      case "app.vault.unlock":
        return await this.unlockVault(text("vault"), text("key"), window);
      case "app.keys.unlock":
        await this.unlockKeys(text("passphrase"));
        return await this.snapshot(window);
      case "app.vault.forget":
        return await this.forgetVault(text("vault"), window);
      case "app.vault.open_in_window":
        return await this.openInWindow(text("vault"), window);
      case "app.table.file.save":
        return await saveRowFile({
          board: text("board"),
          table: text("table"),
          row: text("row"),
          asset: text("asset"),
          folder: text("folder"),
          fileName: text("fileName"),
        }, this.savedFiles(window));
      case "app.image.file.save":
        return await saveImageFile({
          board: text("board"),
          block: text("block"),
          folder: text("folder"),
          fileName: text("fileName"),
        }, this.savedFiles(window));
      case "app.board.export": {
        this.plugins.refuseHiddenExport(input);
        const picture = await this.pictureExport(
          input,
          text("board"),
          text("folder"),
          given("fileName"),
          window,
        );
        if (picture !== null) return picture;
        // A board's Mermaid diagrams, each as its drawing or its source (#1263).
        const diagramFormat = ownField(input, "format");
        if (diagramFormat === "svg" || diagramFormat === "mmd") {
          return await this.exportBoardDiagrams(
            text("board"),
            diagramFormat,
            text("folder"),
            given("fileName"),
            pictureSelection(ownField(input, "blocks")),
            pictureLook(input),
            window,
          );
        }
        return await this.exportBoard(
          text("board"),
          format,
          text("folder"),
          given("fileName"),
          window,
          input,
        );
      }
      case "app.project.export":
        return await this.exportProject(text("project"), format, text("folder"), window);
      case "app.vault.export":
        return await this.exportVault(format, text("folder"), window);
      case "app.export.cancel":
        return { stopped: this.cancelExport(window) ? 1 : 0 };
      case "app.plugin.set": {
        const value = pluginValueOf(text("value"));
        if (value === undefined) throw new ArgumentError({ message: "That is not a choice" });
        await this.plugins.set(text("name"), value);
        return await this.snapshot(window);
      }
      case "app.preference.set":
        await writePreference(this.options.appState, text("name"), text("value"));
        // Turning exchange rates on fetches them; off, nothing reaches the network again.
        if (text("name") === "exchangeRates") {
          this.rates?.allow(ratesMayFetch(this.plugins.host, text("value") === "on"));
        }
        // Turning update checks off asks GitHub nothing again; on, a day-old check runs.
        if (text("name") === "updates") this.updateCheck?.allow(text("value") === "on");
        return await this.snapshot(window);
      case "app.palette.color.add":
        return await this.changeColors((colors) => withColor(colors, text("color")), window);
      case "app.palette.color.remove":
        return await this.changeColors((colors) => withoutColor(colors, text("color")), window);
      case "app.pen.preset.select": {
        const tool = penToolOf(text("tool"));
        const slot = Number(ownField(input, "slot"));
        return await this.changePenPresets((presets) => withChosen(presets, tool, slot), window);
      }
      case "app.pen.preset.set":
        return await this.changePenPresets(presetSetOf(input), window);
      case "app.pen.pressure.set": {
        const on = ownField(input, "on") === true;
        return await this.changePenPresets((presets) => withPressure(presets, on), window);
      }
      case "app.board.shown":
        return await this.setShownBoard(given("board"), window);
      case "app.board.camera.save": {
        // The schema has checked the camera's three numbers.
        const camera = ownField(input, "camera");
        return await this.saveBoardCamera(text("board"), {
          x: Number(ownField(camera, "x")),
          y: Number(ownField(camera, "y")),
          zoom: Number(ownField(camera, "zoom")),
        }, window);
      }
      case "app.board.preview.save":
        return await this.saveBoardPreview(text("board"), previewInput(input), window);
      case "app.board.preview.read":
        return await this.readBoardPreview(text("board"), previewLook(text("look")), window);
      case "app.board.preview.paint":
        return this.hintBoardPreview(text("board"), window);
      case "app.embed.preview":
        return await this.readEmbedPreview(text("href"));
      case "app.link.preview":
      case "app.link.preview.clear":
        return await links.linkPreviewCall(name, input, this.links, this.options.appState);
      case "app.board.style.remember": {
        // The schema has checked the style's fields and values.
        const style: LastStyle = Object.fromEntries(
          Object.entries(Object(ownField(input, "style"))).filter(
            (entry): entry is [string, string | number | boolean] =>
              ["string", "number", "boolean"].includes(typeof entry[1]),
          ),
        );
        const kind = text("kind");
        return await this.changeLastStyles(
          text("board"),
          (kept) => withLastStyle(kept, kind, style),
          window,
        );
      }
      case "app.board.style.forget": {
        const kind = text("kind");
        return await this.changeLastStyles(
          text("board"),
          (kept) => withoutLastStyle(kept, kind),
          window,
        );
      }
      case "app.board.style.read":
        return await this.readLastStyles(text("board"), window);
      case "app.board.camera.read":
        return await this.readBoardCamera(text("board"), window);
      case "app.device.read":
        return await this.readDeviceState(given("board"), window);
      case "app.device.keep":
        return await this.keepDeviceState(text("key"), given("board"), text("value"), window);
      case "app.vault.retention":
        return await this.setRetention(text("retention"), window);
      case "app.vault.save":
        return await this.retrySaves(window);
      case "app.folder.show":
        return await this.showInExplorer(text("path"), window);
      case "app.link.open":
        return await this.openLink(text("href"));
      case "app.whatsnew.seen":
        if (this.notes !== null) {
          await this.options.appState.setSetting(WHATS_NEW_SETTING, this.notes.version);
        }
        return await this.snapshot(window);
      case "app.notices.read":
        return await shippedNotices();
      case "app.update.install":
        await this.updates().install();
        return await this.snapshot(window);
      case "app.crash.seen":
        this.crash = null;
        await this.options.crashLog?.markSeen();
        return await this.snapshot(window);
      case "app.crash.read":
        return await this.readCrashes();
      case "app.crash.clear":
        this.crash = null;
        await this.options.crashLog?.clear();
        return await this.readCrashes();
      case "app.update.retry":
        await this.updates().retry();
        return await this.snapshot(window);
      case "app.board.reopen":
        return await this.reopenBoard(text("board"), window);

      case "app.provider.try":
      case "app.provider.models":
      case "app.provider.test":
      case "app.provider.refresh":
      case "app.provider.add":
      case "app.provider.rename":
      case "app.provider.remove":
      case "app.provider.key.replace":
      case "app.model.favorite":
      case "app.agent.model.set":
        return await this.models?.run(name, input) ?? await this.snapshot(window);
      case "app.storage.add":
      case "app.storage.test":
      case "app.storage.pause":
      case "app.storage.remove":
      case "app.storage.key.show":
        return await this.storageCommand(name, input, window);
      case "app.agent.run": {
        const ids = ownField(input, "ids");
        return {
          answer: await this.askAgent({
            ...(given("model") === null ? {} : { model: text("model") }),
            ...(given("agent") === null ? {} : { agent: text("agent") }),
            question: text("question"),
            board: given("board"),
            ids: Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [],
            history: ownField(input, "history"),
            project: ownField(input, "project"),
            ...runOf(ownField(input, "run")),
            ...askOf(input),
          }, window),
        };
      }
      case "app.agent.run.stop":
        return { stopped: this.stopAgents(window) };
      default:
        return await this.openVault(text("path"), given("expect") ?? undefined, window);
    }
  }
}
