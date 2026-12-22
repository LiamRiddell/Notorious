/**
 * @module
 *
 * The board controller's read-only mode, drops, pictures, selection and rotation.
 */
import { failure } from "../boardMessage.ts";
import {
  boardToScreen,
  type GestureEnd,
  type Point,
  type SceneBlock,
  type SceneEvents,
  screenToBoard,
} from "@notorious/canvas";
import type { PictureRequest } from "../pageCommands/pageCommandTypes.ts";
import { blockDefinition } from "@notorious/model/blocks";
import { changeableSelection, lockedSkipped } from "../lockSelection.ts";
import { currentPlatform } from "../keyboard/keyPress.ts";
import { boardMenu } from "../blocks/boardMenu.ts";
import { viewsInOrder } from "../blocks/registry.ts";
import { type MenuSections } from "../blocks/selectionMenu.ts";
import type { ActionTarget } from "../blocks/shared/contract.ts";
import { runBoardAction } from "../boardActions.ts";
import { linesChosen } from "../lastStyles.ts";
import type { DropperScene } from "../eyedropper.tsx";
import { ConnectorOffers } from "../connectorOffers.ts";
import { type ImageCrop, type Reactor } from "@notorious/protocol";
import { cropEdit } from "../cropGeometry.ts";
import {
  type CommandCall,
  frameAtIn,
  type FramedCalls,
  type FramingOptions,
  newItemId,
  rotateBlocks,
  rotateGroup,
} from "../edits.ts";
import { type FrameCapture, heldOutMessage } from "../frameCapture.ts";
import { type RemovalHost, removeSelection, unwrapSelection } from "../frameRemoval.ts";
import { NO_SCENE, sceneSelectionSource } from "../selectionSource.ts";
import type { SelectionSource } from "@notorious/commands";
import { sceneLookup } from "../blockLookup.ts";
import type { BoardDropTarget } from "../plugins/boardFiles.ts";
import { bytesToBase64Sliced } from "../base64.ts";
import {
  addItems,
  addPictures,
  type PictureAdding,
  type PictureFile,
  type PicturesAdded,
} from "../pictureAdd.ts";
import { listenToDrops } from "../boardDrop.ts";
import { shownLines } from "../plugins/pageComposition.ts";
import type { LineDrop } from "../plugins/linesPart.ts";
import type { MenuEntry } from "../overlays.tsx";
import { pageReadsOnly as readsOnly, readOnlyMenu, type ReadOnlyReason } from "../boardAccess.ts";
import { exportPictureFor, SELECT_TO_EXPORT_IMAGE } from "../pictureName.ts";
import { BoardControllerMenus } from "./boardControllerMenus.ts";

/**
 * The board controller's read-only mode, drops, pictures, selection and rotation.
 */
export abstract class BoardControllerSelection extends BoardControllerMenus {
  /**
   * Takes the board as read-only for `reason`, a refused write saying `refusal`, or as writable
   * again with null (#237). A gesture under way when it turns read-only ends with nothing
   * committed, and the canvas then refuses every gesture that would change the board.
   */
  setReadOnly(reason: ReadOnlyReason | null, refusal = ""): void {
    const now = this.internalReadOnly;
    if (now?.reason === reason && (reason === null || now?.refusal === refusal)) return;
    this.internalReadOnly = reason === null ? null : { reason, refusal };
    this.saidReadOnly = false;
    if (reason !== null) this.scene?.cancelGesture();
    this.scene?.setReadOnly(reason !== null);
  }

  /**
   * Why the board can't be written now, or null when it can.
   */
  get readOnly(): ReadOnlyReason | null {
    return this.internalReadOnly?.reason ?? null;
  }

  /**
   * A write refused because the board is read-only: says why, once in each read-only spell.
   * Always false, the answer of the edit or the key it refused.
   */
  override readOnlyRefused(): false {
    const readOnly = this.internalReadOnly;
    if (readOnly !== null && !this.saidReadOnly) {
      this.saidReadOnly = true;
      this.chrome.message(failure(readOnly.refusal));
    }
    return false;
  }

  /**
   * Whether `calls` are refused before they are sent: the board is read-only and one of them
   * changes it. Anything drawn ahead of them is put back, and the refusal is said once.
   */
  protected override refusesWrite(calls: readonly CommandCall[]): boolean {
    if (this.internalReadOnly === null || calls.every((call) => readsOnly(call.command))) {
      return false;
    }
    this.readOnlyRefused();
    this.scene?.clearPending();
    return true;
  }

  /**
   * A line dropped on the empty board (#118): the picker opens where it was released; with no
   * picker to offer, the line keeps its free end at once.
   */
  protected override dropLine(drop: LineDrop, screen: Point): void {
    if (this.chrome.pickForLine === undefined) void this.drops.keepFree(drop);
    else this.drops.dropped(drop, this.clientPoint(screen));
  }

  /**
   * The picker's rows for a line dropped on the empty board (#118): the kinds it can end on, the
   * start block's first.
   */
  menuForDrop(drop: LineDrop): MenuEntry[] {
    return this.drops.entries(drop);
  }

  /**
   * A dropped line's picker closed: unless a kind was chosen, the line keeps its free end and is
   * selected (ADR-0089).
   */
  closeDrop(drop: LineDrop): void {
    void this.drops.closed(drop);
  }

  /**
   * The board's own menu, opened at `at` on the board.
   */
  menuForBoard(at: Point): MenuSections {
    const menu = boardMenu(viewsInOrder(), {
      at,
      blocks: this.scene?.blocks().length ?? 0,
      locked: this.scene?.lockedCount ?? 0,
      view: this.visibleRect(),
      startView: this.internalStartView !== null,
    });
    return this.internalReadOnly === null ? menu : readOnlyMenu(menu);
  }

  /**
   * Runs what a menu row or toolbar item does: its command, the same command once per input as
   * one change (one undo step), an edit of `block` (the block the menu is for, or the only one
   * selected), or the board menu's view action. A submenu opens in the menu.
   */
  override runAction(target: ActionTarget, block: string | undefined): void {
    runBoardAction(target, block, {
      selection: this.selection,
      run: (calls) => void this.run(calls),
      edit: (id, request) => void this.edit(id, request),
      command: (name, input) => this.chrome.command?.(name, input),
      add: (kind, at) => void this.add(kind, at),
    });
  }

  /**
   * Opens the export dialog, as Ctrl Shift E does; with `picture`, on a PNG of its blocks or of
   * the selection (#236), its file named after the frame when it shows one named frame, or on
   * the format it names. Markdown, CSV and JSON Canvas open on the whole board when nothing is
   * selected (#3855); a picture or a diagram with nothing to show says so and opens nothing.
   */
  exportBoard(picture?: PictureRequest): void {
    if (picture === undefined) return this.chrome.exportBoard?.();
    const opened = exportPictureFor(picture, this.selection, this.scene);
    if (opened === null) return this.chrome.message(failure(SELECT_TO_EXPORT_IMAGE));
    this.chrome.exportBoard?.(opened);
  }

  /**
   * Opens the system's Open dialog for files to import onto the board.
   */
  importFiles(folder?: boolean): void {
    this.chrome.importFiles?.(folder);
  }

  /**
   * Opens the system's Open dialog for pictures to add, centered on `at` or the middle of the view.
   */
  openPictures(at: Point | null): void {
    this.chrome.openPictures?.(at);
  }

  /**
   * Opens the system's Open dialog for the picture that takes `block`'s place (ADR-0124).
   */
  replacePicture(block: string): void {
    this.chrome.openPictures?.(null, block);
  }

  /**
   * Replaces `block`'s picture with `file`'s (ADR-0124); answers whether it was replaced.
   */
  replaceWith(block: string, file: PictureFile): Promise<boolean> {
    return this.pictureActions.replaceWith(block, file);
  }

  /**
   * Opens `block`'s alt text field under the toolbar (ADR-0124); with none, the selected image's.
   */
  openAltText(block: string | undefined): void {
    const image = this.pictureActions.imageToDescribe(block);
    if (image === undefined) return;
    this.labelEdits.leave("switch");
    this.altText.open(image.id);
  }

  /**
   * Enters crop mode on `block` (ADR-0124): the image is let go from the selection while the crop
   * overlay takes its place, or a refusal says why not.
   */
  openCrop(block: string): void {
    const image = this.scene?.block(block);
    if (image?.image === undefined || blockDefinition(image.kind)?.fields.image !== true) {
      this.chrome.message(failure("Select one image to crop"));
      return;
    }
    if (this.internalReadOnly !== null) return void this.readOnlyRefused();
    if (image.locked) return this.chrome.message(failure("Unlock to edit"));
    this.select([]);
    this.chrome.crop?.({ block, asset: image.image.asset });
  }

  /**
   * Ends crop mode on `block`, selecting it again; with `rect`, keeps it as the image's crop in
   * one change, unless it is the crop the image has.
   */
  endCrop(block: string, rect: ImageCrop | null): void {
    this.chrome.crop?.(null);
    const image = this.scene?.block(block);
    if (image === undefined) return;
    this.select([block]);
    const edit = rect === null ? null : cropEdit(block, rect, image.image?.crop);
    if (edit !== null) void this.run([edit]);
  }

  /**
   * Adds the pictures among `files` (ADR-0117): each kept in the vault once by its content, then
   * every image added in one change centered on `at` or the middle of the view, selected, each
   * shown at once from the bytes at hand. A file that is no picture is refused by name.
   */
  async addPictures(files: readonly PictureFile[], at: Point | null): Promise<PicturesAdded> {
    return await addPictures(files, at, this.pictureAdding());
  }

  /**
   * How pictures and notes are added: kept in the vault through the core, run as one change, in
   * the view on screen, selected, refusals in the status line, and each picture shown at once.
   */
  protected override pictureAdding(): PictureAdding {
    return {
      store: async (bytes) =>
        await this.bridge.call("image.store", { data: await bytesToBase64Sliced(bytes) }),
      run: (calls) => this.run(calls),
      view: () => this.visibleRect(),
      newId: () => newItemId("b"),
      select: (ids) => this.select(ids),
      say: (message) => this.chrome.message(message),
      prime: (image, bytes) => this.pictures.prime(image, bytes),
    };
  }

  /**
   * Listens for files, links and text dragged from other apps onto the board (#195) for as long as
   * it is on screen, and stops every other drop in the window; answers how to stop.
   */
  override listenToDrops(): () => void {
    const host = this.host;
    // Drops need a page: a board made without one (a test's stand-in host) takes none.
    if (host === null || typeof document === "undefined" || !("addEventListener" in host)) {
      return () => {};
    }
    return listenToDrops(host, {
      ready: () => this.scene !== null && this.internalReadOnly === null,
      boardPoint: (clientX, clientY) => this.boardPointAt(host, clientX, clientY),
      frameAt: (point) => frameAtIn(sceneLookup(this.scene), point),
      show: (drop) => this.scene?.showFileDrop(drop),
      add: (items, place) => addItems(items, place, this.pictureAdding()),
      pasteTable: (rows, at) => this.clipboard.pasteTable(rows, at),
      pasteContent: (content, at) => this.clipboard.pasteContent(content, at),
      say: (message) => this.chrome.message(message),
      targetAt: (point) => this.dropTargetAt(point),
    });
  }

  /**
   * The place under board point `point` the board's editor takes dropped files on (a table's row,
   * ADR-0400), or null for the board's own drop.
   */
  protected dropTargetAt(point: Point): BoardDropTarget | null {
    const scene = this.scene;
    if (scene === null) return null;
    const id = scene.blockAt(boardToScreen(scene.camera, point));
    return id === undefined ? null : this.boardEditor.dropTarget?.(id, point) ?? null;
  }

  /**
   * The board point under a place in the window, or null when it is not over the board.
   */
  protected boardPointAt(host: HTMLElement, clientX: number, clientY: number): Point | null {
    const scene = this.scene;
    const box = host.getBoundingClientRect();
    const inside = clientX >= box.left && clientX <= box.right && clientY >= box.top &&
      clientY <= box.bottom;
    if (scene === null || !inside) return null;
    return screenToBoard(scene.camera, { x: clientX - box.left, y: clientY - box.top });
  }

  override get selection(): readonly string[] {
    return this.scene?.selection ?? [];
  }

  /**
   * The board point under a page point (#534), or undefined while no scene is drawn.
   */
  override fromScreen(client: Point): Point | undefined {
    return this.scene?.fromScreen(client);
  }

  /**
   * The scene as the eyedropper reads it (#220), or null while none is drawn.
   */
  get dropperScene(): DropperScene | null {
    return this.scene;
  }

  /**
   * The selected connectors (#44).
   */
  override get connectorSelection(): readonly string[] {
    return this.scene?.connectorSelection ?? [];
  }

  /**
   * Selects connectors `ids`, those on the board.
   */
  override selectConnectors(ids: readonly string[]): void {
    this.scene?.setConnectorSelection(ids);
    // One line chosen alone teaches its style to the next line drawn, as the reference whiteboard's
    // does (#200).
    linesChosen(this.lastStyles, ids, this.selection.length, (id) => this.scene?.connector(id));
    this.linesSelected();
  }

  /**
   * Lines chosen on the board: the toolbar hears of them, and so do the others on the board.
   */
  protected override linesChosen(): void {
    linesChosen(
      this.lastStyles,
      this.connectorSelection,
      this.selection.length,
      (id) => this.scene?.connector(id),
    );
    this.linesSelected();
    this.sendPresence();
  }

  /**
   * The connector selection changed: the toolbar offers the new one's sections and closes a
   * popover opened for the last (#62).
   */
  protected linesSelected(): void {
    this.connectorOffers.changed();
    const lines = this.connectorSelection.map((id) => `line ${id}`);
    this.toolbar.selectionChanged([...this.selection, ...lines]);
  }

  /**
   * A patch arrived: the toolbar reads a selected connector it changed again, and a connector
   * selection it emptied (someone removed the lines) again.
   */
  protected override connectorsPatched(
    patch: Parameters<ConnectorOffers["patched"]>[0],
    before: readonly string[],
  ): void {
    if (this.connectorSelection !== before) this.linesSelected();
    else this.connectorOffers.patched(patch);
  }

  /**
   * The name of who else holds a block, or undefined.
   */
  lockedBy(id: string): string | undefined {
    return this.scene?.lockedBy(id);
  }

  /**
   * Who the person is on this board, as the server names them on a reaction (#232, ADR-0184), or
   * null before presence has said.
   */
  override self(): Reactor | null {
    const own = this.ownShown;
    return own === null ? null : { kind: own.kind, name: own.name };
  }

  /**
   * Lets the wheel and a middle drag over `element` (the context toolbar) move the board as over
   * the canvas, from as soon as the scene is made; answers the function that stops it.
   */
  override listenToSurface(element: HTMLElement): () => void {
    const stop = this.scene?.listenToSurface(element) ?? null;
    this.surfaces.set(element, stop);
    return () => {
      this.surfaces.get(element)?.();
      this.surfaces.delete(element);
    };
  }

  /**
   * Every block on the board, as the scene has it.
   */
  blocks(): SceneBlock[] {
    return this.scene?.blocks() ?? [];
  }

  /**
   * Every block at the size the board draws it, for the minimap.
   */
  drawnBlocks(): SceneBlock[] {
    return this.scene?.drawnBlocks() ?? [];
  }

  /**
   * The board on screen as the selection commands read it (ADR-0101): Select all, Escape and the
   * menus select through `board.selection.*`, as an agent does.
   */
  selectionSource(): SelectionSource {
    return sceneSelectionSource(this.scene ?? NO_SCENE);
  }

  /**
   * The selected blocks an action may change: the unlocked ones, saying so when it leaves some
   * out, or the hint when every one is locked (#136).
   */
  protected override changeable(): readonly string[] {
    return changeableSelection(
      this.selection,
      (id) => this.scene?.block(id),
      (message) => this.chrome.message(message),
      currentPlatform(),
    );
  }

  /**
   * What the rotate handles ask for (#97, #103): a block turned alone, or several turned together
   * as one change.
   */
  protected override rotateEvents(): Pick<SceneEvents, "rotate" | "rotateGroup"> {
    return {
      rotate: (id, degrees) => void this.run(rotateBlocks([id], degrees)),
      // A selection turned together is one change: its moves and its turns (#103).
      rotateGroup: (turn, end) => {
        const blocks = this.scene?.blocks() ?? [];
        void this.runFramed(rotateGroup(turn, blocks, this.framing(end)));
      },
    };
  }

  /**
   * How a gesture's edits treat frames (#110): with Ctrl or Cmd held at its end, every block
   * stays in its frame; otherwise frames take in and let go of cards, leaving out the held ones.
   */
  protected override framing(end: GestureEnd | undefined): FramingOptions {
    if (end?.keepParents === true) return { keepParents: true };
    return { capture: { heldBy: (id) => this.scene?.lockedBy(id) } };
  }

  /**
   * Runs a drag's move as one change, the connectors that join the moved blocks to the ones near
   * them in the same change when Connect blocks brought close is on (#508, #1738): one gesture is
   * one undo step (design specification 4.11.1), so one undo takes the connectors and the move
   * back together, and no undo can land between them (#1326). The join is planned after the
   * move inside the change, so it reads the blocks where they were dropped.
   */
  protected override async moved(
    framed: FramedCalls,
    moves: readonly { readonly id: string }[],
  ): Promise<void> {
    // Joining blocks brought close is the connectors plugin's, and does nothing while it is off.
    const lines = this.proximity ? shownLines() : undefined;
    const near = lines?.nearCalls(moves, this.scene?.blocks() ?? []) ?? [];
    this.sayLeftOut(framed);
    await this.run([...framed.calls, ...near]);
  }

  /**
   * Runs a gesture's edits as one change, first saying which cards stayed out of a frame.
   */
  protected override runFramed(framed: FramedCalls): Promise<boolean> {
    this.sayLeftOut(framed);
    return this.run(framed.calls);
  }

  /**
   * Says why cards stayed out of a frame they would have joined or left: someone holds them, or
   * they are locked in place.
   */
  protected override sayLeftOut(capture: FrameCapture): void {
    if (capture.heldBy !== null) this.chrome.message(failure(heldOutMessage(capture.heldBy)));
    else if (capture.lockedStayed) this.chrome.message(failure(lockedSkipped()));
  }

  protected override sayWhenLockedStayed(changed: readonly { readonly id: string }[]): void {
    const scene = this.scene;
    if (scene === null) return;
    const moved = new Set(changed.map((change) => change.id));
    const stayed = this.selection.some((id) => scene.locked(id) && !moved.has(id));
    if (stayed) this.chrome.message(failure(lockedSkipped()));
  }

  /**
   * Removes the selected blocks, as one change: the unlocked ones, a frame with what it holds,
   * the locked ones staying selected (#136, #142).
   */
  async removeSelection(): Promise<void> {
    await removeSelection(this.removalHost(), currentPlatform());
  }

  /**
   * Removes the selected frames and keeps what they hold where it is, selected, as Ctrl+Backspace
   * and the frame's Remove frame, keep contents do (#142).
   */
  async unwrapSelection(): Promise<void> {
    await unwrapSelection(this.removalHost(), currentPlatform());
  }

  /**
   * What a delete or an unwrap of the selection reads and does.
   */
  protected removalHost(): RemovalHost {
    return {
      selection: () => this.selection,
      connectorSelection: () => this.connectorSelection,
      blocks: () => this.scene?.blocks() ?? [],
      connectors: () => this.scene?.connectors() ?? [],
      changeable: () => this.changeable(),
      select: (ids) => this.select(ids),
      selectConnectors: (ids) => this.selectConnectors(ids),
      run: (calls) => this.run(calls),
      say: (message, action) => this.chrome.message(message, action),
      undo: () => void this.history("undo"),
    };
  }
}
