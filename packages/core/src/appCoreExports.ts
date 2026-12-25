/**
 * @module
 *
 * The core's agent questions and the exports of boards as pictures, diagrams and PDFs.
 */
import { loggedFallback } from "@notorious/validation/errorReports";
import { NotFoundError } from "@notorious/validation/errors";
import {
  type AgentAnswer,
  isPictureAsset,
  type PictureLook,
  type ThreadMessageView,
} from "@notorious/protocol";
import type { ModelReference } from "@notorious/protocol/providers";
import { ownField } from "@notorious/validation";
import {
  type ExportFormat,
  exportLinks,
  NO_VAULT_BOARDS,
  notesToWorkOut,
  type NoteText,
  type TreeEntry,
  type VaultBoards,
} from "@notorious/model";
import type { NoteWorkedOut } from "@notorious/solve-engine";
import type { BoardSnapshot } from "./boardView.ts";
import { workNotes } from "./noteWork.ts";
import { openedView } from "./openedViews.ts";
import { vaultBoardsFromTree } from "./vaultBoards.ts";
import { MAIN_WINDOW } from "./windowSession.ts";
import { VAULT_WORKER_GONE } from "./vaultRefusals.ts";
import { NO_WINDOW } from "./imageRequests.ts";
import { type DiagramFileFormat, diagramsAmong, exportDiagramsToFolder } from "./diagramExport.ts";
import { pictureLook, PictureRefusal, pictureScale, pictureSelection } from "./exportPicture.ts";
import {
  exportPdfFile,
  exportPictureFile,
  exportSvgFile,
  type FileExport,
  type PictureAsk,
  pictureAsk,
  PLAIN_PICTURE,
} from "./boardPictures.ts";
import {
  boardForExport,
  type ExportResult,
  type ExportRun,
  exportToFolder,
  NO_PICTURES,
  type PictureReader,
} from "./exportThread.ts";
import type { ExportBoardAt } from "@notorious/model";
import type { AgentQuestion, AgentRunSession, ContextBlock } from "./agentRun.ts";
import { type ChatTurnLinks, tellChatTurn } from "./chatTurnLinks.ts";
import { builtInName, builtInScope, BuiltInSession } from "./builtInAgent.ts";
import { boardMissing, type ThreadPost } from "./appCoreTypes.ts";
import { deviceStateOf } from "./deviceState.ts";
import { AppCoreTree } from "./appCoreTree.ts";

/**
 * The core's agent questions and the exports of boards as pictures, diagrams and PDFs.
 */
export abstract class AppCoreExports extends AppCoreTree {
  abstract threadPost(post: ThreadPost, vault: string | null): Promise<ThreadMessageView>;

  /**
   * Asks a model the person added about blocks of a board, as an agent session of the core, its turn
   * in a fenced worker (#107, #1441, ADR-0213, ADR-0337, ADR-0536): answers its reply or why none.
   */
  override async askAgent(
    input: AgentQuestion,
    window: string = MAIN_WINDOW,
  ): Promise<AgentAnswer> {
    const models = this.models;
    if (models === null) {
      throw new NotFoundError({ message: "That model is not added.", context: { what: "model" } });
    }
    // The model the turn started on, once its agent's model is resolved.
    let reference: ModelReference | null = null;
    // The run's parts are the core's own: the model's key, the blocks, the agent session, the
    // thread, and the progress the page follows.
    const answer = await this.agentRuns.ask(
      {
        credentials: async (model, agent) => {
          const target = await models.runTarget(agent, model);
          if (target === null) return null;
          // What the turn started on is asked again before each of its tool calls.
          reference = target.reference;
          return target.address;
        },
        available: () =>
          reference === null ? Promise.resolve(null) : models.availability(reference),
        blocks: (board, ids) => this.contextBlocks(board, ids, window),
        turns: this.options.models?.turns,
        open: (model, board) => this.openBuiltIn(model, board, window),
        keep: async (thread, text, kind, author) => {
          await this.keepRun(thread, text, kind, author, window);
          // The question is the thread's first message: from here a reload can read the turn back.
          if (kind === "request") await this.rememberChatTurn("begin", input, thread);
        },
        progress: (run, event) => this.emit({ type: "run.event", run, window, event }),
      },
      input,
      window,
    );
    await this.rememberChatTurn("end", input, answer.thread);
    return answer;
  }

  /**
   * Tells the device state that the turn of `input` in vault thread `thread` began or ended, so the
   * chat's last conversation on a board is read back after a reload (ADR-0670). A turn with no board
   * or no chat named, or a device state that cannot be written, is not remembered and the run goes on.
   */
  protected rememberChatTurn(
    which: "begin" | "end",
    input: AgentQuestion,
    thread: string | null,
  ): Promise<boolean> {
    const device = deviceStateOf(this.options.appState);
    const links: ChatTurnLinks = {
      begin: (turn) => device.linkChatTurn(turn.board, turn.chat, turn.thread),
      end: (turn) => device.endChatTurn(turn.board, turn.chat, turn.thread),
    };
    return tellChatTurn(links, which, { board: input.board, chat: input.chat, thread });
  }

  /**
   * Stops the built-in agent's runs a window asked for (`app.agent.run.stop`): each ends at its next
   * step, saying so in its thread, and what it did is kept. Answers how many were stopped.
   */
  override stopAgents(window: string = MAIN_WINDOW): number {
    return this.agentRuns.stop(window);
  }

  /**
   * Opens the built-in agent's session for a run: named for `model` with the built-in mark, in
   * the vault the window shows, with the scope `builtInScope` gives it.
   */
  protected async openBuiltIn(
    model: string,
    board: string | null,
    window: string,
  ): Promise<AgentRunSession> {
    const held = board !== null && this.windowHolds(window, board);
    const scope = builtInScope(this.windowVault(window), board, held);
    return await BuiltInSession.open(this.builtIn(), builtInName(model), scope);
  }

  /**
   * The blocks of `board` named in `ids` that it holds, in the order given.
   */
  protected async contextBlocks(
    board: string,
    ids: readonly string[],
    window: string,
  ): Promise<readonly ContextBlock[]> {
    if (!this.windowHolds(window, board)) throw boardMissing(`no board ${board.slice(0, 64)}`);
    const held = new Map((await this.openBoard(board)).blocks.map((block) => [block.id, block]));
    const found = ids.map((id) => held.get(id));
    return found.filter((block) => block !== undefined);
  }

  /**
   * Keeps one message of a built-in agent's run in its thread in a window's vault: the person's
   * request (no `author`), or a message by the agent named `author`.
   */
  protected async keepRun(
    thread: string,
    text: string,
    kind: "request" | "message",
    author: string | null,
    window: string,
  ): Promise<void> {
    const writer = author === null
      ? { kind: "person", name: this.options.person } as const
      : { kind: "agent", name: author } as const;
    await this.threadPost({ thread, text, kind, author: writer }, this.windowVault(window));
  }

  /**
   * The results of `notes` of `board`, by note, each worked out from the text given (noteWork.ts):
   * from the person's view when the board is open with that text, else from the Solve pool.
   */
  protected async notesWorkedOut(
    board: string,
    notes: readonly NoteText[],
  ): Promise<Map<string, NoteWorkedOut>> {
    const opening = this.views.get(board);
    const view = opening === undefined ? null : await openedView(opening);
    return await workNotes(this.solve, view, notes);
  }

  /**
   * The whole board as an export writes it: every note with the results of the text it has now, also
   * on a board nobody has open, whose notes are still to be worked out when it is asked for.
   */
  protected async boardToWrite(board: string): Promise<BoardSnapshot> {
    const snapshot = await this.openBoard(board);
    const worked = await this.notesWorkedOut(board, notesToWorkOut(snapshot.blocks));
    return { ...snapshot, results: [...worked].map(([block, note]) => ({ block, ...note })) };
  }

  /**
   * Writes a board into a folder outside the vault, in an open format (exportThread.ts).
   */
  override async exportBoard(
    board: string,
    format: ExportFormat,
    folder: string,
    fileName: string | null = null,
    window: string = MAIN_WINDOW,
    options: unknown = null,
  ): Promise<ExportResult> {
    const known = this.boards(window).find((entry) => entry.id === board);
    if (known === undefined) throw boardMissing(`no board ${board.slice(0, 64)}`);
    const resolved = await this.exportFolder(folder, window);
    const snapshot = await this.boardToWrite(board);
    const links = exportLinks(await this.vaultBoards(window));
    return this.wrote(
      await exportToFolder(
        snapshot,
        known.name,
        format,
        resolved,
        fileName,
        this.exportProgress,
        links,
        this.pictureReader(window),
        this.space,
        options,
      ),
    );
  }

  /**
   * Writes a PNG or a JPEG picture of a board, or of `blocks` on it, into a folder outside the
   * vault (boardPictures.ts, ADR-0179, ADR-0513). The window showing the board paints it: with
   * none this is refused `no_board`. The folder is confirmed in the system's dialog like every
   * export's. `ask` names an area, a width in pixels and the file type (#1735); the comment pins
   * are painted only when `look` asks for them (#208), as the reference whiteboard's export does.
   */
  async exportBoardPicture(
    board: string,
    folder: string,
    fileName: string | null,
    blocks: readonly string[] | null,
    scale: number,
    look: PictureLook = {},
    window: string = MAIN_WINDOW,
    ask: PictureAsk = PLAIN_PICTURE,
    run: ExportRun | null = null,
  ): Promise<ExportResult> {
    return await exportPictureFile(
      this.pictureHost,
      await this.fileExport(board, folder, fileName, blocks, scale, look, window, ask, run),
    );
  }

  /**
   * Writes the board's own SVG picture, or of `blocks` or an area of it, into a folder outside the
   * vault (#1735, ADR-0513), drawn by the window showing the board.
   */
  async exportBoardSvg(
    board: string,
    folder: string,
    fileName: string | null,
    blocks: readonly string[] | null,
    look: PictureLook = {},
    window: string = MAIN_WINDOW,
    ask: PictureAsk = PLAIN_PICTURE,
    run: ExportRun | null = null,
  ): Promise<ExportResult> {
    return await exportSvgFile(
      this.pictureHost,
      await this.fileExport(board, folder, fileName, blocks, 1, look, window, ask, run),
    );
  }

  /**
   * The export of the picture format `input` names (#1735): a PNG or a JPEG, a PDF, or the board's
   * own SVG, of its area and width when it names them; null for any other format, which the
   * caller writes.
   */
  protected override async pictureExport(
    input: unknown,
    board: string,
    folder: string,
    fileName: string | null,
    window: string,
  ): Promise<ExportResult | null> {
    const format = ownField(input, "format");
    if (format !== "png" && format !== "jpg" && format !== "pdf" && format !== "boardsvg") {
      return null;
    }
    // One export at a time in a window: a second is refused in words, and Cancel is never
    // ambiguous.
    if (this.exportRuns.has(window)) {
      throw new PictureRefusal(
        "rate_limited",
        "An export is already running in this window; wait for it or cancel it first",
      );
    }
    const control = new AbortController();
    const run: ExportRun = { signal: control.signal, writing: false };
    this.exportRuns.set(window, { run, stop: () => control.abort() });
    try {
      return await this.paintedExport(format, input, board, folder, fileName, window, run);
    } finally {
      this.exportRuns.delete(window);
    }
  }

  /**
   * The picture export of `format` that `input` asks for, once its run is set up.
   */
  protected async paintedExport(
    format: "png" | "jpg" | "pdf" | "boardsvg",
    input: unknown,
    board: string,
    folder: string,
    fileName: string | null,
    window: string,
    run: ExportRun,
  ): Promise<ExportResult> {
    // The picture and the look as asked, read strictly, then the one export that suits the format.
    const blocks = pictureSelection(ownField(input, "blocks"));
    const look = pictureLook(input);
    const ask = pictureAsk({
      area: ownField(input, "area"),
      width: ownField(input, "width"),
      scale: ownField(input, "scale"),
      type: format === "jpg" ? "jpg" : "png",
      background: look.background,
    });
    const scale = pictureScale(ownField(input, "scale"));
    if (format === "pdf") {
      return await this.exportBoardPdf(
        board,
        folder,
        fileName,
        blocks,
        scale,
        look,
        window,
        ask,
        run,
      );
    }
    if (format === "boardsvg") {
      return await this.exportBoardSvg(board, folder, fileName, blocks, look, window, ask, run);
    }
    return await this.exportBoardPicture(
      board,
      folder,
      fileName,
      blocks,
      scale,
      look,
      window,
      ask,
      run,
    );
  }

  /**
   * What writing a picture of `board` needs, once the board is known, a window can paint it and
   * the folder is confirmed.
   */
  protected async fileExport(
    board: string,
    folder: string,
    fileName: string | null,
    blocks: readonly string[] | null,
    scale: number,
    look: PictureLook,
    window: string,
    ask: PictureAsk,
    run: ExportRun | null,
  ): Promise<FileExport> {
    const known = this.boards(window).find((entry) => entry.id === board);
    if (known === undefined) throw boardMissing(`no board ${board.slice(0, 64)}`);
    if (!this.canPaint(board)) throw new PictureRefusal("no_board", NO_WINDOW);
    const resolved = await this.exportFolder(folder, window);
    return {
      board,
      vault: this.windowVault(window),
      boardName: known.name,
      folder: resolved,
      fileName,
      blocks,
      scale,
      look,
      ask,
      run,
    };
  }

  /**
   * Writes a board's Mermaid diagrams into a folder outside the vault (#1263, ADR-0334): each
   * one's source as a `.mmd` file, written from the board alone, or each one's drawing as an
   * `.svg` file, drawn by the window showing the board (refused `no_board` with none). `blocks`
   * names the diagrams, every one on the board when null; none is refused `missing`.
   */
  override async exportBoardDiagrams(
    board: string,
    format: DiagramFileFormat,
    folder: string,
    fileName: string | null,
    blocks: readonly string[] | null,
    look: PictureLook = {},
    window: string = MAIN_WINDOW,
  ): Promise<ExportResult> {
    const known = this.boards(window).find((entry) => entry.id === board);
    if (known === undefined) throw boardMissing(`no board ${board.slice(0, 64)}`);
    if (format === "svg" && !this.canPaint(board)) throw new PictureRefusal("no_board", NO_WINDOW);
    const resolved = await this.exportFolder(folder, window);
    const write = async () =>
      this.wrote(
        await exportDiagramsToFolder({
          folder: resolved,
          fileName,
          diagrams: diagramsAmong((await this.openBoard(board)).blocks, blocks),
          format,
          draw: (id) => this.images.requestDrawing(board, id, look.theme ?? null),
          progress: this.exportProgress,
          space: this.space,
        }),
      );
    // A source needs no window; a drawing waits for one that can draw the board.
    if (format === "mmd") return await write();
    return await this.painted(board, this.windowVault(window), write, this.refusePicture);
  }

  /**
   * Whether a window can paint `board` now or the host can open a render window for it.
   */
  protected canPaint(board: string): boolean {
    return this.images.showing(board) || this.render?.available === true;
  }

  /**
   * Writes a PDF of a board into `folder` (#236, ADR-0206): a page for each frame named, in the
   * order of frames, or for each frame on the board's level when none are named, each painted by
   * the window showing the board; with an area in `ask`, one page of that part (#1735). Refused
   * `no_board` with no window.
   */
  async exportBoardPdf(
    board: string,
    folder: string,
    fileName: string | null,
    blocks: readonly string[] | null,
    scale: number,
    look: PictureLook = {},
    window: string = MAIN_WINDOW,
    ask: PictureAsk = PLAIN_PICTURE,
    run: ExportRun | null = null,
  ): Promise<ExportResult> {
    return await exportPdfFile(
      this.pictureHost,
      await this.fileExport(board, folder, fileName, blocks, scale, look, window, ask, run),
    );
  }

  /**
   * Reads pictures' originals and table rows' files (#1411) from the open vault for an export,
   * null for one it does not hold.
   */
  protected pictureReader(window: string): PictureReader {
    const vault = this.vaultAt(window);
    if (vault === null) return NO_PICTURES;
    return (asset) =>
      (isPictureAsset(asset) ? vault.thread.getImage(asset) : vault.thread.getFile(asset))
        .catch((error) => loggedFallback(error, null, "core", ...VAULT_WORKER_GONE));
  }

  /**
   * The boards of the vault on screen as board links read them, or none with no vault open.
   */
  protected async vaultBoards(window: string): Promise<VaultBoards> {
    const vault = this.vaultAt(window);
    if (vault === null) return NO_VAULT_BOARDS;
    return vaultBoardsFromTree(vault.thread.entries, await this.removals(vault));
  }

  /**
   * The boards `boards` link to that are not among them, and those they link to in turn, each
   * written at the top of the export, beside the boards that link to it, so every link in the
   * exported folder opens its board. A board the tree does not hold is left out.
   */
  protected async linkedBoards(
    boards: readonly ExportBoardAt[],
    entries: readonly TreeEntry[],
  ): Promise<ExportBoardAt[]> {
    const byDocument = new Map(
      entries.flatMap((entry) =>
        entry.kind === "board" && entry.documentId !== null ? [[entry.documentId, entry]] : []
      ),
    );
    const taken = new Set(boards.flatMap((item) => item.board.id ?? []));
    const added: ExportBoardAt[] = [];
    // Breadth first over the links, each board once, so a cycle of links ends.
    const queue = [...boards];
    for (let at = 0; at < queue.length; at++) {
      for (const block of queue[at]?.board.blocks ?? []) {
        const entry = block.target === undefined ? undefined : byDocument.get(block.target);
        if (entry === undefined || entry.documentId === null || taken.has(entry.documentId)) {
          continue;
        }
        taken.add(entry.documentId);
        const snapshot = await this.boardToWrite(entry.documentId);
        const item = { folders: [], board: boardForExport(entry.name, snapshot, entry.documentId) };
        added.push(item);
        queue.push(item);
      }
    }
    return added;
  }
}
