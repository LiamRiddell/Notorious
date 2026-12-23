/**
 * @module
 *
 * The board controller: one board's page side, its locks, text, frames, tools, camera and zoom.
 */
import { type BoardMessage, failure } from "./boardMessage.ts";
import { stepSelectionFontSize } from "./blocks/shared/fontSizes.ts";
import {
  colorInEdit,
  colorSelection,
  formatInEdit,
  formatSelection,
  listInEdit,
} from "./textFormat.ts";
import {
  boardToScreen,
  type Camera,
  centeredCamera,
  type GridStyle,
  type Point,
  type Tool,
} from "@notorious/canvas";
import { linkedBlockAt } from "./linkedAt.ts";
import { returnPlan } from "./wayBack.ts";
import { zoomSceneAround } from "./minimapGestures.ts";
import type { HeldKey, ZoomAnchor } from "./pageCommands/pageCommandTypes.ts";
import {
  type BlockKind,
  FRAME,
  type InlineMark,
  isBlockKind,
  type ListStyle,
} from "@notorious/model/blocks";
import { inkStyle } from "./inkDrawing.ts";
import {
  type CollapseHost,
  collapseInFrame,
  type CollapseMode,
  collapseSelection,
} from "./collapseSelection.ts";
import { selectContents } from "./frameContents.ts";
import { frameSelection } from "./frameSelection.ts";
import type { DrawnBlocks } from "./plugins/drawnBlocks.ts";
import { toggleSelectionLock } from "./lockSelection.ts";
import { type KeyPress } from "./keyboard/keyPress.ts";
import { CLIPBOARD_REFUSED } from "./boardClipboard.ts";
import { PLAIN_PASTE_COMMAND, readClipboardText } from "./editing/pasteEditing.ts";
import { fitRooms } from "./canvasInsets.ts";
import { linePresetStyle, lineSnapStep } from "./linePresets.ts";
import { addBlock, moveBlocks, newItemId } from "./edits.ts";
import type { MarkdownFormat } from "@notorious/commands";
import { addedRequest } from "./editing/entryRequests.ts";
import { type FrameRow, frameRows, steppedFrame } from "./framesList.ts";
import type { PluginId } from "@notorious/plugins";
import type { BoardPart } from "./plugins/pagePlugin.ts";
import { partsFollow, partsScreenKey } from "./plugins/boardPartScreen.ts";
import { closeBoardParts, dismissBoardParts, eachBoardPart } from "./plugins/pageComposition.ts";
import { FRAME_AFTER_GAP } from "./boardController/boardControllerTypes.ts";
import { BoardControllerSelection } from "./boardController/boardControllerSelection.ts";

/**
 * One open board.
 */
export class BoardController extends BoardControllerSelection {
  /**
   * Locks the selection in place, or unlocks it when every block of it is locked, as
   * Ctrl+Shift+L, the toolbar's Lock and the menu's Lock and Unlock do (#136).
   */
  async toggleLock(): Promise<void> {
    await toggleSelectionLock({
      selection: () => this.selection,
      block: (id) => this.scene?.block(id),
      connectorSelection: () => this.connectorSelection,
      connector: (id) => this.scene?.connector(id),
      run: (calls) => this.run(calls),
    });
  }

  /**
   * Sets the selection's type size one size up or down, as Ctrl+Shift+. and Ctrl+Shift+, do (#217).
   */
  async stepFontSize(step: "up" | "down"): Promise<void> {
    await stepSelectionFontSize({
      selection: () => this.selection,
      block: (id) => this.scene?.block(id),
      run: (calls) => this.run(calls),
    }, step);
  }

  /**
   * Makes the lines of the text block being edited list items, or plain lines again (Ctrl+Shift+8,
   * Ctrl+Shift+7, #170); nothing without an edit, or in a field that takes no lists.
   */
  listText(list: ListStyle): boolean {
    return listInEdit(this.internalEdits, list);
  }

  /**
   * Writes Markdown into the text of the note being edited (#203): a pair of delimiters around
   * the selection, a link, or the lines' heading or list markers; nothing without an edit, or in
   * a field whose text is not Markdown.
   */
  markdownText(format: MarkdownFormat): boolean {
    return this.internalEdits.markdown(format);
  }

  /**
   * Opens the link field in the text being edited (Ctrl+K, #170), or writes `[text](url)` into a
   * note's (#203); nothing without an edit, or in a field that takes no links.
   */
  editTextLink(): boolean {
    // A note's text takes no link mark: its link is Markdown written into it (#203).
    return this.internalEdits.links.open() || this.internalEdits.markdown("link");
  }

  /**
   * Hears a clipboard key the dispatcher left to the browser, before its event: Ctrl+Shift+V
   * pastes in place on the board, and while editing makes the next paste plain text (#204).
   */
  clipboardKey(command: string): void {
    this.clipboard.keyPressed(command);
    if (command === PLAIN_PASTE_COMMAND) this.internalEdits.armPlainPaste();
  }

  /**
   * Pastes the clipboard's plain text into the field being edited, as Paste as plain text run
   * from the palette does (#204); says so when the browser will not read the clipboard.
   */
  async pastePlainText(): Promise<void> {
    if (this.internalEdits.phase !== "editing") return;
    const text = await readClipboardText();
    if (text === null) this.chrome.message(failure(CLIPBOARD_REFUSED));
    else this.internalEdits.pastePlain(text);
  }

  /**
   * Turns a mark on or off, as Ctrl+B, Ctrl+I, Ctrl+U and Ctrl+Shift+X do (#170): in the field
   * being edited, over its selection or for the text typed next; with no edit open, over the
   * whole text of every selected block that takes it.
   */
  async formatText(mark: InlineMark): Promise<void> {
    if (formatInEdit(this.internalEdits, mark)) return;
    await formatSelection({
      selection: () => this.selection,
      block: (id) => this.scene?.block(id),
      run: (calls) => this.run(calls),
    }, mark);
  }

  /**
   * Sets the text's color or highlight to `value`, or takes it away with null (#211): in the
   * field being edited, over its selection or for the text typed next; with no edit open, over
   * the whole text of every selected block that takes the mark.
   */
  async colorText(mark: InlineMark, value: string | null): Promise<void> {
    if (colorInEdit(this.internalEdits, mark, value)) return;
    await colorSelection(
      {
        selection: () => this.selection,
        block: (id) => this.scene?.block(id),
        run: (calls) => this.run(calls),
      },
      mark,
      value,
    );
  }

  /**
   * Frames the selection in a new frame, selected with its name open, as F with a selection and
   * Create frame do (#74).
   */
  async frameSelection(): Promise<void> {
    await frameSelection({
      selection: () => this.selection,
      block: (id) => this.scene?.block(id),
      run: (calls) => this.run(calls),
      select: (ids) => this.select(ids),
      editName: (id) => {
        const request = addedRequest(FRAME.kind);
        if (request !== null) this.edit(id, request);
      },
      say: (message) => this.chrome.message(message),
    }, newItemId("b"));
  }

  /**
   * The blocks as drawn, which the groups plugin's Group and Ungroup read (ADR-0392).
   */
  get drawn(): DrawnBlocks {
    return {
      block: (id) => this.scene?.block(id),
      blocks: () => this.scene?.blocks() ?? [],
    };
  }

  /**
   * Says a short message on the board, as the chrome's toasts do.
   */
  override say(message: BoardMessage): void {
    this.chrome.message(message);
  }

  /**
   * Selects what the selected frames hold directly, as Select contents does (#54); says so and
   * keeps the selection when they hold nothing that may be selected.
   */
  selectContents(): void {
    const scene = this.scene;
    if (scene === null) return;
    selectContents({
      selection: this.selection,
      blocks: () => scene.blocks(),
      block: (id) => scene.block(id),
      select: (ids) => this.select(ids),
      say: (message) => this.chrome.message(message),
      concealed: (id) => scene.concealed(id),
    });
  }

  /**
   * Folds the selected blocks down to their title row, unfolds them, or does whichever fits, as one
   * change (#771).
   */
  async collapseSelection(mode: CollapseMode): Promise<void> {
    await collapseSelection(this.collapseHost(), mode);
  }

  /**
   * Folds every card the selected frames hold directly, as one change (#771).
   */
  async collapseInFrame(): Promise<void> {
    await collapseInFrame(this.collapseHost());
  }

  /**
   * What folding reads and does: the selection, the scene's blocks, the board's run and the
   * status line.
   */
  protected collapseHost(): CollapseHost {
    const scene = this.scene;
    return {
      selection: this.selection,
      blocks: () => scene?.blocks() ?? [],
      block: (id) => scene?.block(id),
      run: (calls) => this.run(calls),
      say: (message) => this.chrome.message(message),
      concealed: (id) => scene?.concealed(id) === true,
    };
  }

  /**
   * Adds a block of `kind` at `at`, or the middle of the view, in its add tool's choice `variant`
   * (#534): a block dragged from the rail. The tool in use and its own choice stay as they were.
   */
  addChosen(kind: BlockKind, at: Point | undefined, variant: string | undefined): void {
    const kept = this.toolChoices.get(kind);
    if (variant !== undefined) this.toolChoices.set(kind, variant);
    // The placement is read before the add's first wait, so the choice is put back at once.
    const added = this.add(kind, at);
    if (kept === undefined) this.toolChoices.delete(kind);
    else this.toolChoices.set(kind, kept);
    void added;
  }

  /**
   * Picks a tool, with the flyout choice its blocks take, locked when `locked` is true and the
   * tool is one-time (#175).
   */
  setTool(tool: Tool, variant?: string, locked = false): void {
    // A tool keeps the flyout choice in use: the blocks a kind's tool adds take it (#63), and the
    // eraser's says whether it erases with precision (#201).
    if (variant === undefined) this.toolChoices.delete(tool);
    else this.toolChoices.set(tool, variant);
    // The pen's line is drawn in the style its choice gives, before the release adds it (#167),
    // and the line tool's in its preset's, Shift holding a divider level or upright (#73).
    this.scene?.setInkStyle(isBlockKind(tool) ? inkStyle(tool, variant) : {});
    const preset = tool === "connect" ? variant : undefined;
    this.scene?.setPreviewLineStyle(linePresetStyle(preset) ?? {});
    this.scene?.setLineSnap(lineSnapStep(preset));
    this.scene?.setTool(tool, locked);
  }

  /**
   * Locks or unlocks the tool in use, keeping its flyout choice (#175).
   */
  lockTool(locked: boolean): void {
    const scene = this.scene;
    scene?.setTool(scene.tool, locked);
  }

  /**
   * The tool in use.
   */
  override get tool(): Tool {
    return this.scene?.tool ?? "select";
  }

  /**
   * Whether the tool in use is locked (#175).
   */
  get toolLocked(): boolean {
    return this.scene?.toolLocked ?? false;
  }

  /**
   * The canvas's size in screen pixels.
   */
  override viewport(): { readonly width: number; readonly height: number } {
    return { width: this.host?.clientWidth ?? 0, height: this.host?.clientHeight ?? 0 };
  }

  /**
   * Whether moved blocks snap to the board's grid.
   */
  get snapToGrid(): boolean {
    return this.scene?.snapToGrid ?? false;
  }

  /**
   * Draws the grid as dots or lines, or hides it (#149), kept for a scene still being made.
   */
  setGridStyle(style: GridStyle): void {
    this.gridStyle = style;
    this.scene?.setGridStyle(style);
  }

  /**
   * Sets the style the connector being drawn is shown in (#515), kept for a scene still being made.
   */
  setConnectorPreviewStyle(style: unknown): void {
    this.connectorPreviewStyle = style;
    this.scene?.setPreviewLineStyle(style);
  }

  setSnapToGrid(enabled: boolean): void {
    this.scene?.setSnapToGrid(enabled);
  }

  /**
   * Moves the view by a distance in screen pixels.
   */
  panBy(dx: number, dy: number): void {
    this.scene?.panBy(dx, dy);
  }

  /**
   * Returns to a view Back remembered on this board (#1253): glides the camera to it and selects
   * the block the link was on when it is still here. A camera that cannot be shown is ignored.
   */
  returnTo(view: { readonly camera: Camera | null; readonly block: string | null }): void {
    const scene = this.scene;
    if (scene === null) return;
    const plan = returnPlan(view, (block) => scene.block(block) !== undefined);
    if (plan.camera !== null) scene.glideTo(plan.camera);
    if (plan.select !== null) this.select([plan.select]);
  }

  /**
   * The block with a link that a click at `screen` follows while the frames are presented
   * (#1253), or undefined: the block drawn topmost there, when it links somewhere and the keys
   * held do not make the click a selection. A point off the board finds nothing.
   */
  linkedAt(
    screen: Point,
    held: { readonly shift: boolean; readonly alt: boolean },
  ): string | undefined {
    return this.scene === null ? undefined : linkedBlockAt(this.scene, screen, held);
  }

  /**
   * A key on the board's screen, offered first to a part that holds the whole screen (a
   * presentation, ADR-0396): its answer, or null while none holds it.
   */
  screenKey(press: KeyPress): "handled" | "ignored" | null {
    return partsScreenKey(this.parts, press);
  }

  /**
   * Whether a part took a link to `blocks` on `board` (a presentation showing the slide it
   * names, #1253), so the board does not jump.
   */
  partsFollow(board: string, blocks: readonly string[]): boolean {
    return partsFollow(this.parts, board, blocks);
  }

  /**
   * Goes to blocks a link names on this board (#225): selects them, fits them with the eased
   * zoom and rings them for a second.
   */
  override goToBlocks(ids: readonly string[]): void {
    this.select(ids);
    if (this.scene !== null) this.scene.fit(true, fitRooms(this.scene, this.insets));
    this.scene?.flash(ids);
  }

  /**
   * The board's frames as the Frames panel lists them (#104): nested ones under their frame, each
   * level in the board's order of frames (#139).
   */
  override frames(): FrameRow[] {
    return frameRows(this.blocks());
  }

  /**
   * Selects frame `id` and glides the view to fit it (#104); false, moving nothing, when no frame
   * on the board has the id.
   */
  showFrame(id: string): boolean {
    const scene = this.scene;
    if (scene === null || scene.block(id)?.kind !== FRAME.kind) return false;
    this.select([id]);
    scene.fit(true, fitRooms(scene, this.insets));
    return true;
  }

  /**
   * Shows the next frame in the Frames panel's order, or the one before with `step` -1, going
   * round at either end; from the first (or the last) when the selection is not one frame.
   */
  stepFrame(step: 1 | -1): void {
    const selected = this.selection.length === 1 ? this.selection[0] ?? null : null;
    const next = steppedFrame(this.frames(), selected, step);
    if (next !== null) this.showFrame(next);
  }

  /**
   * Adds a frame after frame `id` (#104): the same size and preset, 80 units to its right, its
   * top level with it, named as a new frame is, then selects it. Answers the new frame's id, or
   * null when `id` is no frame or the board refused it.
   */
  async addFrameAfter(id: string): Promise<string | null> {
    const scene = this.scene;
    const frame = scene?.block(id);
    if (scene === null || frame === undefined || frame.kind !== FRAME.kind) return null;
    const { id: made, calls } = addBlock(
      "frame",
      { x: frame.x + frame.w + FRAME_AFTER_GAP, y: frame.y },
      scene.blocks(),
      newItemId("b"),
      "",
      undefined,
      {
        origin: { x: 0, y: 0 },
        width: frame.w,
        height: frame.h,
        ...(frame.preset === undefined ? {} : { preset: frame.preset }),
      },
    );
    if (calls.length === 0 || !(await this.run(calls))) return null;
    this.selectAndShow([made]);
    return made;
  }

  /**
   * Moves the view the least that brings blocks `ids` on screen (#190).
   */
  showBlocks(ids: readonly string[]): void {
    this.scene?.revealBlocks(ids);
  }

  /**
   * Glides the view, at its zoom, to put a board point in its middle (a click in the minimap,
   * #146); a point that is not finite moves nothing.
   */
  centerOn(point: Point, duration?: number): void {
    const scene = this.scene;
    if (scene === null || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
    scene.glideTo(centeredCamera(scene.camera, scene.viewport, point), duration);
  }

  /**
   * The part a composed plugin keeps for this board (ADR-0364), or undefined when none was made.
   */
  part(plugin: PluginId): BoardPart | undefined {
    return this.parts.get(plugin);
  }

  /**
   * Escape on the plugins' parts of this board (ADR-0364): false when none ended anything.
   */
  dismissParts(): boolean {
    return dismissBoardParts(this.parts);
  }

  /**
   * The person moved the view themselves (a view command, the minimap): each part hears it, as
   * the presence plugin stops following and offers the way back (#1254).
   */
  personMoved(): void {
    eachBoardPart(this.parts, (part) => part.personMoved?.());
  }

  /**
   * Shows a camera at once: the minimap's drag (#146), which is the person's own move, so it
   * ends following someone's view.
   */
  setCamera(camera: Camera): void {
    this.personMoved();
    this.scene?.setCamera(camera);
  }

  /**
   * Zooms by `factor` about a board point, wherever it is on screen: the wheel over the minimap
   * (#146), eased for a mouse notch and at once for a pinch. It is the person's own zoom, so it
   * ends following someone's view.
   */
  zoomAround(point: Point, factor: number, smooth: boolean): void {
    const scene = this.scene;
    if (scene === null) return;
    this.personMoved();
    zoomSceneAround(scene, point, factor, smooth);
  }

  /**
   * Zooms one step along the ladder (#157) about the pointer over the board (else the middle),
   * the middle, or a screen point, and tells the chrome the level it is heading for.
   */
  zoomStep(direction: "in" | "out", anchor: ZoomAnchor): void {
    const scene = this.scene;
    if (scene === null) return;
    const pointer = this.pointer;
    const at = anchor === "center"
      ? undefined
      : anchor === "pointer"
      ? pointer === null ? undefined : boardToScreen(scene.camera, pointer)
      : anchor;
    scene.zoomStep(direction, at);
    this.chrome.zoomTarget?.(scene.zoomTarget);
  }

  /**
   * Glides to a zoom level, 1 being 100%, about a screen point or the middle of the view.
   */
  zoomTo(zoom: number, anchor?: Point): void {
    const scene = this.scene;
    if (scene === null) return;
    scene.zoomTo(zoom, anchor);
    this.chrome.zoomTarget?.(scene.zoomTarget);
  }

  /**
   * Glides to show every block, or only the selection when `selection` is true.
   */
  fit(selection = false): void {
    if (this.scene !== null) this.scene.fit(selection, fitRooms(this.scene, this.insets));
  }

  /**
   * Stops a drag, resize or marquee under way without keeping it; true when one was stopped.
   */
  cancelGesture(): boolean {
    return this.scene?.cancelGesture() ?? false;
  }

  /**
   * Closes the peek of a collapsed card, as Escape does; true when one was showing (#771).
   */
  closePeek(): boolean {
    return this.scene?.closePeek() ?? false;
  }

  /**
   * Whether a drag, resize or marquee is under way.
   */
  override get busy(): boolean {
    return this.scene?.busy ?? false;
  }

  /**
   * Whether a held arrow nudge is showing, waiting for its key to come up (#1398).
   */
  get nudging(): boolean {
    return this.scene?.nudging ?? false;
  }

  /**
   * Moves the selection, and what its frames hold, by a distance in board units (the arrow
   * keys), as one change. With `held` (an arrow's press or its repeat, #1398) the scene shows the
   * move until the key comes up and the whole hold lands as one change; any other nudge lands a
   * held one first, then lands at once.
   */
  async nudge(dx: number, dy: number, held?: HeldKey): Promise<void> {
    const scene = this.scene;
    if (scene === null || this.selection.length === 0) return;
    if (held !== undefined) {
      scene.holdNudge(() => scene.moving(this.changeable()), dx, dy, held.key, held.repeat);
      return;
    }
    scene.endNudge();
    // Locked blocks stay; one inside a frame that moves goes with it (#136).
    const moves = scene.moving(this.changeable()).flatMap((id) => {
      const block = scene.block(id);
      return block === undefined ? [] : [{ id, x: block.x + dx, y: block.y + dy }];
    });
    await this.run(moveBlocks(moves, scene.blocks()));
  }

  /**
   * Ends every open edit, as the board closes or the page goes: a block's, a label's and an alt
   * text's each send what was typed, kept until the board takes it.
   */
  endEdits(): void {
    this.internalEdits.leave("close");
    this.labelEdits.leave("close");
    this.altText.leave("close");
    this.boardEditor.leave("close");
  }

  /**
   * Closes the board: an open edit ends and sends what was typed, and everything the board
   * listened to is let go, so a closed board keeps no scene, canvas or listener alive.
   */
  close(): void {
    this.themeWatch?.disconnect();
    this.closed = true;
    this.pointedContent.dispose();
    this.contentWindows.dispose();
    this.changes.close();
    this.wakeLoadWaiters();
    this.loading.finish();
    this.framePictures.close();
    this.previewKeeper.close();
    this.openPreview.dispose();
    // The plugins' parts close first: a presentation puts back the view it started from, which
    // is where the board was left (ADR-0396).
    this.endStrip.close();
    closeBoardParts(this.parts);
    this.internalFrames.close();
    // Where the board was left is saved now, before the scene goes.
    this.cameraKeeper.close();
    this.find.dispose();
    this.stopPeek();
    this.toolbar.close();
    // A held arrow nudge lands where it shows, as an open edit sends what was typed (#1398).
    this.scene?.endNudge();
    this.endEdits();
    this.internalEdits.close();
    this.boardEditor.close();
    this.internalInstances.close();
    this.stopEvents();
    this.stopEvents = () => {};
    // An open still waiting for the first snapshot ends without it.
    this.firstLoad();
    this.stopTheme();
    this.stopTheme = () => {};
    if (this.pointerTimer !== null) clearTimeout(this.pointerTimer);
    // Cards still on screen unmount after the board closes; what they report goes nowhere.
    // The layer outlives the board (the board screen keeps one), so its cards go now, before
    // the next board's scene draws: no card of this board shows over the next one (#472).
    if (this.cards !== null) {
      this.cards.onHeight = () => {};
      this.cards.onDrawn = () => {};
      this.cards.clear();
    }
    this.stopDrops();
    this.scene?.destroy();
    this.scene = null;
    this.repictured.close();
    this.pictures.close();
    this.rediagrammed.close();
    this.diagrams.close();
  }
}
