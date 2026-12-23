/**
 * @module
 *
 * The board controller's makers of its parts, opening and previews.
 */
import { failure } from "../boardMessage.ts";
import {
  BoardScene,
  type Camera,
  pageSceneTheme,
  type Point,
  type SceneEvents,
  type SceneTheme,
  type Tool,
} from "@notorious/canvas";
import { followPreviewDifference } from "../codeModePreviewFollow.ts";
import { followReactions } from "../shownPeers.ts";
import { type ConnectorSide, labelsOf, type NextStickyDirection } from "@notorious/model/blocks";
import { lockedHint } from "../lockSelection.ts";
import { currentPlatform } from "../keyboard/keyPress.ts";
import type { DrawnLine } from "@notorious/model/fragment";
import { Duplicator } from "../duplicates.ts";
import { BoardClipboard } from "../boardClipboard.ts";
import type { PastedClipboard } from "../editing/pendingKeys.ts";
import { KindInstances } from "../blocks/kindInstances.ts";
import { pageLater, ShiftPeek } from "../shiftPeek.ts";
import { keyFocus } from "../keyboard/shortcutDispatcher.ts";
import { floatingRects, readClearOfChrome, safeArea } from "../canvasInsets.ts";
import { type ClearView, roomMiddle } from "../clearPlace.ts";
import type { BoardFind, ReplaceOutcome } from "../boardFind.ts";
import { boardFind, searchThroughCore } from "../boardFindWiring.ts";
import { watchBoardMenu } from "../toolbarWiring.ts";
import { type Bridge, BridgeError } from "../bridge.ts";
import { fallbackWhenExpected, FormatError, ignoreExpected } from "@notorious/validation/errors";
import {
  BOARD_CAMERA_READ,
  type Reactor,
  type Replaced,
  type SkippedItem,
} from "@notorious/protocol";
import { callInput, type CommandCall, frameAtIn, newItemId } from "../edits.ts";
import type { MapRelation, ReplaceInput } from "@notorious/commands";
import { composeBoardEditing } from "../editing/composeBoardEditing.ts";
import type { BreakOutcome } from "../editing/editController/editTypes.ts";
import type { EditController } from "../editing/editController/editController.ts";
import type { LeaseOutcome } from "../editing/editLease.ts";
import { type RunOutcome } from "../editing/sessionSender.ts";
import { followThemeChanges } from "../boardThemeFollow.ts";
import { sceneLookup } from "../blockLookup.ts";
import { drawingsFor } from "../boardDiagrams.ts";
import type { DiagramDrawings } from "../diagramDrawings.ts";
import type { DiagramOutcome } from "@notorious/diagrams";
import { PAGE_DIAGRAM_RENDERER } from "../diagramRenderer.ts";
import { editorFiles } from "../editorFiles.ts";
import { AgentPictures, type PictureTheme } from "../agentPictures.ts";
import { addItems, type PictureAdding } from "../pictureAdd.ts";
import { pluginOffDrop } from "../boardDrop.ts";
import { keptCamera } from "../cameraKeeper.ts";
import { fittingCamera } from "../boardPreview.ts";
import { previewParts, screenLook } from "../boardPreviewWiring.ts";
import { clearOpenMarks, markOpen } from "../openMarks.ts";
import type { OpenPreview } from "../openPreview.ts";
import { type BoardEditor, nextFrame, revealBox } from "../plugins/boardEditor.ts";
import { eachBoardPart, makeBoardEditor, makeLabelEdits } from "../plugins/pageComposition.ts";
import { pageTheme } from "../screenTheme.ts";
import type { LabelEdits } from "../plugins/linesPart.ts";
import { placeCaret } from "../editing/lineLabels.ts";
import type { KeptSendHost } from "../editing/keptSend.ts";
import { refusalWords } from "../refusalWords.ts";
import { AltTextEdit } from "../editing/altTextEdit.ts";
import { BoardControllerState } from "./boardControllerState.ts";

/**
 * The board controller's makers of its parts, opening and previews.
 */
export abstract class BoardControllerParts extends BoardControllerState {
  protected abstract addMapNode(
    block: string,
    relation: MapRelation,
    side?: ConnectorSide,
  ): Promise<void>;
  protected abstract addNext(block: string, direction: NextStickyDirection): Promise<void>;
  protected abstract arrive(scene: BoardScene, kept: Camera | null): void;
  protected abstract breakLock(id: string): Promise<BreakOutcome>;
  abstract get busy(): boolean;
  protected abstract diagramDrawing(
    id: string,
    theme: PictureTheme | null,
  ): Promise<DiagramOutcome | null>;
  protected abstract failed(error: unknown): void;
  protected abstract lease(id: string, phase: "begin" | "end"): Promise<LeaseOutcome>;
  abstract listenToDrops(): () => void;
  protected abstract openingCamera(
    scene: BoardScene,
    arrival: { readonly camera: Camera | null } | null,
    kept: Camera | null,
  ): Camera | null;
  protected abstract pasteIntoSelected(clipboard: PastedClipboard): boolean;
  protected abstract pictureAdding(): PictureAdding;
  abstract readOnlyRefused(): false;
  protected abstract replaceText(input: ReplaceInput): Promise<ReplaceOutcome | null>;
  abstract runForCreated(calls: readonly CommandCall[]): Promise<readonly string[] | null>;
  protected abstract runGroup(
    calls: readonly CommandCall[],
    group: string | null,
  ): Promise<RunOutcome>;
  protected abstract sceneEvents(): SceneEvents;
  protected abstract sceneTheme(): SceneTheme;
  abstract selectAndShow(ids: readonly string[]): void;
  abstract self(): Reactor | null;
  abstract get tool(): Tool;
  protected abstract get topic(): string;
  protected abstract written(
    calls: readonly CommandCall[],
    note: string | null,
    extra?: { readonly import?: true; readonly group?: string },
  ): Promise<
    {
      readonly seq: number | null;
      readonly created: readonly string[];
      readonly replaced?: Replaced;
      readonly skipped?: readonly SkippedItem[];
    } | null
  >;

  /**
   * The board's preview: what opens it from the kept picture and what keeps the picture fresh.
   */
  protected override makePreview(board: string, bridge: Bridge): ReturnType<typeof previewParts> {
    return previewParts({
      board,
      bridge,
      source: () => this.imageSource((this.scene?.blocks() ?? []).map((block) => block.id)),
      ready: () => this.fullyLoaded && !this.closed,
      seq: () => this.seq,
      show: (view) => this.chrome.preview?.(view),
    });
  }

  // The kinds' instances, which work through this controller.
  protected override makeInstances(): KindInstances {
    return new KindInstances({
      selection: () => this.scene?.selection ?? [],
      block: (id) => this.scene?.block(id),
      run: (command, input) => this.run([{ command, input: callInput(input) }]),
      edit: (id, request) => void this.edit(id, request),
      lockedBy: (id) => this.scene?.lockedBy(id),
      members: (id) => this.scene?.membersOf(id) ?? [],
      say: (message) => this.chrome.message(message),
      later: (callback) => {
        const frame = requestAnimationFrame(callback);
        return () => cancelAnimationFrame(frame);
      },
    });
  }

  /**
   * Shift held alone on the board, and a right-click menu, send the toolbar away (#101, #1794);
   * answers how to stop listening to both.
   */
  protected override makeShiftPeek(): () => void {
    const stopMenu = watchBoardMenu(this.toolbar);
    const stopPeek = new ShiftPeek({
      later: pageLater,
      peek: (hidden) => this.toolbar.peek(hidden),
      editing: () =>
        this.internalEdits.current() !== null ||
        keyFocus(globalThis.document?.activeElement ?? null) !== "board",
    }).listen(globalThis);
    return () => (stopPeek(), stopMenu());
  }

  /**
   * The label edit over this board (#67): the scene opens a label in place, and its text goes to
   * the board as one `board.connector.label`.
   */
  protected override makeLabelEdits(): LabelEdits {
    return makeLabelEdits({
      ...this.keptSendHost(),
      open: (connector, label, position) =>
        this.scene?.editLabel(connector, label, position) ?? null,
      close: () => this.scene?.endLabelEdit(),
      labels: (connector) => {
        const line = this.scene?.connector(connector);
        return line === undefined ? undefined : labelsOf(line);
      },
      leaveBlockEdit: () => this.internalEdits.leave("switch"),
      focusBoard: () => this.host?.focus({ preventScroll: true }),
      caret: (editor, at) => placeCaret(editor, at, (point) => this.scene?.toScreen(point) ?? null),
      newLabelId: () => `l${newItemId("c").slice(1)}`,
    });
  }

  /**
   * An image's alt text edit over this board (#1327): the field the chrome shows, its text sent
   * as one `board.image.alt_text` and kept until the board takes it.
   */
  protected override makeAltText(): AltTextEdit {
    return new AltTextEdit({
      ...this.keptSendHost(),
      text: (block) => this.scene?.block(block)?.text,
      show: (block) => this.chrome.altText?.(block),
    });
  }

  /**
   * The board's diagram drawings as a Mermaid diagram's editor asks for them (#1412): the drawing
   * of its source as typed, shared with the board, and the hold that keeps the board from drawing
   * the text the edit sends. The same object each time it is read.
   */
  get diagramDrawings(): DiagramDrawings {
    this.drawings ??= drawingsFor(this.diagrams, pageTheme);
    return this.drawings;
  }

  /**
   * The plugin's editor over this board (#1409, ADR-0389): the scene holds its block in the card
   * layer while it holds a part, and its typing goes to the board as it happens, in its group.
   */
  protected override makeBoardEditor(): BoardEditor {
    // Its messages, copies and refusals are said as a label's are; its pin is the scene's.
    const kept = this.keptSendHost();
    return makeBoardEditor({
      block: (id) => this.scene?.block(id),
      pointedRows: (id) => this.pointedContent.rowsOf(id),
      refusesWrite: () => this.internalReadOnly !== null && !this.readOnlyRefused(),
      sayLocked: () => this.chrome.message(failure(lockedHint(currentPlatform()))),
      pin: (id) => this.scene?.setEditing(id),
      selection: () => this.selection,
      select: (ids) => this.select(ids),
      leaveOtherEdits: () => {
        this.internalEdits.leave("switch");
        this.labelEdits.leave("switch");
      },
      run: (calls, group) => this.runGroup(calls, group),
      seq: () => this.seq,
      say: kept.say,
      copy: kept.copy,
      refusal: kept.refusal,
      focusBoard: () => this.host?.focus({ preventScroll: true }),
      later: kept.later,
      frame: nextFrame,
      reveal: (box) => revealBox(this.scene, box),
      readable: (id, size) => readClearOfChrome(this.scene, this.insets, id, size),
      zoom: () => this.scene?.camera.zoom ?? 1,
      // A press on a column's name opens the toolbar's Column menu (#1410).
      openPopup: (popup) => this.toolbar.requestPopup(popup),
      // What the editor opens, keeps and saves goes through the core (ADR-0400).
      ...editorFiles({
        board: this.board,
        bridge: this.bridge,
        prime: (image, bytes) => this.pictures.prime(image, bytes),
        openFiles: (choice) => this.chrome.openFiles?.(choice) ?? Promise.resolve([]),
      }),
    }, () => this.chrome.message(failure(pluginOffDrop())));
  }

  /**
   * How a label's or an alt text's one change is kept until the board takes it (#1325, #1327):
   * run as one change answering the board's answer, sent again later, its words said in the
   * status line, and its text copied when offered back.
   */
  protected keptSendHost(): KeptSendHost {
    return {
      run: (calls) => this.runGroup(calls, null),
      later: (callback, ms) => {
        const timer = setTimeout(callback, ms);
        return () => clearTimeout(timer);
      },
      say: (message, action) => this.chrome.message(message, action),
      // A clipboard that refuses the text rejects with a DOMException: nothing is copied.
      copy: (text) =>
        void navigator.clipboard?.writeText(text).catch((error) =>
          fallbackWhenExpected(error, undefined, DOMException)
        ),
      refusal: (outcome) => refusalWords(outcome),
    };
  }

  /**
   * The editing lifecycle over this board, its scene and the chrome over it, in one controller.
   */
  protected override makeEdits(): EditController {
    return composeBoardEditing({
      scene: () => this.scene,
      insets: this.insets,
      instances: this.internalInstances,
      run: (calls, group) => this.runGroup(calls, group),
      select: (ids) => this.select(ids),
      say: (message, action) => this.chrome.message(message, action),
      focusBoard: () => this.host?.focus({ preventScroll: true }),
      seq: () => this.seq,
      caret: (rect) => this.toolbar.editing(rect),
      addNext: (id, direction) => void this.addNext(id, direction),
      addMapNode: (id, relation) => void this.addMapNode(id, relation),
      lease: (id, phase) => this.lease(id, phase),
      breakLock: (id) => this.breakLock(id),
    });
  }

  /**
   * Answers the core's picture requests for this board (#660, ADR-0142): painted here, as Copy as
   * image paints the selection, and answered through `bridge`.
   */
  protected override makeAgentPictures(bridge: Bridge): AgentPictures {
    return new AgentPictures({
      // An agent's picture and an exported one hold what hidden frames hold (#236).
      source: (ids, theme, comments, visible) =>
        this.imageSource(ids, true, theme, comments, visible),
      // Each link card painted with the picture this device keeps for its page (#1881).
      ...this.linkPictures.painting,
      // A diagram's drawing as SVG (#1263), and a Mermaid source read at once (#1905).
      drawing: (id, theme) => this.diagramDrawing(id, theme),
      check: (source) => PAGE_DIAGRAM_RENDERER.draw({ source, theme: "light" }),
      answer: (answer) => bridge.call("board.image.answer", { ...answer }),
      ready: () => this.whenLoaded(), // a board still loading is waited for (#564)
    });
  }

  /**
   * Resolves true once every block of the first load is on the board and the page's fonts are
   * loaded, or false when the board closes first.
   */
  protected override async whenLoaded(): Promise<boolean> {
    if (!this.fullyLoaded && !this.closed) {
      await new Promise<void>((resolve) => this.loadWaiters.push(resolve));
    }
    if (this.closed) return false;
    await document.fonts?.ready.catch((error) =>
      fallbackWhenExpected(error, undefined, DOMException)
    );
    return !this.closed;
  }

  /**
   * Tells every picture waiting for the load that it is done, or that the board closed.
   */
  protected wakeLoadWaiters(): void {
    const waiting = this.loadWaiters;
    this.loadWaiters = [];
    for (const wake of waiting) wake();
  }

  /**
   * The duplicator over this board: the selection, the scene's blocks and this board's changes.
   */
  protected override makeDuplicator(): Duplicator {
    return new Duplicator({
      selection: () => this.selection,
      block: (id) => this.scene?.block(id),
      editing: () => this.internalEdits.phase !== "idle",
      lockedBy: (id) => this.scene?.lockedBy(id),
      run: (calls) => this.runForCreated(calls),
      selectAndShow: (ids) => this.selectAndShow(ids),
      say: (message) => this.chrome.message(message),
      now: () => performance.now(),
    });
  }

  /**
   * The lines selected with no block, each with the points where its ends are drawn; none
   * while a block is selected, or for a line not drawn yet.
   */
  protected drawnLines(): DrawnLine[] {
    const scene = this.scene;
    if (scene === null || this.selection.length > 0) return [];
    const chosen = new Set(this.connectorSelection);
    return scene.connectors().flatMap((connector) => {
      const path = chosen.has(connector.id) ? scene.connectorPaths.get(connector.id) : undefined;
      return path === undefined ? [] : [{ connector, from: path.start, to: path.end }];
    });
  }

  /**
   * Runs calls as one change and answers the lines it added once the board draws them, or null
   * when it was refused: a paste of lines alone, whose new ids the board chooses.
   */
  protected async internalRunForLines(
    calls: readonly CommandCall[],
  ): Promise<readonly string[] | null> {
    const before = new Set((this.scene?.connectors() ?? []).map((connector) => connector.id));
    const done = await this.written(calls, null);
    if (done === null) return null;
    await this.changes.whenHeard(done.seq);
    const after = this.scene?.connectors() ?? [];
    return after.flatMap((connector) => before.has(connector.id) ? [] : [connector.id]);
  }

  /**
   * The find bar's matches, steps and camera over this board (#210): the search goes to the core
   * for this board only, and a match is selected through the controller like any selection.
   */
  protected override makeFind(bridge: Bridge, board: string): BoardFind {
    return boardFind({
      search: searchThroughCore(bridge, board),
      scene: () => this.scene,
      insets: this.insets,
      publish: (view) => this.chrome.find?.(view),
      replace: (input) => this.replaceText(input),
      endEdit: () => this.internalEdits.leave("close"),
      select: (blocks, connectors) => {
        this.select(blocks);
        this.selectConnectors(connectors);
      },
      say: (message) => this.chrome.message(message),
    });
  }

  /**
   * What the room, the camera and the floating parts are now, for placing a block with no press
   * point (`clearPlace.ts`): the canvas less the parts along its edges, and the parts that float.
   */
  protected clearView(scene: BoardScene): ClearView {
    const parts = this.insets.list();
    return {
      camera: scene.camera,
      room: safeArea(scene.viewport, parts),
      parts: floatingRects(parts),
    };
  }

  /**
   * The middle of the room the rail, the panels and the floating parts leave, on the board: where
   * a note, a paste, an import or a starting point with no press point is centered, never under
   * the chrome the middle of the whole canvas can be under.
   */
  protected clearMiddle(scene: BoardScene): Point {
    return roomMiddle(this.clearView(scene)) ?? scene.center();
  }

  /**
   * The clipboard over this board: the board as the scene holds it, the pointer and its changes.
   */
  protected override makeClipboard(): BoardClipboard {
    // The board as the page holds it, and how a paste, an offer and an image reach the screen.
    return new BoardClipboard({
      board: this.board,
      selection: () => this.selection,
      blocks: () => this.scene?.blocks() ?? [],
      connectors: () => this.scene?.connectors() ?? [],
      pointer: () => this.pointer,
      center: () => this.scene === null ? { x: 0, y: 0 } : this.clearMiddle(this.scene),
      ready: () => this.internalEdits.phase === "idle" && !this.busy,
      run: (calls) => this.runForCreated(calls),
      // A sticky just placed takes a paste of text as typing does (#3921).
      pasteIntoSelected: (clipboard) => this.pasteIntoSelected(clipboard),
      // Lines selected alone copy, cut and paste as free lines (ADR-0447).
      lines: () => this.drawnLines(),
      runForLines: (calls) => this.internalRunForLines(calls),
      selectLines: (ids) => this.selectConnectors(ids),
      select: (ids) => this.select(ids),
      selectAndShow: (ids) => this.selectAndShow(ids),
      say: (message, action) => this.chrome.message(message, action),
      offer: (message, action) =>
        this.chrome.offer === undefined
          ? this.chrome.message(message, action)
          : this.chrome.offer(message, action),
      // A pasted block link's Go to block runs the command (#225).
      goTo: (board, blocks) => this.chrome.command?.("app.view.go_to", { board, blocks }),
      tool: () => this.tool,
      sticky: () => this.chrome.sticky?.() ?? {},
      embedVideos: () => this.chrome.linkPreviews?.() === true,
      image: (ids) => this.imageSource(ids),
      withPictures: (source) => this.linkPictures.hold(source),
      background: () => this.internalBackground,
      notify: (message) =>
        this.chrome.notice === undefined
          ? this.chrome.message(message)
          : this.chrome.notice(message),
      // A pasted picture goes into the frame under where it lands (#195).
      addPictures: (files, at) =>
        addItems(
          files,
          { at, parent: frameAtIn(sceneLookup(this.scene), at) },
          this.pictureAdding(),
        ),
    });
  }

  /**
   * The theme follows the system, or the one chosen in Settings; the scene redraws in the new
   * colors when either changes, and when a font loads, so text fitted with a fallback's widths is
   * fitted again in the font it is drawn in (#613).
   */
  protected followTheme(scene: BoardScene, read: (token: string) => string): void {
    this.readToken = read;
    const following = followThemeChanges(() => {
      scene.setTheme(this.sceneTheme());
      // The frames' pictures are painted in the theme on screen.
      this.framePictures.stale();
    });
    this.stopTheme = following.stop;
    this.themeWatch = following.watch;
  }

  /**
   * Draws the board in `host` and starts following its changes.
   */
  async open(host: HTMLElement): Promise<void> {
    clearOpenMarks();
    markOpen("begin");
    this.host = host;
    const read = (token: string) =>
      getComputedStyle(document.documentElement).getPropertyValue(token);
    const scene = await this.createScene(
      host,
      this.opening.following({ ...this.sceneEvents(), viewport: () => this.endStrip.resized() }),
      pageSceneTheme(read),
      this.cards,
    );
    // The person may have left while the scene was made: it goes at once, or its context lives on.
    if (this.closed) {
      scene.destroy();
      return;
    }
    this.scene = scene;
    markOpen("scene");
    // The parts may listen to the board, as the presence plugin's follower hears a press (#153).
    eachBoardPart(this.parts, (part) => part.drawn?.(host));
    this.stopDrops = followReactions(
      followPreviewDifference(scene.chat, () => this.board, this.listenToDrops()),
    );
    scene.setReadOnly(this.internalReadOnly !== null);
    scene.setNavigationMode(this.navigation, this.wheel);
    scene.setAlignment(this.alignment);
    scene.setPreciseSelection(this.preciseSelection);
    scene.setPenPressure(this.penPressure);
    scene.setGridStyle(this.gridStyle);
    scene.setPreviewLineStyle(this.connectorPreviewStyle);
    scene.setSelf(this.self());
    // Elements over the canvas that asked before the scene was made hand it their wheel now.
    for (const [element, stop] of this.surfaces) {
      if (stop === null) this.surfaces.set(element, scene.listenToSurface(element));
    }
    this.toolbar.resized();
    if (this.cards !== null) {
      this.cards.onHeight = (id, height, width) => scene.setDrawnSize(id, height, width);
      this.cards.onDrawn = () => scene.redraw();
    }
    this.followTheme(scene, read);
    // The board's topic sends its snapshot first, which loads and fits the scene. The camera
    // this device last showed the board at is read meanwhile.
    const kept = this.keptCamera();
    const cached = this.openPreview.read(screenLook());
    void this.lastStyles.load(this.board);
    // The view is known before the snapshot comes, so the first load can draw what is on screen
    // first (#160).
    this.keptAtOpen = await kept;
    // The picture never holds the open back: if the board is on first, it is not shown.
    void this.showCachedPreview(scene, cached);
    await this.follow(scene);
  }

  /**
   * Shows the board's cached preview picture where the board will open (#160, ADR-0264), until
   * its first blocks are on the canvas. A board with none cached, or whose cached one is damaged,
   * opens as it did before. The picture's change counter tells the keeper whether the board needs
   * a new one once it has loaded.
   */
  protected async showCachedPreview(
    scene: BoardScene,
    cached: ReturnType<OpenPreview["read"]>,
  ): Promise<void> {
    const preview = await cached;
    markOpen("preview.read");
    if (preview === null || this.closed || this.internalLoaded) {
      markOpen(
        "preview.none",
        preview === null ? "none" : this.closed ? "closed" : "loaded first",
      );
      return;
    }
    const arrival = this.arrival;
    const opening = this.openingCamera(scene, arrival, this.keptAtOpen) ??
      fittingCamera(preview.area, scene.viewport);
    if (opening === null) return;
    if (this.openPreview.show(preview, opening)) {
      markOpen("preview.shown");
      this.previewKeeper.keptAt(preview.seq, preview.look);
    }
  }

  /**
   * Subscribes to the board and waits for its first load, then shows it. A subscription that
   * fails says so in the Loading pill, which offers Retry (#160).
   */
  protected async follow(scene: BoardScene): Promise<void> {
    const loaded = new Promise<void>((resolve) => this.firstLoad = resolve);
    // The board is shown as soon as its snapshot is loaded: the snapshot comes on the events
    // loop, often before the subscribe's own reply, which the board does not wait for (#1443).
    const arrived = loaded.then(() => {
      if (!this.closed) this.arrive(scene, this.keptAtOpen);
    });
    let stop: () => void;
    try {
      stop = await this.bridge.subscribe(this.topic, (event) => this.internalFrames.push(event));
    } catch (error) {
      this.failed(error);
      return;
    }
    if (this.closed) {
      stop();
      return;
    }
    this.stopEvents = stop;
    await arrived;
  }

  /**
   * Tries again to open a board whose first load failed: the pill's Retry (#160). Does nothing
   * for a board that is open or closed.
   */
  retryOpen(): void {
    const scene = this.scene;
    if (scene === null || this.closed || this.internalLoaded) return;
    this.stopEvents();
    this.stopEvents = () => {};
    this.loading.finish();
    void this.follow(scene);
  }

  /**
   * The view this device last showed the board at (its center and zoom), or null: none kept,
   * the core out of reach, or what it answers not a camera.
   */
  protected async keptCamera(): Promise<Camera | null> {
    try {
      const answer = await this.bridge.command(
        "app.board.camera.read",
        { board: this.board },
        BOARD_CAMERA_READ,
      );
      return keptCamera(answer.camera);
    } catch (error) {
      // The core out of reach, or a camera it does not keep: the board opens at its fitted view.
      ignoreExpected(error, BridgeError, FormatError);
      return null;
    }
  }
}
