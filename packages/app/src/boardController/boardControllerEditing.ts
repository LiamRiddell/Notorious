/**
 * @module
 *
 * The board controller's links, duplicates, history, gestures and quick creation.
 */
import { failure } from "../boardMessage.ts";
import {
  BoardScene,
  type Camera,
  pageSceneTheme,
  type Point,
  type SceneBlock,
  type SceneEvents,
  type SceneGesture,
  screenToBoard,
  warmBlockFonts,
} from "@notorious/canvas";
import {
  type BlockKind,
  BOARD_LINK,
  type ConnectorSide,
  type ConnectorTarget,
  type NextStickyDirection,
  type StrokePoint,
} from "@notorious/model/blocks";
import { mapKeyInput, mindMapsAreOn } from "../mapTypingNotice.ts";
import type { DuplicateDirection } from "@notorious/model/fragment";
import { type DuplicateAsk } from "../duplicates.ts";
import { copyAddressAction, openAddress, unopenedWords } from "../linkOpening.ts";
import { withLineStyle } from "../lastStyles.ts";
import { refusalText, sceneStepHost, showStep } from "../historyStep.ts";
import { toldStep } from "../undoToastStore.ts";
import { type ConnectorStyle, TREE_CHANGE } from "@notorious/protocol";
import { linePresetStyle } from "../linePresets.ts";
import { freeSpot, freeStart } from "../freeSpot.ts";
import {
  bendConnector,
  type CommandCall,
  connectBlocks,
  type FramedCalls,
  framedMove,
  framedReshape,
  moveBlocks,
  newItemId,
  reconnectEnd,
  removeConnectors,
} from "../edits.ts";
import { HIDDEN_MID_GESTURE } from "../hiddenContent.ts";
import type { MapRelation } from "@notorious/commands";
import type { PendingKeys } from "../editing/pendingKeys.ts";
import { drawnStyleOf, placeRequest } from "../editing/entryRequests.ts";
import { type RunOutcome, UNREACHABLE } from "../editing/sessionSender.ts";
import { type LinkVault } from "../boardLinks.ts";
import { sceneLookup } from "../blockLookup.ts";
import { keptView } from "../cameraKeeper.ts";
import { blocksArranged, eachBoardPart } from "../plugins/pageComposition.ts";
import type { TreeChange } from "../types.ts";
import type { LineDrop } from "../plugins/linesPart.ts";
import { NAMING_ZOOM, REMOVE_COMMAND } from "../boardControllerConstants.ts";
import { BoardControllerEvents } from "./boardControllerEvents.ts";

/**
 * The board controller's links, duplicates, history, gestures and quick creation.
 */
export abstract class BoardControllerEditing extends BoardControllerEvents {
  abstract add(
    kind: BlockKind,
    at?: Point,
    target?: string,
    width?: number,
    height?: number,
    keepParents?: boolean,
  ): Promise<string | null>;
  protected abstract addInk(samples: readonly StrokePoint[], zoom: number): Promise<void>;
  protected abstract connectorMenu(screen: Point, connector: string): void;
  protected abstract createKeepingKeys(
    calls: readonly CommandCall[],
  ): Promise<{ readonly created: readonly string[]; readonly typed: PendingKeys }>;
  protected abstract dropLine(drop: LineDrop, screen: Point): void;
  abstract editAt(id: string, at: Point): boolean;
  abstract editLabel(
    connector: string,
    label: string | null,
    position: number,
    at?: Point | null,
  ): boolean;
  protected abstract erase(
    ids: readonly string[],
    path: readonly Point[],
    reach: number,
  ): Promise<void>;
  protected abstract linesChosen(): void;
  abstract moveLabel(connector: string, label: string, position: number): Promise<boolean>;
  protected abstract moved(
    framed: FramedCalls,
    moves: readonly { readonly id: string }[],
  ): Promise<void>;
  protected abstract openAdded(id: string, kind: string, typed?: PendingKeys): void;
  protected abstract rotateEvents(): Pick<SceneEvents, "rotate" | "rotateGroup">;
  protected abstract sayWhenLockedStayed(changed: readonly { readonly id: string }[]): void;
  protected abstract viewChanged(camera: Camera): void;

  /**
   * Shows a card whose board's name is to be typed on it, once it is on the board: revealed, or,
   * when the board is too far out for the kit's cards, fitted to the screen (at most 100%).
   */
  reveal(id: string): void {
    this.fitShowing = (this.scene?.camera.zoom ?? 1) < NAMING_ZOOM;
    this.selectAndShow([id]);
  }

  /**
   * Blocks as the scene draws them: each board link with what the vault knows of its board, each
   * image with its picture, and each tagged block with its chips.
   */
  protected override decorate<Block extends SceneBlock>(
    blocks: readonly Block[],
  ): readonly Block[] {
    const decorated = this.tags.decorate(
      this.diagrams.decorate(this.pictures.decorate(this.links.decorate(blocks))),
    );
    // Faces for Cyrillic or CJK text start loading before the scene draws it, whether the blocks
    // come in a snapshot or a patch (#125).
    warmBlockFonts(decorated, () => pageSceneTheme(this.readToken));
    return decorated;
  }

  /**
   * The vault changed (its tree, Recently deleted or a board's summary): the board link cards whose
   * board shows differently now are drawn again. Called with the same parts again, it does nothing.
   */
  vaultChanged(vault: LinkVault): void {
    if (!this.links.setVault(vault)) return;
    const scene = this.scene;
    if (scene !== null) scene.refreshBlocks(this.links.relinked(scene.blocks()));
  }

  /**
   * The removal a deleted board comes back from, or null when it is not in Recently deleted.
   */
  removalOf(document: string | undefined): string | null {
    return this.links.removalOf(document);
  }

  /**
   * Adds a board link card for `target` where asked, or with no press point beside the selection
   * or in the middle of the view, at the nearest spot that covers no block (`freeSpot`), selects
   * it and answers its id, or null when it was refused (and said).
   */
  addLink(target: string, at: Point | null): Promise<string | null> {
    const scene = this.scene;
    if (at !== null || scene === null) return this.add(BOARD_LINK.kind, at ?? undefined, target);
    const size = BOARD_LINK.defaultSize;
    const chosen = new Set(scene.selection);
    const blocks = scene.blocks();
    const start = freeStart(scene.center(), blocks.filter((block) => chosen.has(block.id)), size);
    return this.add(BOARD_LINK.kind, freeSpot(start, size, blocks), target);
  }

  /**
   * Opens a web page or an email address in the browser or mail program through the core
   * (`app.link.open`, #226), saying so when it could not; the page never navigates.
   */
  async openLink(href: string): Promise<void> {
    try {
      if (await openAddress(this.bridge, href)) return;
      // Declined by the system, or refused by the core where it has no library to ask: either way
      // the person is told in plain words and can still copy the address (ADR-0676).
      this.chrome.message(
        failure(unopenedWords()),
        copyAddressAction(href, (words) => this.chrome.message(words)),
      );
    } catch (error) {
      this.chrome.message(failure(error instanceof Error ? error.message : String(error)));
    }
  }

  /**
   * Runs a vault command and answers the tree after it, or null when it was refused, which is said.
   */
  async vaultCommand(command: string, input: Record<string, unknown>): Promise<TreeChange | null> {
    try {
      return await this.bridge.command(command, input, TREE_CHANGE);
    } catch (error) {
      this.chrome.message(failure(error instanceof Error ? error.message : String(error)));
      return null;
    }
  }

  /**
   * A block on the board as the scene holds it, or undefined.
   */
  block(id: string): SceneBlock | undefined {
    return this.scene?.block(id);
  }

  /**
   * The connector `id` as the board shows it now, or undefined when it is not on the board.
   */
  connector(id: string): ReturnType<BoardScene["connector"]> {
    return this.scene?.connector(id);
  }

  /**
   * Duplicates the selection, or the blocks an Alt drag dropped, and selects the copies.
   */
  duplicate(ask: DuplicateAsk = {}, repeat = false): Promise<void> {
    return this.duplicates.duplicate(ask, repeat);
  }

  /**
   * Duplicates the selection the way `direction` says, as Ctrl+D and Alt with an arrow do.
   */
  duplicateSelection(direction: DuplicateDirection | undefined, repeat: boolean): void {
    void this.duplicate(direction === undefined ? {} : { direction }, repeat);
  }

  /**
   * Runs commands as one change of an edit's group, answering the board's answer without
   * showing it: the edit decides what to say.
   */
  protected override async runGroup(
    calls: readonly CommandCall[],
    group: string | null,
  ): Promise<RunOutcome> {
    const readOnly = this.internalReadOnly;
    if (readOnly !== null && this.refusesWrite(calls)) {
      return { ok: false, code: "not_allowed", message: readOnly.refusal };
    }
    try {
      const result = await this.bridge.call("board.run", {
        board: this.board,
        commands: this.onActiveLayer(calls),
        note: null,
        ...(group === null ? {} : { group }),
      });
      this.heard(result.history);
      this.answered(result);
      return result.ok ? { ok: true, seq: result.seq } : result;
    } catch (error) {
      // A thrown run never reached the board (the core stopped or is restarting): the edit
      // keeps what was typed and sends it again (#119). A refusal the board made is answered.
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, code: UNREACHABLE, message };
    }
  }

  /**
   * Blocks a change removes leave the selection first, as they leave the board.
   */
  protected override deselectRemoved(calls: readonly CommandCall[]): void {
    const removed = new Set<unknown>();
    for (const call of calls) if (call.command === REMOVE_COMMAND) removed.add(call.input["id"]);
    const selection = this.selection;
    if (removed.size === 0 || !selection.some((id) => removed.has(id))) return;
    this.select(selection.filter((id) => !removed.has(id)));
  }

  /**
   * Undoes the person's last change, or makes the last undone one again, each after the one before
   * it and the chains of writes under way (#1326), so a held Ctrl+Z neither skips nor repeats a step.
   */
  history(step: "undo" | "redo"): Promise<void> {
    // A held arrow nudge lands first, so the step takes it back rather than run under it (#1398).
    this.scene?.endNudge();
    const chains = this.chains.settled();
    const next = this.stepping.then(() => chains).then(() => this.step(step));
    this.stepping = next;
    return next;
  }

  /**
   * One undo or redo, after the one before it.
   */
  protected async step(step: "undo" | "redo"): Promise<void> {
    // An edit that just ended sends its last typing first, so undo takes back the whole edit;
    // a label or an alt text the board has not taken yet goes first the same way.
    await Promise.all([
      this.internalEdits.settled(),
      this.labelEdits.settled(),
      this.altText.settled(),
      this.boardEditor.settled(),
    ]);
    this.duplicates.forget();
    if (this.internalReadOnly !== null) {
      this.readOnlyRefused();
      return;
    }
    try {
      const result = await this.bridge.call("board.history", { board: this.board, step });
      this.heard(result.history);
      this.answered(result);
      if (!result.ok) {
        // The board says why in words the person reads: nothing to undo, or who got in the way.
        this.chrome.message(failure(refusalText(result.message)));
        return;
      }
      this.stepped = {
        step,
        seq: result.seq,
        touched: result.touched ?? null,
        kept: result.kept ?? [],
        label: result.label ?? null,
      };
      if (this.scene !== null) this.selectStepped(this.scene);
    } catch (error) {
      // A refusal or an answer that cannot be read is shown, as a failed write is.
      this.chrome.message(failure(error instanceof Error ? error.message : String(error)));
    }
  }

  /**
   * Shows the last undo or redo once its change has arrived (#196, #1715): its blocks selected,
   * the camera gliding to them when none is on screen, and its toast with the label (#1738).
   */
  protected override selectStepped(scene: BoardScene): void {
    const stepped = this.stepped;
    if (stepped === null || (stepped.seq !== null && stepped.seq > this.seq)) return;
    this.stepped = null;
    this.afterStep?.(stepped.step);
    const host = sceneStepHost(
      scene,
      (ids) => this.select(ids),
      (text, action) => this.chrome.message(text, action),
      (step, touched, kept) => toldStep(this.board, step, touched, kept, stepped.label),
    );
    showStep(host, stepped.step, stepped.touched, stepped.kept);
  }

  /**
   * What the add tools, the pen and the eraser ask for: a block added, a drawing made of a pen
   * line (#167), drawings erased (#201).
   */
  protected makingEvents(): Pick<SceneEvents, "create" | "ink" | "erase" | "comment"> {
    return {
      // The comment tool pins a thread where the board is clicked (#208): the comments plugin's.
      comment: (point, target) =>
        eachBoardPart(this.parts, (part) => part.pressed?.("comment", point, target)),
      create: (kind, point, width, height, end) =>
        void this.add(kind, point, undefined, width, height, end?.keepParents === true),
      ink: (points, zoom) => void this.chains.track(this.addInk(points, zoom)),
      erase: (ids, path, reach) => void this.erase(ids, path, reach),
    };
  }

  /**
   * A double click's edits, a block at the point pressed or a line's label in place (#67), and a
   * label dragged along its line (#108).
   */
  protected editEvents(): Pick<SceneEvents, "edit" | "editLabel" | "moveLabel"> {
    return {
      edit: (id, at) => void this.editAt(id, at),
      editLabel: (connector, label, position, at) =>
        void this.editLabel(connector, label, position, at),
      moveLabel: (connector, label, position) => void this.moveLabel(connector, label, position),
    };
  }

  /**
   * A gesture began or ended: the toolbar and the chrome hear it, and a bring waits for it.
   */
  protected gestured(kind: SceneGesture | null): void {
    this.gestureKind = kind;
    this.toolbar.gesture(kind);
    this.chrome.gesture?.(kind);
  }

  /**
   * The scene's selection changed: a table's selected cell, the chrome, the kind instances and
   * the toolbar follow it, and the others here hear of it.
   */
  protected selected(ids: readonly string[]): void {
    this.boardEditor.selectionChanged(ids);
    this.chrome.selection(ids);
    this.internalInstances.selectionChanged();
    this.toolbar.selectionChanged(ids);
    this.sendPresence();
  }

  /**
   * What the scene's gestures ask for, as commands.
   */
  protected override sceneEvents(): SceneEvents {
    return {
      select: (ids) => this.selected(ids),
      move: (moves, end) => {
        this.sayWhenLockedStayed(moves);
        const framed = framedMove(moves, sceneLookup(this.scene), this.framing(end));
        void this.chains.track(this.moved(framed, moves));
      },
      // A held arrow nudge lands as the arrow keys' one change (#1398); an undo asked for
      // meanwhile waits for it, so it takes the nudge back rather than run under it.
      nudge: (moves) =>
        void this.chains.track(this.run(moveBlocks(moves, this.scene?.blocks() ?? []))),
      duplicate: (ids, offset) => void this.duplicate({ blocks: ids, offset }),
      reshape: (changes, end) => {
        this.sayWhenLockedStayed(changes);
        const framed = framedReshape(changes, sceneLookup(this.scene), this.framing(end));
        void this.runFramed(framed);
      },
      ...this.makingEvents(),
      // A preset chosen in the tool's flyout places its size from the pointer, shown first (#86),
      // a sticky its color and size about it (#150), and a drag paints the block's own look (P2).
      placeSize: (kind) => placeRequest(kind, this.toolChoices.get(kind)),
      drawnStyle: (kind) => drawnStyleOf(kind, this.toolChoices.get(kind)),
      connect: (from, to, anchors) => void this.internalConnect(from, to, anchors),
      quickCreate: (block, side) => void this.internalQuickCreate(block, side),
      dropLine: (from, fromAnchor, point, screen) =>
        this.dropLine({ from, fromAnchor, point, ...this.drawnLineStyle() }, screen),
      ...this.editEvents(),
      selectConnectors: () => this.linesChosen(),
      reconnect: (id, end, target, anchor) => void this.run(reconnectEnd(id, end, target, anchor)),
      removeConnector: (id) => void this.run(removeConnectors([id])),
      bend: (id, points) => void this.run(bendConnector(id, points)),
      ...this.rotateEvents(),
      contextMenu: (screen, id, connector) => this.internalContextMenu(screen, id, connector),
      pointer: (point) => {
        this.pointer = point;
        this.sendPresence();
      },
      camera: (camera) => {
        // What the plugins' parts place over the blocks follows the camera (the comment pins).
        eachBoardPart(this.parts, (part) => part.moved?.());
        this.toolbar.camera();
        // A held table draws its grid alone where the board is too far out to read it (#1409).
        this.boardEditor.zoomed(camera.zoom);
        this.viewGate.report(camera);
        this.viewChanged(camera);
        this.pointedFrame();
        // The cached preview follows the camera while it shows, so pan and zoom work on it.
        this.openPreview.moved(camera);
        const scene = this.scene;
        if (this.cameraKept && scene !== null) {
          this.cameraKeeper.changed(keptView(camera, scene.viewport));
        }
      },
      ...this.chromeEvents(),
      ...this.overlayEvents(),
      refusedWrite: () => void this.readOnlyRefused(),
    };
  }

  /**
   * The scene's events what is drawn over it follows: the toolbar hears of the tool, the selection's
   * frame and the gestures, and the parts of blocks a gesture drew elsewhere (a drag, #208).
   */
  protected overlayEvents(): Pick<
    SceneEvents,
    "tool" | "selectionFrame" | "previewed" | "gesture"
  > {
    return {
      tool: (tool, locked) => {
        this.toolbar.tool(tool);
        this.chrome.tool(tool, locked);
      },
      selectionFrame: (frame) => this.toolbar.selectionFrame(frame),
      previewed: () => blocksArranged(this.parts),
      gesture: (kind) => this.gestured(kind),
    };
  }

  /**
   * The scene's events the chrome alone answers: a card drawn at a new height changes what the
   * minimap shows and where the parts' pins sit, a pressed link badge follows its link as Open link does (#226), a pressed fold
   * count unfolds its block as Expand flow does (#550), a pressed header chevron collapses or
   * expands its note as Collapse does (#777), a kind's own header button runs its registered
   * command as a menu row does, and a gesture that met hidden content says so.
   */
  protected chromeEvents(): Pick<
    SceneEvents,
    | "measured"
    | "followLink"
    | "unfold"
    | "toggleCollapsed"
    | "play"
    | "contentHidden"
    | "react"
    | "headerCommand"
  > {
    return {
      measured: () => blocksArranged(this.parts, () => this.chrome.changed?.()),
      followLink: (id) => this.chrome.command?.("app.link.follow", { block: id }),
      unfold: (id) =>
        void this.run([{ command: "board.block.fold", input: { ids: [id], folded: false } }]),
      react: (id, emoji, on) =>
        void this.run([{ command: "board.block.react", input: { id, emoji, on } }]),
      play: (id) => this.chrome.command?.("app.embed.activate", { block: id }),
      headerCommand: (name, input) => this.chrome.command?.(name, input),
      toggleCollapsed: (id, collapsed) =>
        void this.run([{
          command: collapsed ? "board.block.expand" : "board.block.collapse",
          input: { ids: [id] },
        }]),
      contentHidden: () => this.chrome.message(failure(HIDDEN_MID_GESTURE)),
    };
  }

  /**
   * Adds the next block beside `block` on `side`, as a click on a connection dot and Alt+Shift
   * and an arrow do (#1726): the copy and its line as one change, the copy selected.
   */
  quickCreate(block: string, side: ConnectorSide): void {
    void this.internalQuickCreate(block, side);
  }

  /**
   * Adds a connected copy of `block` on `side`, as a click on a connection dot does (#79): the
   * copy and its connector as one change, then the copy selected and opened as an added block
   * is. A refusal (the block gone, the board's edge) is said by the run.
   */
  protected async internalQuickCreate(block: string, side: ConnectorSide): Promise<void> {
    // A mind map's node shows plus circles in place of the dots, each adding a child that way.
    if (this.scene?.isMapNode(block) === true) return this.addMapNode(block, "child", side);
    const kind = this.scene?.block(block)?.kind;
    // The joining line takes the person's last line style (#200).
    const line = this.lastStyles.lineStyle();
    const input = { id: block, side, ...(Object.keys(line).length === 0 ? {} : { line }) };
    const call = { command: "board.block.add_connected", input };
    const { created: [id], typed } = await this.createKeepingKeys([call]);
    if (id === undefined || kind === undefined) return;
    this.select([id]);
    this.openAdded(id, kind, typed);
  }

  /**
   * Adds the next sticky beside sticky `block`, as Tab while typing in it asks (#205): one change,
   * then the new sticky selected, panned into view when it is off screen, and opened for typing.
   * A refusal is said by the run, and the sticky typed in stays selected.
   */
  protected override async addNext(block: string, direction: NextStickyDirection): Promise<void> {
    const call = { command: "board.sticky.add_next", input: { from: block, direction } };
    const { created: [id], typed } = await this.createKeepingKeys([call]);
    if (id === undefined) return;
    this.selectAndShow([id]);
    // The person is typing: the next sticky opens for typing at once, the keys pressed meanwhile
    // typed into it (a sticky made by a click waits selected instead, rule T7).
    this.edit(id, undefined, typed);
  }

  /**
   * Adds a mind map child or sibling as Tab, Enter or a plus circle asks (#166, #1902), or moves a
   * node up a level (#1832); nothing while mind maps are held back (ADR-0549), a big map as ADR-0520.
   */
  protected override async addMapNode(
    block: string,
    relation: MapRelation,
    side?: ConnectorSide,
  ): Promise<void> {
    if (!mindMapsAreOn()) return;
    const input = mapKeyInput(this.scene, block, relation, side, this.chrome);
    const call = { command: `board.mindmap.${relation}`, input };
    const { created: [id], typed } = await this.createKeepingKeys([call]);
    if (relation === "promote") return void this.edit(block, undefined, typed); // makes no node
    if (id === undefined || this.scene?.block(id) === undefined) return;
    this.selectAndShow([id]);
    this.edit(id, undefined, typed);
  }

  /**
   * Draws a connector the person drew, as one change, and selects it alone, as the reference
   * whiteboard leaves a line just drawn selected (#73).
   */
  protected async internalConnect(
    from: ConnectorTarget,
    to: ConnectorTarget,
    anchors: Parameters<typeof connectBlocks>[3],
  ): Promise<void> {
    const id = newItemId("c");
    // A preset of the line tool wins over the person's last line style (#73, #200).
    const { style } = this.drawnLineStyle();
    const line = this.lastStyles.lineStyle();
    const calls = withLineStyle(connectBlocks(from, to, id, anchors, style), line);
    const done = await this.written(calls, null);
    if (done === null) return;
    // The line is selected once the board draws it, so its toolbar shows (#1860).
    await this.changes.whenHeard(done.seq);
    if (this.selection.length > 0) this.select([]);
    this.selectConnectors([id]);
  }

  /**
   * The style of a line drawn now: the line tool's preset while the tool is in use (#73), or
   * nothing, for a line drawn from a connection dot or with no preset chosen.
   */
  protected drawnLineStyle(): { readonly style?: ConnectorStyle } {
    if (this.tool !== "connect") return {};
    const style = linePresetStyle(this.toolChoices.get("connect"));
    return style === undefined ? {} : { style };
  }

  /**
   * A right click at `screen`, on block `id`, on `connector`, or on the empty board: opens the
   * menu of what it lands on.
   */
  protected internalContextMenu(
    screen: Point,
    id: string | undefined,
    connector: string | undefined,
  ): void {
    // A right press leaves an edit open, since a right drag only pans; the menu ends it.
    this.internalEdits.leave("press-away");
    this.labelEdits.leave("press-away");
    this.boardEditor.leave("press-away");
    if (connector !== undefined) return this.connectorMenu(screen, connector);
    // A right click on the empty board clears the selection, as in the reference whiteboard; on a
    // block outside the selection, selects that block alone.
    const selection = this.scene?.selection ?? [];
    if (id === undefined && selection.length > 0) this.select([]);
    if (id !== undefined && !selection.includes(id)) this.select([id]);
    const camera = this.scene?.camera;
    const board = camera === undefined ? screen : screenToBoard(camera, screen);
    this.chrome.menu(this.clientPoint(screen), id, board);
  }
}
