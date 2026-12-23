/**
 * @module
 *
 * The board controller's menus, adding, importing, editing and typing.
 */
import { failure } from "../boardMessage.ts";
import {
  type BoardScene,
  type Camera,
  ERASE_TOOL,
  type Point,
  type SceneConnector,
  screenToBoard,
} from "@notorious/canvas";
import {
  type BlockKind,
  FlowGraph,
  isBlockKind,
  labelsOf,
  type StrokePoint,
} from "@notorious/model/blocks";
import { drawInk, inkDrawing } from "../inkDrawing.ts";
import { penReadsStrokes, smartInk } from "../smartDrawing.ts";
import { eraseDrawings, heldDrawingMessage } from "../eraseDrawings.ts";
import { erasesPrecisely } from "../eraserChoices.ts";
import { lockedRefusalText, lockedSkipped } from "../lockSelection.ts";
import { currentPlatform } from "../keyboard/keyPress.ts";
import { KindInstances } from "../blocks/kindInstances.ts";
import { type SelectionMenu, selectionMenu } from "../blocks/selectionMenu.ts";
import { linesMenu } from "../styleClipboard.ts";
import type { EditRequest } from "../blocks/shared/contract.ts";
import { useBoardStore } from "../store/boardStore.ts";
import { erasedInPart } from "../refusalMessages.ts";
import { keyboardMenuPoint } from "../toolbarWiring.ts";
import { type HeaderKeys, headerKeys, moreAnchor } from "../headerKeys.ts";
import { unlessCoreFailed } from "../bridge.ts";
import { lockedMessage } from "@notorious/protocol";
import { isBlankText } from "@notorious/commands";
import { addBlock, type AddPlacement, type CommandCall, newItemId } from "../edits.ts";
import { besideBox, cameraShowing, placeWithoutPoint } from "../clearPlace.ts";
import { type FrameCapture } from "../frameCapture.ts";
import { startingCalls, type StartingPoint } from "../startingPoints.ts";
import type { BoardImport } from "@notorious/model/import";
import { importCalls } from "../importBoard.ts";
import type { EditController } from "../editing/editController/editController.ts";
import { holdCreationKeys } from "../editing/creationKeys.ts";
import { type PastedClipboard, PendingKeys } from "../editing/pendingKeys.ts";
import {
  activationAt,
  addPlacement,
  createdRequest,
  enterRequest,
  keepsKeysOnCreate,
  pointerRequest,
  renameRefused,
  renameRequest,
  sizedToZoom,
  typedRequest,
} from "../editing/entryRequests.ts";
import { sharedLayer } from "../boardLayers.ts";
import { boardPartsPresence } from "../plugins/pageComposition.ts";
import { presenceView, viewMoved } from "../presenceView.ts";
import { readOnlyMenu } from "../boardAccess.ts";
import { labelMoveCall, lineLabelTarget } from "../editing/lineLabels.ts";
import { PRESENCE_MS } from "../boardControllerConstants.ts";
import { BoardControllerEditing } from "./boardControllerEditing.ts";

/**
 * The board controller's menus, adding, importing, editing and typing.
 */
export abstract class BoardControllerMenus extends BoardControllerEditing {
  /**
   * The block placed last with no press point (a key, the add menu, the rail's Enter), which the
   * next one goes right of when nothing is selected (#4086).
   */
  protected lastPlacedId: string | null = null;

  protected abstract sayLeftOut(capture: FrameCapture): void;

  /**
   * A right click on a connector (#44): selects it alone, unless it is selected already, and
   * opens the menu of the connectors selected.
   */
  protected override connectorMenu(screen: Point, connector: string): void {
    const scene = this.scene;
    if (scene === null) return;
    if (!scene.connectorSelection.includes(connector)) {
      if (scene.selection.length > 0) this.select([]);
      scene.setConnectorSelection([connector]);
    }
    this.chrome.menu(this.clientPoint(screen), connector, screenToBoard(scene.camera, screen));
  }

  /**
   * A point on the canvas in the window's pixels, where a menu opens.
   */
  protected override clientPoint(point: Point): Point {
    const box = this.host?.getBoundingClientRect();
    return { x: (box?.left ?? 0) + point.x, y: (box?.top ?? 0) + point.y };
  }

  /**
   * Opens the right-click menu from the keyboard (Shift F10 or the menu key): for the selection,
   * at the middle of the part of it on screen; with nothing selected, or none of it on screen,
   * the board's menu at the middle of the safe area.
   */
  openMenu(): void {
    const scene = this.scene;
    if (scene === null) return;
    // Below the header's More when the one selected block shows it (§3.4).
    const { at, block } = moreAnchor(scene) ?? keyboardMenuPoint(scene, this.insets);
    this.chrome.menu(this.clientPoint(at), block, screenToBoard(scene.camera, at));
  }

  /**
   * Sends where the person points, what they have selected, the part of the board on their screen
   * (#152) and how many times they have brought everyone to it (#151), at most every PRESENCE_MS.
   */
  protected override sendPresence(): void {
    if (this.pointerTimer !== null) return;
    this.pointerTimer = setTimeout(() => {
      this.pointerTimer = null;
      const cursor = this.pointer === null
        ? null
        : { x: Math.round(this.pointer.x), y: Math.round(this.pointer.y) };
      const scene = this.scene;
      const view = scene === null ? null : presenceView(scene.camera, scene.viewport);
      this.sentView = view;
      void this.bridge.call("board.presence", {
        board: this.board,
        cursor,
        selection: [...(scene?.selection ?? [])],
        ...(view === null ? {} : { view }),
        ...boardPartsPresence(this.parts),
      })
        .catch((error) => unlessCoreFailed(error, undefined));
    }, PRESENCE_MS);
  }

  /**
   * Sends presence when the view moved by more than a pixel since it was last sent (#152).
   */
  protected override viewChanged(camera: Camera): void {
    const scene = this.scene;
    if (scene === null) return;
    if (viewMoved(this.sentView, presenceView(camera, scene.viewport), camera.zoom)) {
      this.sendPresence();
    }
  }

  /**
   * Adds a block where asked, or in the middle of the screen, linking to `target` for a kind
   * that links to a board, at the width or the box an add tool drew (#171, #58), and opens what
   * its kind opens after adding: a note's, a sticky's or a shape's text, a frame's name. Answers
   * the block's id, or null when it was refused (and said).
   */
  override async add(
    kind: BlockKind,
    at?: Point,
    target?: string,
    width?: number,
    height?: number,
    keepParents = false,
  ): Promise<string | null> {
    const scene = this.scene;
    if (scene === null) return null;
    const placed = addPlacement(kind, at !== undefined, width, height, this.toolChoices.get(kind));
    // With no press point the block goes to a free place wholly in view, clear of the rail and every
    // floating part, right of the last one first (#3979, #4086).
    const spot = at === undefined ? this.placedWithoutPoint(scene, kind, placed) : null;
    const place = at ?? spot?.point ?? this.clearMiddle(scene);
    // A click makes a block at the size it shows at 100%, whatever the zoom (ADR-0417 P1).
    const placement = at === undefined || width !== undefined
      ? placed
      : sizedToZoom(kind, placed, scene.camera.zoom);
    // The person's last style for the kind goes under the tool's own choice (#200).
    const remembered = this.lastStyles.blockStyle(kind);
    const style = { ...remembered, ...placement.style };
    // A frame added over cards takes them in, unless Ctrl or Cmd was held (#110).
    const capture = keepParents
      ? {}
      : { capture: { heldBy: (block: string) => scene.lockedBy(block) } };
    const { id, calls, capture: left } = addBlock(
      kind,
      place,
      scene.blocks(),
      newItemId("b"),
      "",
      target,
      { ...placement, ...(Object.keys(style).length === 0 ? {} : { style }), ...capture },
    );
    if (left !== undefined) this.sayLeftOut(left);
    if (calls.length === 0) return null;
    // Keys typed before the board answers wait for the new block (pass 10).
    const held = holdCreationKeys(keepsKeysOnCreate(kind));
    const done = await this.run(calls).finally(() => held.stop());
    if (!done) return null;
    this.select([id]);
    if (spot !== null) this.followPlaced(scene, id, spot.follow);
    // The block arrives with its patch; the edit opens in the same turn.
    this.openAdded(id, kind, held.keys);
    return id;
  }

  /**
   * Where a block with no press point goes (`placeWithoutPoint`): beside what is selected, else
   * beside the last block placed this way, in the room the rail, the panels and the floating parts
   * leave. The view follows it, at once, when it had to go out of view.
   */
  protected placedWithoutPoint(
    scene: BoardScene,
    kind: BlockKind,
    placement: AddPlacement,
  ): { readonly point: Point; readonly follow: boolean } {
    const blocks = scene.blocks();
    const beside = besideBox(blocks, scene.selection) ??
      besideBox(blocks, this.lastPlacedId === null ? [] : [this.lastPlacedId]);
    const view = this.clearView(scene);
    return placeWithoutPoint(kind, blocks, placement, view, beside, this.clearMiddle(scene));
  }

  /**
   * Remembers `id` as the block placed last with no press point, and glides the view to show it
   * when it was placed out of view.
   */
  protected followPlaced(
    scene: BoardScene,
    id: string,
    follow: boolean,
  ): void {
    this.lastPlacedId = id;
    const box = follow ? scene.block(id) : undefined;
    const camera = box === undefined ? null : cameraShowing(box, this.clearView(scene));
    if (camera !== null) scene.glideTo(camera);
  }

  /**
   * Makes a drawing of the line the pen drew (#167, ADR-0106): its samples simplified to half a
   * screen pixel at the zoom drawn, kept to 10,000 points (and said so when they had to be cut
   * further), placed in a box around the line, in the style of the pen's choice. It joins the frame
   * under its middle, as a card does, and is not selected: the pen stays to draw the next line.
   * With smart drawing on, the drawing is sent only once the board would not read the line, so an
   * undo asked for meanwhile waits for it (#1326). The pen's line stays on the board until then, and
   * fades into the shape when the board made one (#1827).
   */
  protected override async addInk(samples: readonly StrokePoint[], zoom: number): Promise<void> {
    const scene = this.scene;
    const kind = scene?.tool;
    if (scene === null || kind === undefined || !isBlockKind(kind)) return;
    const variant = this.toolChoices.get(kind);
    const drawing = inkDrawing(kind, samples, zoom, scene.blocks(), variant);
    const drawn = drawing.calls.length > 0;
    const made = drawn && this.smartDrawing && penReadsStrokes(kind, variant) &&
      await this.smartInk(samples, zoom, drawing.calls);
    if (drawn && !made) await drawInk(this, drawing);
    scene.settleInk(made);
  }

  /**
   * Smart drawing (#168, ADR-0255): the pen's line as a shape, a line between blocks or an erasing
   * scribble when it clearly is one, with the offer to keep it as drawn. Answers false, drawing
   * nothing, when it is not, so the pen keeps it as a drawing.
   */
  protected smartInk(
    samples: readonly StrokePoint[],
    zoom: number,
    drawn: readonly CommandCall[],
  ): Promise<boolean> {
    const scene = this.scene;
    if (scene === null) return Promise.resolve(false);
    return smartInk(
      {
        blocks: () => scene.blocks(),
        styles: () => ({
          shape: this.lastStyles.blockStyle("shape"),
          line: this.lastStyles.lineStyle(),
        }),
        run: (calls) => this.run([...calls]),
        undoDepth: () => this.undoDepth,
        undo: () => this.history("undo"),
        say: (message) => this.say(message),
        offer: (text, action, seconds) =>
          this.chrome.offer === undefined
            ? this.chrome.message(text, action)
            : this.chrome.offer(text, action, seconds),
      },
      samples,
      zoom,
      drawn,
    );
  }

  /**
   * Erases the drawings the eraser was let go over (#201, ADR-0107): whole, or with precision only
   * the parts it passed over, as one change and one undo step. Drawings locked in place or held by
   * someone else stay, and so do those past what one change holds (#1324), and the board says so.
   */
  protected override async erase(
    ids: readonly string[],
    path: readonly Point[],
    reach: number,
  ): Promise<void> {
    const scene = this.scene;
    if (scene === null) return;
    const erasure = eraseDrawings(ids, scene.blocks(), (id) => scene.lockedBy(id), {
      precise: erasesPrecisely(this.toolChoices.get(ERASE_TOOL)),
      path,
      reach,
    });
    const holder = erasure.heldBy[0];
    if (erasure.left > 0) this.chrome.message(failure(erasedInPart(erasure.left)));
    else if (holder !== undefined) this.say(failure(heldDrawingMessage(holder)));
    else if (erasure.locked > 0) this.chrome.message(failure(lockedSkipped()));
    if (erasure.calls.length > 0) await this.run([...erasure.calls]);
  }

  /**
   * Adds a note holding `text` in the middle of the screen and selects it: the empty board's
   * prompt box, whose first line calculates at once.
   */
  async addNote(text: string): Promise<void> {
    const scene = this.scene;
    if (scene === null || text.trim() === "") return;
    const style = this.lastStyles.blockStyle("note");
    const { id, calls } = addBlock(
      "note",
      this.clearMiddle(scene),
      scene.blocks(),
      newItemId("b"),
      text,
      undefined,
      Object.keys(style).length === 0 ? {} : { style },
    );
    if (await this.run(calls)) this.select([id]);
  }

  /**
   * Adds an import's blocks and connectors around the middle of the screen, in runs that each
   * fit one change, and selects the blocks. Answers how many changes it made, or 0 when one
   * was refused. An undo asked for meanwhile waits for the last run (#1326).
   */
  importBlocks(result: BoardImport & { ok: true }): Promise<number> {
    return this.chains.track(this.importRuns(result));
  }

  /**
   * Sends an import's runs one after another, each once the one before it was answered.
   */
  protected async importRuns(result: BoardImport & { ok: true }): Promise<number> {
    const scene = this.scene;
    if (scene === null) return 0;
    const { runs: inOrder, ids } = importCalls(
      result,
      this.clearMiddle(scene),
      () => newItemId("b"),
      () => newItemId("c"),
      this.self(),
    );
    // Each run fits one change; a group is made once its members are on the board (ADR-0126).
    let runs = 0;
    for (const calls of inOrder) {
      // An import keeps the blocks of a plugin that is off, drawn as placeholders (ADR-0362).
      if ((await this.written(calls, null, { import: true })) === null) return 0;
      runs++;
    }
    this.select(ids);
    return runs;
  }

  /**
   * Adds a starting point's blocks around the middle of the screen, as one change.
   */
  async addStart(point: StartingPoint): Promise<void> {
    const scene = this.scene;
    if (scene === null) return;
    await this.run(
      startingCalls(point, () => newItemId("b"), () => newItemId("c"), this.clearMiddle(scene)),
    );
  }

  /**
   * True once the board's blocks have arrived from the core.
   */
  get loaded(): boolean {
    return this.internalLoaded;
  }

  /**
   * Opens connector `connector`'s label `label` for typing where it sits, or a new label at
   * `position` along the line when it is null (#67), the caret nearest board point `at`. Refused
   * on a board open only to read.
   */
  override editLabel(
    connector: string,
    label: string | null,
    position: number,
    at: Point | null = null,
  ): boolean {
    if (this.internalReadOnly !== null) return this.readOnlyRefused();
    // A label of a line locked in place is not edited (#1099).
    if (this.scene?.connectorLocked(connector) === true) {
      this.chrome.message(
        failure(lockedRefusalText(
          lockedMessage(this.scene.connectorLockedBy(connector) ?? null),
          currentPlatform(),
        )),
      );
      return false;
    }
    return this.labelEdits.enter(connector, label, position, at);
  }

  /**
   * Sets a connector label's place along its line where a drag let it go (#108), as one change;
   * refused, the label is drawn again where the board holds it.
   */
  override async moveLabel(connector: string, label: string, position: number): Promise<boolean> {
    const call = labelMoveCall(connector, label, position);
    const done = call !== null && this.internalReadOnly === null && await this.run([call]);
    if (!done) this.scene?.endLabelMove();
    return done;
  }

  /**
   * Opens the first label of the one selected line for typing, or a new one at the next free
   * place along it (Enter on a selected line, Add text in its toolbar, #67); false with no line
   * selected alone.
   */
  editLineLabel(add = false): boolean {
    const scene = this.scene;
    const target = lineLabelTarget(scene?.connectorSelection ?? [], (id) => {
      const line = scene?.connector(id);
      return line === undefined ? undefined : labelsOf(line);
    }, add);
    return target !== null && this.editLabel(target.connector, target.label, target.position);
  }

  /**
   * Opens an edit of a block where it sits: `request`, or what Enter opens for its kind.
   * False, with a message where it helps, when it is refused. A title request renames, never opens.
   */
  override edit(id: string, request?: EditRequest, typed?: PendingKeys): boolean {
    if (request?.field !== "title" && this.activate(id)) return true;
    this.labelEdits.leave("switch");
    this.boardEditor.release();
    if (this.internalReadOnly !== null) return this.readOnlyRefused();
    const chosen = request ?? enterRequest(this.scene?.block(id));
    return this.internalEdits.enter({ item: "block", id }, chosen, typed);
  }

  /**
   * Opens what a block of `kind` just added opens (rule T7), with the keys typed as it was made
   * (pass 10): its edit on create, or for a kind that waits selected, the edit typing opens, with
   * the text typed in place of its own. A kind that takes no typing drops the keys.
   */
  protected override openAdded(id: string, kind: string, typed?: PendingKeys): void {
    const request = createdRequest(kind, this.scene?.block(id), typed);
    if (request !== null) this.edit(id, request, typed);
  }

  /**
   * Runs the calls that make blocks and answers the top-level blocks made, keeping every key
   * typed meanwhile for the new block's edit (pass 10).
   */
  protected override async createKeepingKeys(
    calls: readonly CommandCall[],
  ): Promise<{ readonly created: readonly string[]; readonly typed: PendingKeys }> {
    const held = holdCreationKeys();
    try {
      return { created: await this.runForCreated(calls) ?? [], typed: held.keys };
    } finally {
      held.stop();
    }
  }

  /**
   * Renames a block where it sits, as F2 does (§3.5): a header kind's title with its name selected
   * whole; a kind that opens something (a board link) or has no title to edit (a picture) does
   * nothing; any other kind opens what Enter opens. False when it is refused.
   */
  rename(id: string): boolean {
    const block = this.scene?.block(id);
    return !renameRefused(block) && this.edit(id, renameRequest(block) ?? undefined);
  }

  /**
   * The block header's buttons from the keyboard and the board's mirror (§3.4), made once.
   */
  get header(): HeaderKeys {
    this.internalHeader ??= headerKeys(() => this.scene, {
      command: (name, input) => this.chrome.command?.(name, input),
      menu: () => this.openMenu(),
    });
    return this.internalHeader;
  }

  /**
   * Runs what a double click or Enter does on a block whose kind has no text to edit (a board
   * link opens its board); false for every other kind, which opens an edit instead.
   */
  protected activate(id: string, at?: Point): boolean {
    const call = activationAt(this.scene?.block(id), at);
    if (call === null) return false;
    this.chrome.command?.(call.command, call.input);
    return true;
  }

  /**
   * Opens an edit of a block at a board point: a double click, or a click on the block selected
   * alone. The caret goes where it was clicked, or a name is selected whole.
   */
  override editAt(id: string, at: Point): boolean {
    if (this.activate(id, at)) return true;
    // A press on a table's cell selects it, or opens the cell already selected (#1409).
    if (this.boardEditor.pointer(id, at)) return true;
    this.boardEditor.release();
    if (this.internalReadOnly !== null) return this.readOnlyRefused();
    return this.internalEdits.enter(
      { item: "block", id },
      pointerRequest(this.scene?.block(id), at),
    );
  }

  /**
   * Whether a printable key typed now opens an edit: one block selected, whose kind replaces
   * its text with what is typed (a sticky, as in the reference whiteboard).
   */
  canTypeInto(): boolean {
    const [only, second] = this.selection;
    if (only === undefined || second !== undefined || this.internalEdits.phase !== "idle") {
      return false;
    }
    return typedRequest(this.scene?.block(only), "") !== null;
  }

  /**
   * Opens an edit of the one selected block with its text replaced by `key`.
   */
  typeInto(key: string): boolean {
    if (this.internalReadOnly !== null) return this.readOnlyRefused();
    const [only] = this.selection;
    const request = typedRequest(this.scene?.block(only ?? ""), key);
    if (only === undefined || request === null) return false;
    this.boardEditor.release();
    return this.internalEdits.enter({ item: "block", id: only }, request);
  }

  /**
   * Opens an edit of the one selected block with a paste of text kept for it (#3921), as typing on
   * it opens one: for a block that is empty, takes typed text and is neither locked nor held by
   * someone else (a sticky just placed). False, changing nothing, for any other selection, which
   * leaves the paste to make a note.
   */
  protected override pasteIntoSelected(clipboard: PastedClipboard): boolean {
    const [only, second] = this.selection;
    const block = only === undefined || second !== undefined ? undefined : this.scene?.block(only);
    const free = this.internalReadOnly === null && this.internalEdits.phase === "idle";
    if (block === undefined || !free || block.locked || !isBlankText(block.text)) return false;
    if (this.scene?.lockedBy(block.id) !== undefined) return false;
    const request = typedRequest(block, "");
    const typed = new PendingKeys();
    if (request === null || !typed.addPaste(clipboard)) return false;
    this.boardEditor.release();
    return this.internalEdits.enter({ item: "block", id: block.id }, request, typed);
  }

  /**
   * The board's editing lifecycle, for the card layer and the keyboard.
   */
  get edits(): EditController {
    return this.internalEdits;
  }

  override select(ids: readonly string[]): void {
    this.boardEditor.selectionChanged(ids);
    this.scene?.setSelection(ids);
    this.chrome.selection(ids);
    this.internalInstances.selectionChanged();
    this.toolbar.selectionChanged(ids);
  }

  /**
   * The kind instances of the selection, for the menu and, later, the context toolbar.
   */
  get instances(): KindInstances {
    return this.internalInstances;
  }

  /**
   * The selected connectors as the scene holds them, in the selection's order.
   */
  protected selectedConnectors(): SceneConnector[] {
    const byId = new Map((this.scene?.connectors() ?? []).map((line) => [line.id, line]));
    return this.connectorSelection.flatMap((id) => byId.get(id) ?? []);
  }

  /**
   * The right-click menu for the selection, in the reference whiteboard's order: the rows its kinds
   * offer and the shared ones, and a line naming who holds part of it.
   */
  menuForSelection(): SelectionMenu {
    this.internalInstances.flush();
    const blocks = this.selection.flatMap((id) => this.scene?.block(id) ?? []);
    const menu = blocks.length === 0 && this.connectorSelection.length > 0
      ? linesMenu(this.selectedConnectors())
      : selectionMenu(this.internalInstances.menuRows(), blocks, {
        lockedBy: (id) => this.scene?.lockedBy(id),
        covers: this.internalInstances.covers(),
        arrangeMoves: (to) => this.scene?.arrangeMoves(this.selection, to) ?? false,
        connectors: this.connectorSelection.length,
        layers: this.internalLayers,
        selectionLayer: sharedLayer(this.selection, (id) => this.scene?.layerOf(id) ?? ""),
        flowsThrough: (id) => new FlowGraph(this.scene?.connectors() ?? []).flowsThrough(id),
        leadsOn: (id) =>
          new FlowGraph(this.scene?.connectors() ?? []).outgoers(id).some((to) => to !== id),
        self: this.self(),
        styleCopied: useBoardStore.getState().styleClipboard !== null,
        presets: this.presets.presets(),
      });
    // A read-only board keeps the rows that only read the selection (#237).
    return this.internalReadOnly === null
      ? menu
      : { ...menu, sections: readOnlyMenu(menu.sections) };
  }
}
