/**
 * @module
 *
 * The core's project and vault exports, the agents' boards, read-only refusals and opening boards.
 */
import { BoardWorkerRestarted } from "./boardPool.ts";
import { logFailure } from "./failureLog.ts";
import { loggedFallback } from "@notorious/validation/errorReports";
import { ArgumentError, InvalidOperationError, NotFoundError } from "@notorious/validation/errors";
import { CollaborationClient } from "@notorious/collaboration-server";
import { CONTENT_ADD_INPUT, isAgentCommand, RECIPE_COMMAND_NAMES } from "@notorious/commands";
import { refusal, type Transport } from "@notorious/protocol";
import { ownField } from "@notorious/validation";
import { newId, type VaultRecord } from "@notorious/vault";
import type { ExportFormat, TreeEntry, VaultBoards } from "@notorious/model";
import { type KnownFolder, withoutFolders } from "./agentMessages.ts";
import { vaultBoardsFromTree } from "./vaultBoards.ts";
import { projectsOfTree } from "./agentProjects.ts";
import type { ProjectSummary } from "@notorious/mcp-gateway";
import { BRAND_COLOR_COMMANDS } from "./brandColors.ts";
import { exportTemplates, TEMPLATE_COMMANDS } from "./templates.ts";
import { agentCaller, runRecipeCommand, vaultAndRecipeFiles } from "./recipes.ts";
import { STYLE_PRESET_COMMANDS } from "./stylePresets.ts";
import { MAIN_WINDOW } from "./windowSession.ts";
import { boardCost } from "./boardResidency.ts";
import { AttachedVault } from "./attachedVault.ts";
import type { AgentScope } from "./agentReach.ts";
import { agentTransport } from "./agentConnection.ts";
import { type BoardSnapshot, BoardView } from "./boardView.ts";
import { openedView } from "./openedViews.ts";
import { VaultThread } from "./vaultThread.ts";
import { VaultRestarted } from "./vaultRefusals.ts";
import type { RunnerScope } from "@notorious/mcp-gateway";
import {
  boardForExport,
  exportCollectionToFolder,
  exportFolderProblem,
  type ExportResult,
} from "./exportThread.ts";
import type { ExportBoardAt } from "@notorious/model";
import { type BoardReadOnly, READ_ONLY_MESSAGES } from "./boardReadOnly.ts";
import { boardMissing, LOAD_ATTEMPTS, vaultClosed } from "./appCoreTypes.ts";
import { AppCoreExports } from "./appCoreExports.ts";

/**
 * The core's project and vault exports, the agents' boards, read-only refusals and opening boards.
 */
export abstract class AppCoreAgents extends AppCoreExports {
  protected abstract agentLeft(vault: AttachedVault): void;
  protected abstract attachToVault(vault: AttachedVault, board: string): Promise<void>;

  /**
   * Writes every board of a project, and of the projects inside it, into a new folder named
   * after the project, in an open format.
   */
  override async exportProject(
    project: string,
    format: ExportFormat,
    folder: string,
    window: string = MAIN_WINDOW,
  ): Promise<ExportResult> {
    const entries = this.vaultAt(window)?.thread.entries ?? [];
    const known = entries.find((entry) => entry.kind === "project" && entry.id === project);
    if (known === undefined) {
      throw new NotFoundError({
        message: `no project ${project.slice(0, 64)}`,
        context: { what: "project" },
      });
    }
    const resolved = await this.exportFolder(folder, window);
    // The project's boards, and the boards they link to, are written together.
    const boards = await this.boardsUnder(entries, project);
    if (boards.length === 0) {
      throw new InvalidOperationError({ message: `${known.name} has no boards to export` });
    }
    const linked = await this.linkedBoards(boards, entries);
    return this.wrote(
      await exportCollectionToFolder(
        known.name,
        [...boards, ...linked],
        format,
        resolved,
        this.exportProgress,
        await this.vaultBoards(window),
        this.pictureReader(window),
        [],
        [],
        [],
        this.space,
      ),
    );
  }

  /**
   * Writes every board of the open vault, each in its project's folder, into a new folder named
   * after the vault, in an open format.
   */
  override async exportVault(
    format: ExportFormat,
    folder: string,
    window: string = MAIN_WINDOW,
  ): Promise<ExportResult> {
    const vault = this.vaultAt(window);
    if (vault === null) throw vaultClosed("Open a vault first");
    const resolved = await this.exportFolder(folder, window);
    const boards = await this.boardsUnder(vault.thread.entries, null);
    if (boards.length === 0) {
      throw new InvalidOperationError({ message: `${vault.record.name} has no boards to export` });
    }
    return this.wrote(
      await exportCollectionToFolder(
        vault.record.name,
        boards,
        format,
        resolved,
        this.exportProgress,
        await this.vaultBoards(window),
        this.pictureReader(window),
        vault.thread.brandColors,
        await exportTemplates(vault.thread),
        vault.thread.stylePresets,
        this.space,
        await vaultAndRecipeFiles(vault.thread, vault.record.name, boards),
      ),
    );
  }

  /**
   * Every board under `top` (a project, or null for the whole vault), with the names of the
   * projects between it and `top`, outermost first.
   */
  protected async boardsUnder(
    entries: readonly TreeEntry[],
    top: string | null,
  ): Promise<ExportBoardAt[]> {
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    const foldersOf = (entry: TreeEntry): string[] | null => {
      const names: string[] = [];
      // Walk up to `top`; a board outside it answers null.
      for (let at = entry.parent; at !== top; at = byId.get(at)?.parent ?? null) {
        if (at === null) return null;
        names.unshift(byId.get(at)?.name ?? "");
      }
      return names;
    };
    const boards: ExportBoardAt[] = [];
    for (const entry of entries) {
      if (entry.kind !== "board" || entry.documentId === null) continue;
      const folders = foldersOf(entry);
      if (folders === null) continue;
      boards.push({
        folders,
        board: boardForExport(
          entry.name,
          await this.boardToWrite(entry.documentId),
          entry.documentId,
        ),
      });
    }
    return boards;
  }

  /**
   * The folder an export goes to, resolved, or a thrown reason it cannot be used.
   */
  protected override async exportFolder(folder: string, window: string): Promise<string> {
    const place = await this.personChose(folder, "Choose where to export");
    let resolved: string;
    try {
      resolved = await Deno.realPath(place);
    } catch (error) {
      throw new NotFoundError({
        message: "Can't find this folder. Choose a folder that exists",
        context: { what: "folder" },
        cause: error,
      });
    }
    const problem = exportFolderProblem(resolved, this.vaultAt(window)?.thread.folder ?? null);
    if (problem !== undefined) {
      throw new ArgumentError({ message: problem, context: { argument: "folder" } });
    }
    return resolved;
  }

  /**
   * The boards of the vault on screen, by document id and name.
   */
  override boards(window: string = MAIN_WINDOW): { readonly id: string; readonly name: string }[] {
    return this.vaultAt(window)?.boardList() ?? [];
  }

  /**
   * The boards an agent may list: those of the vault its scope names, attached again if it was
   * let go, or of the vault on screen when its scope names none.
   */
  async agentBoards(
    vault: string | null,
  ): Promise<{ readonly id: string; readonly name: string }[]> {
    if (vault === null) return this.boards();
    return (await this.agentVault(vault)).boardList();
  }

  /**
   * The projects an agent may be told of (#3970): those of the vault its scope names, attached
   * again if it was let go, or of the vault on screen when its scope names none, each with the
   * boards directly in it. The gateway narrows them to the agent's scope.
   */
  async agentProjects(vault: string | null): Promise<readonly ProjectSummary[]> {
    if (vault === null) return projectsOfTree(this.vaultAt(MAIN_WINDOW)?.entries ?? []);
    return projectsOfTree((await this.agentVault(vault)).entries);
  }

  /**
   * The boards an agent's board links are read against (ADR-0072): those of the vault its scope
   * names, attached again if it was let go, or of the vault on screen when its scope names none,
   * with the project each sits in and the boards in Recently deleted.
   */
  async agentVaultBoards(vault: string | null): Promise<VaultBoards> {
    const attached = await this.agentVault(vault);
    return vaultBoardsFromTree(attached.entries, await this.removals(attached));
  }

  /**
   * Refuses a command that is not a vault command an agent may run.
   */
  protected refuseUnlessAgents(name: string): void {
    if (this.registry.get(name)?.kind !== "vault" || isAgentCommand(name)) {
      throw new NotFoundError({
        message: `${String(name).slice(0, 64)} is not a vault command`,
        context: { what: "command" },
      });
    }
    // Accepting a thread's work is a person's: refused here whatever the gateway lists or the key
    // reaches, so a caller that skips the gateway's refusal still gets none (#4026).
    const people = this.registry.get(name);
    if (people?.kind === "vault" && people.peopleOnly !== undefined) {
      throw new InvalidOperationError({
        code: "agent.refused",
        message: people.peopleOnly,
        context: { what: "command" },
      });
    }
  }

  /**
   * Runs a vault command for an agent, in the vault its scope names.
   */
  override async runAgentCommand(
    name: string,
    input: unknown,
    vault: string | null,
    scope: RunnerScope | null = null,
    agent: string | null = null,
  ): Promise<unknown> {
    this.refuseUnlessAgents(name);
    try {
      if (vault !== null) await this.agentVault(vault);
      // An agent is answered the brand colors alone, never the app, which names the person's
      // folders and vaults.
      const command = this.registry.get(name);
      if (command !== undefined && BRAND_COLOR_COMMANDS.has(name)) {
        const read = command.input.read(input, "input");
        return { brandColors: await this.changeBrandColors(name, read, vault) };
      }
      if (command !== undefined && TEMPLATE_COMMANDS.has(name)) {
        const read = command.input.read(input, "input");
        return { templates: await this.changeTemplates(name, read, vault) };
      }
      if (command !== undefined && STYLE_PRESET_COMMANDS.has(name)) {
        const read = command.input.read(input, "input");
        return { stylePresets: await this.changeStylePresets(name, read, vault) };
      }
      if (command !== undefined && RECIPE_COMMAND_NAMES.has(name)) {
        const read = command.input.read(input, "input");
        const thread = (await this.agentVault(vault)).thread;
        return await runRecipeCommand(thread, name, read, agentCaller(scope, agent), newId);
      }
      // Asked as the agent, by the name its writes are signed with: run as the person's command, it
      // would leave out the person's changes and list the agent's own.
      if (name === "vault.board.changed.list") {
        const self = { kind: "agent", name: agentCaller(scope, agent).name } as const;
        return await this.listChanged(input, vault, self);
      }
      if (name === "vault.content.add") {
        return await this.addContent(
          CONTENT_ADD_INPUT.read(input, "input"),
          vault,
          MAIN_WINDOW,
          scope,
          agent,
        );
      }
      return await this.runCommand(name, input, vault);
    } catch (error) {
      // An agent is told the failure without the person's folders (#800); the failure itself is
      // kept as the cause, for the log.
      throw new InvalidOperationError({
        code: "agent.refused",
        message: await this.agentMessage(error),
        cause: error,
      });
    }
  }

  /**
   * A failure as an agent may read it: the folders of the vaults this computer knows, the default
   * vault location and the app data folders replaced by plain names, or a plain sentence when it
   * still names an absolute path (#800).
   */
  async agentMessage(error: unknown): Promise<string> {
    const message = error instanceof Error ? error.message : "refused";
    const records = await this.options.appState.listVaults()
      .catch((error) => loggedFallback<VaultRecord[]>(error, [], "core"));
    const folders: KnownFolder[] = records.map((record) => ({
      path: record.path,
      label: `the folder of ${record.name}`,
    }));
    const { defaultLocation, journalFolder, searchFolder } = this.options;
    folders.push({ path: defaultLocation, label: "the default vault location" });
    for (const folder of [journalFolder, searchFolder]) {
      if (folder !== undefined) folders.push({ path: folder, label: "the app data folder" });
    }
    return withoutFolders(message, folders);
  }

  /**
   * The refusal an agent's edit `message` to board `board` gets while the board can't be written,
   * naming why and answering the message's id; null while it can (#237).
   */
  protected readOnlyRefusal(board: string, message: unknown): ReturnType<typeof refusal> | null {
    const readOnly = this.readOnlyReason(board);
    if (readOnly === null) return null;
    const id = ownField(message, "id");
    const answered = typeof id === "number" && Number.isSafeInteger(id) ? id : null;
    return refusal(answered, "not_allowed", READ_ONLY_MESSAGES[readOnly]);
  }

  /**
   * Why board `board` can't be written now, or null when it can (#237): its vault's folder
   * refuses writes, or can't be reached. A board no attached vault holds is not read-only here;
   * opening it fails on its own. One shut for a newer schema stays shut until it was let go to open
   * afresh, or an edit could be on its way as its connections close and be answered as refused.
   */
  readOnlyReason(board: string): BoardReadOnly | null {
    if (this.reopening.has(board)) return "newer_format";
    const health = this.vaultOfBoard(board)?.health;
    // A vault a newer build wrote comes first, then a newer board, then a vault whose tree a newer
    // build updated: no fix opens any of them, only an update (ADR-0308, ADR-0408).
    if (health?.newerVault === true) return "newer_vault";
    if (health?.newerBoards?.includes(board) === true) return "newer_format";
    if (health?.newerTree === true) return "newer_vault";
    const reach = health?.reach;
    if (reach === "denied") return "folder_read_only";
    if (reach === "moved") return "vault_moved";
    return null;
  }

  /**
   * Lets go of boards that were shut to writes for a newer schema and are readable again
   * (ADR-0304), so the next use opens them afresh from the files: the other devices' changes come
   * in and the board is migrated again. The person's view is told to load the board again, and
   * agents connected to it reconnect, as after a board worker restart. A board that cannot be
   * saved first stays as it is and is tried again at the next health check. Until it was let go the
   * board takes no edit (`readOnlyReason`), so none is on its way when its connections close.
   */
  protected override reopenReturned(vault: AttachedVault, boards: readonly string[]): void {
    for (const board of boards) {
      if (this.reopening.has(board) || !vault.boards.has(board)) continue;
      const letGo = this.letGoToReopen(board).then((done) => {
        this.reopening.delete(board);
        if (!done) return;
        this.emit({ type: "board.reloaded", board });
        this.search.readAgain(vault.id, board);
      }).catch((error) => {
        this.reopening.delete(board);
        logFailure(error);
      });
      this.reopening.set(board, letGo);
    }
  }

  /**
   * Saves a board and lets it go, once no view of it is opening: the letting go waits for the view
   * that is there to close, and a view asked for after it waits for the letting go (`ensureOpen`), so
   * one in between would have each wait for the other. Answers whether the board was let go.
   */
  private async letGoToReopen(board: string): Promise<boolean> {
    for (;;) {
      const opening = this.viewsOpening.get(board);
      if (opening !== undefined) await openedView(opening);
      if (await this.unloadBoard(board, () => !this.viewsOpening.has(board))) return true;
      if (!this.viewsOpening.has(board)) return false;
    }
  }

  protected override vaultOfBoard(board: string): AttachedVault | null {
    for (const vault of this.attached.values()) if (vault.boards.has(board)) return vault;
    for (const vault of this.attached.values()) if (vault.has(board)) return vault;
    return null;
  }

  /**
   * Makes sure a board is open on its board worker, loading it from the vault the first time.
   */
  protected override async ensureOpen(board: string): Promise<void> {
    // A board unloading finishes first, so it loads again from what it saved: loaded before the
    // vault worker let it go, it would be the board as it was, and let go under its new port.
    await this.internalResidency.unloading(board);
    // One being let go to open afresh is still open while it saves, and an open made then is waited
    // for before it closes, so only one asked for after that waits here.
    if (this.vaultOfBoard(board)?.boards.has(board) !== true) await this.reopening.get(board);
    if (this.internalBoards.isOpen(board)) return;
    // Opens asked for at once (several agents reconnecting) share one.
    let opening = this.boardsOpening.get(board);
    if (opening === undefined) {
      opening = this.internalOpenBoard(board).finally(() => this.boardsOpening.delete(board));
      this.boardsOpening.set(board, opening);
    }
    await opening;
  }

  /**
   * Loads a board from the vault worker and opens it on its board worker.
   */
  protected async internalOpenBoard(board: string): Promise<void> {
    if (this.internalBoards.isOpen(board)) return;
    const vault = this.vaultOfBoard(board);
    if (vault === null) throw boardMissing(`no board ${board}`);
    const { thread, changes, state } = await this.internalLoadFromVault(vault, board);
    // The relationship index saved at its last close, which the board worker checks (#1270).
    const relationships = await this.relationshipFiles.read(vault.id, board)
      .catch((error) => loggedFallback(error, null, "core"));
    // The board worker works out the board's summary from every change, whoever made it.
    const summaries = new MessageChannel();
    this.listenForSummaries(board, vault.id, summaries.port1);
    try {
      const floors = await vault.readFloors(thread);
      await this.internalBoards.open(
        board,
        state,
        changes.port2,
        summaries.port2,
        relationships,
        floors,
      );
    } catch (error) {
      summaries.port1.close();
      this.summaryPorts.delete(board);
      throw error;
    }
    vault.boards.add(board);
    // Counted against the boards' memory budget, which may unload others idle longer, by what
    // the board worker's memory grew as it opened the board (#1667).
    this.internalResidency.loaded(
      board,
      boardCost(state.byteLength, this.internalBoards.grownOf(board)),
    );
    // A vault worker replaced while this board opened is given it too, with every batch the
    // board worker has not had confirmed.
    if (vault.thread !== thread) await this.attachToVault(vault, board);
  }

  /**
   * Loads a board from its vault's worker running now. A worker restarted while it loaded
   * refuses the load with VaultRestarted; reading a board changes nothing, so it is loaded again
   * from the fresh worker, up to LOAD_ATTEMPTS times in all.
   */
  protected async internalLoadFromVault(
    vault: AttachedVault,
    board: string,
  ): Promise<{ thread: VaultThread; changes: MessageChannel; state: Uint8Array }> {
    for (let attempt = 1;; attempt++) {
      await vault.restart;
      // The board worker sends each batch on one end; the vault worker saves from the other.
      const thread = vault.thread;
      const changes = new MessageChannel();
      try {
        return { thread, changes, state: await thread.loadBoard(board, changes.port1) };
      } catch (error) {
        changes.port2.close();
        if (!(error instanceof VaultRestarted) || attempt >= LOAD_ATTEMPTS) throw error;
      }
    }
  }

  /**
   * The person's view of a board, opened on first use.
   */
  protected override view(board: string): Promise<BoardView> {
    // Each request for the person starts the board's idle wait again.
    this.internalResidency.touch(board);
    const open = this.views.get(board);
    if (open !== undefined) return open;
    // The person views boards of a vault a window shows only, never one an agent has open in
    // another vault. Which window may ask for it is the page bridge's check (`windowHolds`).
    if (!this.shownHolds(board)) return Promise.reject(boardMissing(`no board ${board}`));
    const restarts = this.workerRestarts.get(board) ?? 0;
    const opening: Promise<BoardView> = this.connectView(board).catch((error) => {
      // A view that failed to open is forgotten (unless a newer one took its place after a restart
      // of the board's worker), so the next use opens it afresh; the caller that asked for it
      // hears why. A failure across such a restart is the restart (#3898).
      if (this.views.get(board) === opening) this.views.delete(board);
      if ((this.workerRestarts.get(board) ?? 0) !== restarts) throw new BoardWorkerRestarted(board);
      throw error;
    });
    this.views.set(board, opening);
    this.viewsOpening.set(board, opening);
    void openedView(opening).then(() => {
      if (this.viewsOpening.get(board) === opening) this.viewsOpening.delete(board);
    });
    return opening;
  }

  /**
   * Opens the person's connection to a board's worker and the view over it. While it connects,
   * `connecting` holds the client, so a worker that fails meanwhile can end it.
   */
  private async connectView(board: string): Promise<BoardView> {
    await this.ensureOpen(board);
    const client = new CollaborationClient(this.internalBoards.connect(board));
    this.connecting.set(board, client);
    try {
      await client.hello({ kind: "person", name: this.options.person });
      // Every session the person has had is theirs, so none is ever drawn as someone else.
      const session = client.peer?.session;
      if (session !== undefined) this.ownSessions.add(session);
      const replica = await client.subscribe(board);
      return new BoardView(
        board,
        client,
        replica,
        (event) => this.emit(event),
        this.solve,
        (other) => this.ownSessions.has(other),
      );
    } finally {
      if (this.connecting.get(board) === client) this.connecting.delete(board);
    }
  }

  /**
   * Whether the vault some window shows holds `board`.
   */
  protected shownHolds(board: string): boolean {
    for (const session of this.sessions.values()) {
      if (session.shown !== null && this.attached.get(session.shown)?.has(board) === true) {
        return true;
      }
    }
    return false;
  }

  /**
   * The id of the vault the first window shows, or null with none open.
   */
  get openVaultId(): string | null {
    return this.sessions.get(MAIN_WINDOW)?.shown ?? null;
  }

  /**
   * The ids of every vault the core holds open: the one on screen and each an agent works in.
   */
  get attachedVaults(): string[] {
    return [...this.attached.keys()];
  }

  /**
   * Opens a board for the person and answers the whole board. A view closed while it was read, as
   * when the board is let go to open afresh (`reopenReturned`), has nothing to answer: the board is
   * read from the view that takes its place.
   */
  override async openBoard(board: string): Promise<BoardSnapshot> {
    for (;;) {
      const opening = this.view(board);
      const view = await opening;
      try {
        return this.person.snapshotOf(board, await view.snapshot());
      } catch (error) {
        if (this.views.get(board) === opening) throw error;
      }
    }
  }

  /**
   * A new collaboration connection to a board, for an agent: a board of the vault its scope
   * names, or of the vault on screen when it names none. The vault stays attached while the
   * connection is open, whichever vault the window shows; its runs reach what `scope` shows.
   */
  async connectAgent(
    board: string,
    vault: string | null = null,
    scope?: AgentScope,
  ): Promise<Transport> {
    const target = await this.agentVault(vault);
    if (!target.has(board)) throw boardMissing(`no board ${String(board).slice(0, 64)}`);
    clearTimeout(this.lingering.get(target.id));
    this.lingering.delete(target.id);
    // Counted before the board opens, so neither the vault nor the board is let go meanwhile.
    target.agents++;
    const release = this.internalResidency.use(board);
    let transport: Transport;
    try {
      await this.ensureOpen(board);
      transport = this.internalBoards.connect(board);
    } catch (error) {
      release();
      this.agentLeft(target);
      throw error;
    }
    let left = false;
    const leave = () => {
      if (left) return;
      left = true;
      release();
      this.agentLeft(target);
    };
    // Edits of a board that can't be written are refused there; runs reach what the core vouches.
    return agentTransport(transport, {
      reach: { board, scope, vault: target, search: this.search, host: this.indexHost },
      refusal: (edited, message) => this.readOnlyRefusal(edited, message),
      // A board worked on by an agent tells the page when that starts, and again once WORKING_MS pass with no edit.
      worked: (edited) => this.vaultOfBoard(edited)?.agentWorked(edited),
      leave,
    });
  }
}
