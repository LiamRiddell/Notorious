/**
 * @module
 *
 * The board controller's snapshots, patches, past views, resyncs, writes and layers.
 */
import { failure } from "../boardMessage.ts";
import {
  BoardScene,
  type ImageSource,
  type SceneBlock,
  type SceneConnector,
  type SceneTheme,
} from "@notorious/canvas";
import { lockedHint, lockedRefusalText, unlockedOf } from "../lockSelection.ts";
import type { SelectionEdits } from "../plugins/selectionEdits.ts";
import { currentPlatform } from "../keyboard/keyPress.ts";
import { imageSourceOf } from "../boardClipboard.ts";
import { flashAgentEdit } from "../historyStep.ts";
import { toldAgentSteps } from "../undoToastStore.ts";
import { refusalMessage, tooLargeRefusal } from "../refusalMessages.ts";
import { watchAnswer, type WriteAnswer } from "../changeWatch.ts";
import { fitRooms } from "../canvasInsets.ts";
import type { ReplaceOutcome } from "../boardFind.ts";
import { ConnectorOffers } from "../connectorOffers.ts";
import { type PageEvent, readEventData } from "../bridge.ts";
import {
  BOARD_SNAPSHOT,
  type BoardPatchView,
  DEFAULT_LAYER_ID,
  HISTORY_DEPTH,
  type Layer,
  layerNamed,
  MAX_RUN_OPERATIONS,
  type Replaced,
  type SkippedItem,
} from "@notorious/protocol";
import { check } from "@notorious/validation";
import { type CommandCall } from "../edits.ts";
import type { ReplaceInput } from "@notorious/commands";
import type { BreakOutcome } from "../editing/editController/editTypes.ts";
import type { LeaseOutcome } from "../editing/editLease.ts";
import { patchReshapes, patchTouchesFrames } from "../patchShape.ts";
import {
  activeLayerName,
  keptActiveLayer,
  moveToLayerCall,
  withActiveLayer,
} from "../boardLayers.ts";
import { hideLinks } from "../boardLinks.ts";
import { partSceneOf } from "../plugins/boardPartScene.ts";
import { showsDiagram } from "../boardDiagrams.ts";
import type { DiagramOutcome } from "@notorious/diagrams";
import { shownImagePicture } from "../copiedImage.ts";
import { type PictureTheme } from "../agentPictures.ts";
import { themeNamed } from "../pictureTheme.ts";
import { eachBoardPart } from "../plugins/pageComposition.ts";
import { groundLook, sceneWithGround } from "../boardBackground.ts";
import { pageTheme } from "../screenTheme.ts";
import { refusedWriteWords } from "../refusalWords.ts";
import { BoardControllerLoading } from "./boardControllerLoading.ts";

/**
 * The board controller's snapshots, patches, past views, resyncs, writes and layers.
 */
export abstract class BoardControllerEvents extends BoardControllerLoading {
  protected abstract changeable(): readonly string[];
  protected abstract connectorsPatched(
    patch: Parameters<ConnectorOffers["patched"]>[0],
    before: readonly string[],
  ): void;
  protected abstract deselectRemoved(calls: readonly CommandCall[]): void;
  protected abstract refusesWrite(calls: readonly CommandCall[]): boolean;

  /**
   * What an image of blocks `ids` is painted from: the scene's drawn blocks, paths and theme
   * (#197), with what hidden frames hold when `concealed` (#236), or null before the board is
   * drawn.
   */
  protected override imageSource(
    ids: readonly string[],
    concealed = false,
    theme: PictureTheme | null = null,
    comments = false,
    visible: readonly string[] | null = null,
  ): ImageSource | null {
    const scene = this.scene;
    if (scene === null) return null;
    // A picture for an agent limited to some boards paints a card pointing at any other as hidden,
    // so the name and the preview of a board it may not see never leave the page (ADR-0072).
    const only = visible === null ? null : new Set(visible);
    const source = imageSourceOf(ids, {
      drawn: hideLinks(scene.drawnBlocks({ concealed }), only, this.board),
      connectors: scene.connectors(),
      paths: scene.imagePaths,
      theme: this.pictureTheme(scene.theme, theme),
      // Each note painted as its card draws it, with its results and Total (#1227).
      solved: (id) => scene.solved(id),
    });
    // Each Mermaid diagram painted with its drawing, crisp at any scale, in the picture's theme
    // when it is drawn in it, else the screen's (#1263).
    const shown = pageTheme() === "dark" ? "dark" : "light";
    const pictures = (block: SceneBlock) =>
      this.diagrams.pictureOf(block, theme ?? shown, shown) ?? shownImagePicture(block);
    const painted = { ...source, pictures };
    return comments
      ? { ...painted, pins: this.pictureThreads.pins(partSceneOf(scene).lookup) }
      : painted;
  }

  /**
   * The drawing of Mermaid diagram `id` as SVG, in `theme` or the one on screen (#1263): its
   * outcome, or null when the board shows no such diagram.
   */
  protected override async diagramDrawing(
    id: string,
    theme: PictureTheme | null,
  ): Promise<DiagramOutcome | null> {
    const block = this.scene?.block(id);
    if (block === undefined || !showsDiagram(block)) return null;
    const shown = pageTheme() === "dark" ? "dark" : "light";
    return await this.diagrams.drawing(block.text, theme ?? shown);
  }

  /**
   * The theme a picture is painted in: the scene's, which carries the board's background, or the
   * named theme's colors on that background in the named theme (#236, #222).
   */
  protected pictureTheme(shown: SceneTheme, named: PictureTheme | null): SceneTheme {
    if (named === null) return shown;
    const colors = themeNamed(named);
    if (colors === null) return shown;
    return sceneWithGround(colors, groundLook(this.internalBackground, named));
  }

  /**
   * The whole board: the first load, or a fresh one in place of what was missed.
   */
  /**
   * One frame of the pointed blocks' content, from where the camera is now.
   */
  protected pointedFrame(): void {
    const scene = this.scene;
    if (scene === null) return;
    this.pointedContent.frame({
      camera: scene.camera,
      viewport: scene.viewport,
      selection: scene.selection,
      editing: scene.editing,
    });
  }

  protected override onSnapshot(event: PageEvent): void {
    const snapshot = readEventData(BOARD_SNAPSHOT, event);
    if (snapshot === null) {
      this.chrome.message(failure("This board could not be read"));
      this.firstLoad();
      return;
    }
    this.load(snapshot);
    // The board's pointed blocks are read again, and their content follows the view at once.
    this.pointedContent.blocksChanged();
    this.pointedFrame();
  }

  /**
   * The blocks a change touched, drawn as they now are.
   */
  protected override onPatch(scene: BoardScene, patch: BoardPatchView): void {
    // Read before the patch lands: typing sends a patch every 50 ms that changes only text,
    // and the minimap is worked out again only when the board's shape changed.
    const reshaped = patchReshapes((id) => scene.block(id), patch);
    const framed = patchTouchesFrames((id) => scene.block(id), patch);
    const selected = scene.selection;
    const selectedLines = scene.connectorSelection;
    // The ground first, so the blocks the patch brings are drawn on it (#222).
    if (patch.background !== undefined) this.setBackground(patch.background);
    // Changed tags first: the patch holds every block carrying one, drawn with its new chips.
    if (patch.tags !== undefined) this.tags.set(patch.tags);
    scene.apply({ ...patch, blocks: this.decorate(patch.blocks) });
    // A block that came to point at content, or stopped, is read on the next frame.
    if (patch.blocks.length > 0 || patch.removed.length > 0) this.pointedContent.blocksChanged();
    if (patch.layers !== undefined) this.takeLayers(patch.layers);
    // A picture's pins follow the threads a change touched (#208).
    this.pictureThreads.patch(patch.comments, patch.commentsRemoved);
    // An agent's undo or redo is named in the person's undo toast (#1738).
    toldAgentSteps(this.board, patch.agentSteps);
    flashAgentEdit(scene, patch.changedByAgents);
    // The plugins' parts hear the patch, as the voting plugin's badges follow a count (#1010).
    eachBoardPart(this.parts, (part) => part.patched?.(patch));
    // Copies just made say where the core put them, and the view moves to show them.
    this.duplicates.observed();
    this.showWhenHere(scene);
    // A selected block someone else removed leaves the selection the chrome holds too.
    if (scene.selection !== selected) this.chrome.selection(scene.selection);
    this.seq = Math.max(this.seq, patch.seq);
    this.changes.heard(patch.seq);
    // An undo answered before its change arrived selects what it changed now.
    this.selectStepped(scene);
    // The kind instances follow only when the patch touched the selection; the edit hears of
    // its block arriving, changing or going.
    this.internalInstances.patched(patch);
    this.connectorsPatched(patch, selectedLines);
    this.internalEdits.patched(patch);
    this.boardEditor.patched(patch);
    this.labelEdits.patched();
    this.altText.patched();
    // A start view set or cleared changes what the menus offer.
    const started = patch.startView !== undefined;
    if (started) this.internalStartView = patch.startView ?? null;
    if (reshaped || started || patch.tags !== undefined) this.chrome.changed?.();
    // The find bar asks again, so a change by another person or an agent joins its list (#210).
    this.find.changed();
    if (framed) {
      this.chrome.frames?.();
      eachBoardPart(this.parts, (part) => part.framesChanged?.());
    }
    // Any change may show in a frame's picture: they are painted again once the board is quiet.
    this.framePictures.stale();
    // And in the board's preview picture, which is painted again once the board is quiet.
    this.previewKeeper.changed();
  }

  /**
   * Draws the board as it was at a past moment (#453): the blocks and connectors of a replay
   * frame in place of the live ones, until `leavePast`. Live changes are not drawn meanwhile;
   * the board is read again when the past is left.
   */
  showPast(blocks: readonly SceneBlock[], connectors: readonly SceneConnector[]): void {
    const scene = this.scene;
    if (scene === null || this.closed) return;
    this.past = true;
    scene.load(this.decorate(blocks), connectors, this.layers);
    this.chrome.changed?.();
    this.chrome.frames?.();
  }

  /**
   * Whether a past moment is on screen (#453).
   */
  get viewingPast(): boolean {
    return this.past;
  }

  /**
   * Leaves the past moment and shows the board as it is now, read again from the core (#453).
   * Does nothing when no past is shown.
   */
  leavePast(): void {
    if (!this.past) return;
    this.past = false;
    // A board that unloaded under the panel has nothing to read again.
    if (!this.closed) this.reload();
  }

  /**
   * Reads the board afresh: the page's copy fell behind the board's (#1863).
   */
  protected override resync(): void {
    if (!this.closed && !this.past) this.reload();
  }

  /**
   * Takes the answer to a write into the change watch (#1863).
   */
  protected answered(answer: WriteAnswer): void {
    watchAnswer(this.changes, answer, () => this.resync());
  }

  /**
   * Asks for a fresh snapshot of the board, which loads it again.
   */
  protected override reload(): void {
    void this.bridge.refresh(this.topic).catch((error) => this.failed(error));
  }

  /**
   * Tells the chrome the undo and redo depth an answer carries, when it carries one that reads
   * (an older core sends none).
   */
  protected override heard(depth: unknown): void {
    if (depth === undefined) return;
    const read = check(HISTORY_DEPTH, depth, "history");
    if (!read.ok) return;
    this.undoDepth = read.value.undo;
    this.chrome.history?.(read.value);
  }

  /**
   * Runs commands on the board as one change; a refusal is shown, and anything drawn ahead of
   * it is put back.
   */
  override async run(calls: readonly CommandCall[], note: string | null = null): Promise<boolean> {
    if (calls.length === 0) return true;
    return (await this.internalWrite(calls, note)) !== null;
  }

  /**
   * Runs commands as one change and answers the top-level blocks it added (a duplicate's or a
   * paste's copies), or null when it was refused, which is shown.
   */
  override async runForCreated(calls: readonly CommandCall[]): Promise<readonly string[] | null> {
    if (calls.length === 0) return [];
    return await this.internalWrite(calls, null);
  }

  /**
   * What a plugin's handler may do to the selection (ADR-0376): split it into the blocks that may
   * change and the locked ones, read the ones an action may change after saying why it leaves
   * some out, run edits as one change and say how to unlock blocks with this platform's key.
   */
  get selectionEdits(): SelectionEdits {
    return {
      unlocked: () => unlockedOf(this.selection, (id) => this.scene?.block(id)),
      // Locked blocks keep their place, their look and their place in the stacking order (#136).
      changeable: () => this.changeable(),
      write: async (calls) => {
        const done = await this.written(calls, null);
        return done === null ? null : { changed: done.seq !== null };
      },
      lockedHint: () => lockedHint(currentPlatform()),
    };
  }

  /**
   * Sends commands as one change: the blocks it added when done, or null when refused, the
   * refusal shown and anything drawn ahead of it put back.
   */
  protected async internalWrite(
    calls: readonly CommandCall[],
    note: string | null,
  ): Promise<readonly string[] | null> {
    return (await this.written(calls, note))?.created ?? null;
  }

  /**
   * Begins, renews or ends the person's editing lock on a block (#143, ADR-0187). A refusal
   * because someone else holds the block says so in the board's words; any other answer, and a
   * board that cannot be reached, leaves the lock to the next beat or to lapse.
   */
  protected override async lease(id: string, phase: "begin" | "end"): Promise<LeaseOutcome> {
    const result = await this.bridge.call("board.edit", { board: this.board, block: id, phase });
    this.heard(result.history);
    if (result.ok) return { ok: true };
    // A block locked in place is said in the person's words, with the key.
    const message = result.code === "locked_block"
      ? lockedRefusalText(result.message, currentPlatform())
      : refusalMessage(result.code, result.message);
    return {
      ok: false,
      locked: result.code === "locked" || result.code === "locked_block",
      message,
    };
  }

  /**
   * The person breaks the agents' locks that stop them editing a block (#143, ADR-0187): done,
   * or the board's words when a person's lock stands in the way.
   */
  protected override async breakLock(id: string): Promise<BreakOutcome> {
    const result = await this.bridge.call("board.break", { board: this.board, blocks: [id] });
    this.heard(result.history);
    return result.ok ? { ok: true } : { ok: false, message: result.message };
  }

  /**
   * Sends commands as one change: the change it made (null when it changed nothing) and the
   * blocks it added when done, or null when refused, the refusal shown and anything drawn ahead
   * of it put back. An import's run (`imported`) keeps blocks of a plugin that is off (ADR-0362).
   */
  protected override async written(
    calls: readonly CommandCall[],
    note: string | null,
    extra: { readonly import?: true; readonly group?: string } = {},
  ): Promise<
    {
      readonly seq: number | null;
      readonly created: readonly string[];
      readonly replaced?: Replaced;
      readonly skipped?: readonly SkippedItem[];
    } | null
  > {
    if (this.refusesWrite(calls) || this.refusesSize(calls)) return null;
    this.deselectRemoved(calls);
    this.duplicates.edited(calls);
    try {
      const result = await this.bridge.call("board.run", {
        board: this.board,
        commands: this.onActiveLayer(calls),
        note,
        ...extra,
      });
      this.heard(result.history);
      this.answered(result);
      if (result.ok) {
        return {
          seq: result.seq,
          created: result.created ?? [],
          ...(result.replaced === undefined ? {} : { replaced: result.replaced }),
          ...(result.skipped === undefined ? {} : { skipped: result.skipped }),
        };
      }
      // A lock put on a block mid-gesture is said with the key, and a block gone by its kind.
      this.chrome.message(failure(refusedWriteWords(result, this.scene)));
    } catch (error) {
      this.chrome.message(failure(error instanceof Error ? error.message : String(error)));
    }
    this.scene?.clearPending();
    return null;
  }

  /**
   * Runs `board.text.replace` as the person (#1252): what it replaced and what it left alone, or
   * null when the board refused it, which has been said.
   */
  protected override async replaceText(input: ReplaceInput): Promise<ReplaceOutcome | null> {
    const done = await this.written(
      [{ command: "board.text.replace", input: { ...input } }],
      null,
    );
    if (done === null) return null;
    const none: Replaced = { occurrences: 0, items: 0, skipped: 0 };
    return { replaced: done.replaced ?? none, skipped: done.skipped ?? [] };
  }

  /**
   * Refuses calls past what one change holds (MAX_RUN_OPERATIONS, #1324) before they are sent:
   * says how many there are and how many fit, and puts back anything drawn ahead of them. False
   * when they fit.
   */
  protected refusesSize(calls: readonly CommandCall[]): boolean {
    if (calls.length <= MAX_RUN_OPERATIONS) return false;
    this.chrome.message(failure(tooLargeRefusal(calls.length)));
    this.scene?.clearPending();
    return true;
  }

  /**
   * The calls with every new block put on the active layer (#140).
   */
  protected onActiveLayer(calls: readonly CommandCall[]): readonly CommandCall[] {
    return withActiveLayer(calls, activeLayerName(this.internalLayers, this.internalActiveLayer));
  }

  /**
   * Takes the board's layers from a load or a patch: the active layer stays while the board keeps
   * it shown and unlocked, else it is Default again, and the chrome hears of both.
   */
  protected override takeLayers(layers: readonly Layer[]): void {
    this.internalLayers = layers;
    this.internalActiveLayer = keptActiveLayer(layers, this.internalActiveLayer);
    this.chrome.layers?.(layers, this.internalActiveLayer);
  }

  /**
   * The board's layers from the bottom up (#140).
   */
  get layers(): readonly Layer[] {
    return this.internalLayers;
  }

  /**
   * The id of the layer block `id` is on as drawn: its outermost holder's (ADR-0134).
   */
  layerOf(id: string): string {
    return this.scene?.layerOf(id) ?? DEFAULT_LAYER_ID;
  }

  /**
   * The id of the layer the person's new blocks go on (#140).
   */
  get activeLayer(): string {
    return this.internalActiveLayer;
  }

  /**
   * Makes the layer named `name` the one new blocks go on, as a click on its row does; says why
   * not for a name no layer has, or a layer hidden or locked.
   */
  setActiveLayer(name: string): void {
    const layer = layerNamed(this.internalLayers, name);
    if (layer === undefined) {
      this.chrome.message(failure(`No layer is named ${name}`));
      return;
    }
    if (layer.hidden || layer.locked) {
      this.chrome.message(failure(`Show and unlock ${layer.name} to add blocks to it`));
      return;
    }
    this.internalActiveLayer = layer.id;
    this.chrome.layers?.(this.internalLayers, layer.id);
  }

  /**
   * Puts the selection, and everything it holds, on the layer named `name`, adding the layer when
   * none has the name, as Move to layer and New layer do.
   */
  async moveToLayer(name: string): Promise<void> {
    const blocks = this.changeable();
    if (blocks.length === 0) return;
    await this.written([moveToLayerCall(blocks, name)], null);
  }

  /**
   * Selects blocks just made and moves the view the least that shows them, now or once they
   * arrive with their patch.
   */
  override selectAndShow(ids: readonly string[]): void {
    this.select(ids);
    this.showing = ids;
    if (this.scene !== null) this.showWhenHere(this.scene);
  }

  /**
   * Moves the view to the blocks waiting to be shown, once every one of them is on the board.
   */
  protected showWhenHere(scene: BoardScene): void {
    const showing = this.showing;
    if (showing === null || !showing.every((id) => scene.block(id) !== undefined)) return;
    this.showing = null;
    if (this.fitShowing) scene.fit(true, fitRooms(scene, this.insets));
    else scene.revealBlocks(showing);
    this.fitShowing = false;
  }
}
