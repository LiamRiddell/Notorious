/**
 * @module
 *
 * The fake board the harness stories run: blocks, connectors, the selection, the camera and the log, answering the scene as the core does.
 */
import { type BoardMessage, messageText } from "../../../packages/app/src/boardMessage.ts";
import {
  type Camera,
  ERASE_TOOL,
  type GestureEnd,
  HOME_CAMERA,
  type Point,
  type SceneBlock,
  type SceneConnector,
  type SceneEvents,
  type Tool,
} from "@notorious/canvas";
import { DEFAULT_LAYER_ID, layerNamed } from "@notorious/protocol";
import type { BreakOutcome } from "../../../packages/app/src/editing/editController/editTypes.ts";
import type { LeaseOutcome } from "../../../packages/app/src/editing/editLease.ts";
import {
  blockDefinition,
  type BlockKind,
  isBlockKind,
  type Layer,
  type StrokePoint,
} from "@notorious/model/blocks";
import {
  addBlock,
  bendConnector,
  type CommandCall,
  connectBlocks,
  framedMove,
  framedReshape,
  moveBlocks,
  reconnectEnd,
  removeConnectors,
  rotateBlocks,
  rotateGroup,
} from "../../../packages/app/src/edits.ts";
import type { EditRequest } from "../../../packages/app/src/blocks/shared/contract.ts";
import { linePresetStyle } from "../../../packages/app/src/linePresets.ts";
import {
  activeLayerName,
  DEFAULT_LAYERS,
  keptActiveLayer,
  withActiveLayer,
} from "../../../packages/app/src/boardLayers.ts";
import { shownLines } from "../../../packages/app/src/plugins/pageComposition.ts";
import type { EditAction } from "../../../packages/app/src/editing/editController/editTypes.ts";
import {
  addedRequest,
  placeRequest,
  pointerRequest,
} from "../../../packages/app/src/editing/entryRequests.ts";
import type { RunOutcome } from "../../../packages/app/src/editing/sessionSender.ts";
import type { AltTextEdit } from "../../../packages/app/src/editing/altTextEdit.ts";
import { labelMoveCall } from "../../../packages/app/src/editing/lineLabels.ts";
import { HIDDEN_MID_GESTURE } from "../../../packages/app/src/hiddenContent.ts";
import { INK_REDUCED, inkDrawing } from "../../../packages/app/src/inkDrawing.ts";
import { eraseDrawings } from "../../../packages/app/src/eraseDrawings.ts";
import { erasedInPart } from "../../../packages/app/src/refusalMessages.ts";
import { penReadsStrokes, smartInk } from "../../../packages/app/src/smartDrawing.ts";
import { erasesPrecisely } from "../../../packages/app/src/eraserChoices.ts";
import { lockedSkipped } from "../../../packages/app/src/lockSelection.ts";
import { FakeHistory } from "../fakeHistory.ts";
import { fitGroupsInDraft } from "../fakeGroups.ts";
import type { HarnessBoard } from "../fixtures/baseBoards.ts";
import {
  LastStyleMemory,
  linesChosen,
  withLineStyle,
} from "../../../packages/app/src/lastStyles.ts";
import type { Tag } from "@notorious/protocol";
import {
  type HarnessEvent,
  MAX_LOG_ENTRIES,
  REMOTE_WRITER,
  type SceneSink,
} from "./fakeBoardTypes.ts";
import { applyCommand, type CommandDraft, fakeFraming, isCoordinate } from "./commandDraft.ts";
import { markEvents, placement, quickCreate, smartHost, stepDraft } from "./boardActions.ts";
import { removeFromDraft } from "./blockDraftEdits.ts";
import { editsTextOnly, movesOf, removesOnly } from "./styleDraftEdits.ts";

/**
 * The board: blocks, connectors, the selection, the camera and the log.
 */
export class FakeBoard {
  #blocks: Map<string, SceneBlock>;
  #connectors: Map<string, SceneConnector>;
  #layers: readonly Layer[];
  #tags: readonly Tag[];
  #activeLayer: string = DEFAULT_LAYER_ID;
  #selection: readonly string[] = [];
  #camera: Camera = HOME_CAMERA;
  #tool: Tool = "select";
  #pointer: Point | null = null;
  #editing: string | null = null;
  #log: HarnessEvent[] = [];
  #sink: SceneSink | null = null;
  #counter = 0;
  #seq = 0;
  readonly #history = new FakeHistory();
  #stepped: readonly string[] = [];
  #lastAction: EditAction | null = null;
  /**
   * Hears each block the scene or an add asks to edit, with what the edit asks for (null for
   * what Enter opens), as the board controller opens its edit.
   */
  onEdit: (id: string, request: EditRequest | null) => void = () => {};
  /**
   * Hears a press that would edit a block at a board point first, as the board controller offers
   * it to a table's cells (#1409): true when they took it, and no edit opens.
   */
  onPointerEdit: (id: string, at: Point) => boolean = () => false;
  /**
   * Hears every change of the selection, the scene's and the board's own, as the board
   * controller tells a table's cells (#1409).
   */
  onSelectionChanged: (ids: readonly string[]) => void = () => {};
  /**
   * Hears the camera's zoom each time it moves, as the board controller tells a table's cells.
   */
  onCamera: (zoom: number) => void = () => {};
  /**
   * Told when the scene asks to edit a connector's label (#67), as the board controller is.
   */
  onEditLabel: (
    connector: string,
    label: string | null,
    position: number,
    at: Point,
  ) => void = () => {};
  /**
   * The alt text edit the harness made for this board (#1327), for the toolbar's Alt text and
   * the board's changes it hears of.
   */
  altText: AltTextEdit | null = null;
  /**
   * The label edit the harness made for this board (#67), for the port's Enter and Add text.
   */
  labelEdits: {
    enter(connector: string, label: string | null, position: number): boolean;
  } | null = null;
  /**
   * Hears an Alt drag's drop: copies of `ids` `offset` from them, which the harness duplicates
   * as the board controller does.
   */
  onDuplicate: (ids: readonly string[], offset: Point) => void = (
    ids,
    offset,
  ) =>
    void this.run([{
      command: "board.block.duplicate",
      input: { blocks: [...ids], offset: { x: offset.x, y: offset.y } },
    }]);
  /**
   * Hears the person's undo and redo depth after each of their changes, undos and redos, as the
   * core's answers carry it to the board controller.
   */
  onHistory: (depth: { readonly undo: number; readonly redo: number }) => void = () => {};

  /**
   * Hears a connector the person drew, once it is on the board, as the board controller selects
   * it (#73).
   */
  onConnected: (id: string) => void = () => {};

  /**
   * What the page does when a run makes a table with its dataset: the board holds the block, which
   * points at the document, and the page's holder of pointed content holds the rows.
   */
  onDatasetMade: (id: string, value: Readonly<Record<string, unknown>>) => void = () => {};

  /**
   * How many of the person's changes can be undone and redone.
   */
  get historySizes(): { readonly undo: number; readonly redo: number } {
    return this.#history.sizes;
  }

  /**
   * Starts from a board's blocks and connectors.
   */
  /**
   * The person's last style per kind on this board (#200), kept on the page alone here.
   */
  readonly lastStyles: LastStyleMemory = new LastStyleMemory(
    () => null,
    (message) => this.say(messageText(message)),
  );

  constructor(board: HarnessBoard) {
    this.#blocks = new Map(board.blocks.map((block) => [block.id, block]));
    this.#connectors = new Map(
      board.connectors.map((connector) => [connector.id, connector]),
    );
    this.#layers = board.layers ?? DEFAULT_LAYERS;
    this.#tags = board.tags ?? [];
  }

  /**
   * The board's tags, in the order they were made (ADR-0123).
   */
  tags(): readonly Tag[] {
    return this.#tags;
  }

  /**
   * The board's layers from the bottom up (ADR-0134), none for Default alone.
   */
  layers(): readonly Layer[] {
    return this.#layers;
  }

  /**
   * Gives the board new layers, as a layer edit from anyone would, and sends them in a patch.
   */
  setLayers(layers: readonly Layer[]): void {
    this.#sink?.apply({
      blocks: [],
      removed: [],
      removedBy: [],
      connectors: [],
      disconnected: [],
      layers,
    });
    this.#takeLayers(layers);
  }

  /**
   * Hears the board's layers and the person's active layer, as the board controller tells the
   * chrome (#140).
   */
  onLayers: (layers: readonly Layer[], active: string) => void = () => {};

  /**
   * The id of the layer the person's new blocks go on (#140).
   */
  get activeLayer(): string {
    return this.#activeLayer;
  }

  /**
   * Makes the layer named `name` the one new blocks go on, as the board controller does: said
   * when no layer has the name, or it is hidden or locked.
   */
  setActiveLayer(name: string): void {
    const layer = layerNamed(this.#layers, name);
    if (layer === undefined) return this.say(`No layer is named ${name}`);
    if (layer.hidden || layer.locked) {
      return this.say(`Show and unlock ${layer.name} to add blocks to it`);
    }
    this.#activeLayer = layer.id;
    this.onLayers(this.#layers, layer.id);
  }

  /**
   * Takes the board's layers after a change, keeping the active layer while it is usable.
   */
  #takeLayers(layers: readonly Layer[]): void {
    this.#layers = layers;
    this.#activeLayer = keptActiveLayer(layers, this.#activeLayer);
    this.onLayers(layers, this.#activeLayer);
  }

  /**
   * Points the board at the scene it answers, or at nothing once the scene is gone.
   */
  attach(sink: SceneSink | null): void {
    this.#sink = sink;
  }

  /**
   * Every block, in the order they were added.
   */
  blocks(): SceneBlock[] {
    return [...this.#blocks.values()];
  }

  /**
   * One block by id, if there is one.
   */
  block(id: string): SceneBlock | undefined {
    return this.#blocks.get(id);
  }

  /**
   * Every connector.
   */
  connectors(): SceneConnector[] {
    return [...this.#connectors.values()];
  }

  /**
   * The selection the scene last reported.
   */
  get selection(): readonly string[] {
    return this.#selection;
  }

  /**
   * The camera the scene last reported.
   */
  get camera(): Camera {
    return this.#camera;
  }

  /**
   * The tool the scene last reported.
   */
  get tool(): Tool {
    return this.#tool;
  }

  /**
   * Where the pointer last was on the board, or null once it left.
   */
  get pointer(): Point | null {
    return this.#pointer;
  }

  /**
   * The block the scene last asked to edit, or null.
   */
  get editing(): string | null {
    return this.#editing;
  }

  /**
   * The change the board is at: one more for every change applied.
   */
  get seq(): number {
    return this.#seq;
  }

  /**
   * The action of the last message shown with one (Restore, Edit again), or null.
   */
  get lastAction(): EditAction | null {
    return this.#lastAction;
  }

  /**
   * The last image the board's clipboard wrote, in place of the system's (#197), or null.
   */
  copiedImage: Blob | null = null;

  /**
   * The last link Copy link wrote (#225), in place of the system's clipboard, or null.
   */
  copiedLink: { readonly text: string; readonly html: string } | null = null;

  /**
   * The web links followed (#226), oldest first, in place of opening the browser.
   */
  readonly openedLinks: string[] = [];

  /**
   * How many times the person brought everyone to their view (#151), in place of presence.
   */
  summons = 0;

  /**
   * Shows a message, as the board screen's toast does: its words are kept in the log for the
   * plays, whether it reports what worked or a failure.
   */
  say(message: BoardMessage, action?: EditAction): void {
    this.#lastAction = action ?? null;
    this.#record({ kind: "say", message: messageText(message) });
  }

  /**
   * Who else holds a lock on a block, by block id: a begin on one is refused as the board does.
   */
  readonly holders = new Map<string, string>();

  /**
   * Begins or ends the person's editing lock on a block (#143): kept in the log for the plays,
   * and refused, naming the holder, while someone else holds the block.
   */
  lease(id: string, phase: "begin" | "end"): Promise<LeaseOutcome> {
    this.#record({ kind: "lease", id, phase });
    const holder = this.holders.get(id);
    if (phase === "begin" && holder !== undefined) {
      return Promise.resolve({
        ok: false,
        locked: true,
        message: `${holder} is editing this`,
      });
    }
    return Promise.resolve({ ok: true });
  }

  /**
   * Called when the person breaks a lock, so the harness can lift it as the board would.
   */
  onBreak: ((id: string) => void) | undefined;

  /**
   * Breaks the agents' locks on a block (#143): kept in the log, and the lock is lifted.
   */
  breakLock(id: string): Promise<BreakOutcome> {
    this.#record({ kind: "break", id });
    this.holders.delete(id);
    this.onBreak?.(id);
    return Promise.resolve({ ok: true });
  }

  /**
   * What the scene asked, oldest first, up to MAX_LOG_ENTRIES.
   */
  log(): readonly HarnessEvent[] {
    return [...this.#log];
  }

  #record(event: HarnessEvent): void {
    this.#log.push(event);
    if (this.#log.length > MAX_LOG_ENTRIES) {
      this.#log.splice(0, this.#log.length - MAX_LOG_ENTRIES);
    }
  }

  /**
   * A new id, numbered so stories can predict it.
   */
  #newId(prefix: "b" | "c"): string {
    this.#counter += 1;
    return `${prefix}-story-${this.#counter}`;
  }

  /**
   * Runs command calls as one change: all of them, or none when any is refused, as the core
   * does. A refused change puts back anything the scene drew ahead of it.
   */
  run(calls: readonly CommandCall[]): boolean {
    return this.#apply(calls, null, null) === undefined;
  }

  /**
   * Runs command calls as one change and answers the top-level blocks it added (a duplicate's or
   * a paste's copies), as the core's answer names them, or null when it was refused.
   */
  runForCreated(calls: readonly CommandCall[]): readonly string[] | null {
    const created: string[] = [];
    return this.#apply(calls, null, null, created) === undefined ? created : null;
  }

  /**
   * Runs command calls as one change and answers whether it changed the board (an arrange with
   * nothing to move does not, and keeps no undo step), or null when it was refused.
   */
  runForChange(
    calls: readonly CommandCall[],
  ): { readonly changed: boolean } | null {
    const seq = this.#seq;
    return this.#apply(calls, null, null) === undefined ? { changed: this.#seq !== seq } : null;
  }

  /**
   * Runs command calls as one change of an edit session `group`, answering as the core
   * answers the page: done with the change it brought, or refused with the reason.
   */
  runGroup(calls: readonly CommandCall[], group: string | null): RunOutcome {
    const refusal = this.#apply(calls, group, null);
    return refusal === undefined
      ? { ok: true, seq: this.#seq }
      : { ok: false, code: "invalid", message: refusal };
  }

  /**
   * Runs command calls as someone else, named `writer`: the change reaches the scene as a patch
   * naming them as the remover of what it removed, and stays out of the person's undo history.
   */
  remote(
    calls: readonly CommandCall[],
    writer: string = REMOTE_WRITER,
  ): boolean {
    if (this.#moveAlone(calls)) return true;
    return this.#apply(calls, null, writer) === undefined;
  }

  /**
   * Someone else moving one block that holds none, as twenty writers do every frame in the
   * performance probe (#270): moved where it is, without copying the whole board for a run that
   * cannot be refused, so the probe measures the page rather than the fake board. False for any
   * other run, which takes the full path.
   */
  #moveAlone(calls: readonly CommandCall[]): boolean {
    const [call] = calls;
    if (
      calls.length !== 1 || call === undefined ||
      call.command !== "board.block.move"
    ) {
      return false;
    }
    // Read as the full path reads it; anything it would refuse or that moves others goes there.
    const input = Object(call.input);
    const id: unknown = Reflect.get(input, "id");
    const x: unknown = Reflect.get(input, "x");
    const y: unknown = Reflect.get(input, "y");
    const block = typeof id === "string" ? this.#blocks.get(id) : undefined;
    if (block === undefined || !isCoordinate(x) || !isCoordinate(y)) {
      return false;
    }
    if (blockDefinition(block.kind)?.canContain === true) return false;
    // Nothing to undo and nothing to refuse: the block moves where it is, as one patch.
    const moved = { ...block, x, y };
    this.#blocks.set(block.id, moved);
    this.#seq++;
    this.#record({ kind: "run", commands: ["board.block.move"] });
    this.#sink?.apply({
      seq: this.#seq,
      blocks: [moved],
      removed: [],
      removedBy: [],
      connectors: [],
      disconnected: [],
    });
    return true;
  }

  /**
   * Applies a run, or answers why it is refused: patches the scene and, for the person's own
   * change (no `writer`), keeps it in the undo history.
   */
  #apply(
    calls: readonly CommandCall[],
    group: string | null,
    writer: string | null,
    created: string[] = [],
  ): string | undefined {
    if (calls.length === 0) return undefined;
    // The person's new blocks go on their active layer, as the board controller sends them.
    const runs = writer === null
      ? withActiveLayer(calls, activeLayerName(this.#layers, this.#activeLayer))
      : calls;
    // Every call runs on a copy, so a refused one leaves the board as it was.
    const draft = this.#draft(calls, writer, created);
    for (const call of runs) {
      const refusal = applyCommand(draft, call);
      if (refusal === undefined) continue;
      this.#record({
        kind: "refused",
        command: String(call.command),
        reason: refusal,
      });
      this.#sink?.clearPending();
      return refusal;
    }
    // Every group is kept to its members, as the collaboration server keeps it (ADR-0126).
    fitGroupsInDraft(draft, (id) => void removeFromDraft(draft, id));
    const touched = [...draft.changedBlocks, ...(draft.removedBlocks ?? [])];
    // A run that changed nothing (an arrange with nothing to move) is done, as the core answers
    // it: no change, no patch and no undo step.
    const sameLines = draft.connectors.size === this.#connectors.size;
    const sameLayers = draft.layers?.changed !== true;
    const sameTags = draft.tags?.changed !== true;
    const sameBoard = sameLines && sameLayers && sameTags;
    if (
      touched.length === 0 && draft.changedConnectors.size === 0 && sameBoard
    ) {
      this.#record({
        kind: "run",
        commands: calls.map((call) => call.command),
      });
      return undefined;
    }
    if (writer === null) this.#keepForUndo(draft, touched, calls, group);
    this.#commit(draft, writer);
    this.#record({ kind: "run", commands: calls.map((call) => call.command) });
    if (writer === null) this.onHistory(this.#history.sizes);
    return undefined;
  }

  /**
   * Keeps what a run is about to change in the undo history: the blocks `touched` as they are
   * now, and the connectors it removes, changes or adds.
   */
  #keepForUndo(
    draft: CommandDraft,
    touched: readonly string[],
    calls: readonly CommandCall[],
    group: string | null,
  ): void {
    const before = new Map(touched.map((id) => [id, this.#blocks.get(id)]));
    // The connectors a run removed or changed, as they were, so its undo brings them back (#44),
    // and those it added, so its undo takes them away.
    const lines = new Map<string, SceneConnector | undefined>(
      [...this.#connectors].filter(([id]) =>
        !draft.connectors.has(id) || draft.changedConnectors.has(id)
      ),
    );
    for (const id of draft.changedConnectors) {
      if (!this.#connectors.has(id)) lines.set(id, undefined);
    }
    this.#history.record(
      before,
      group,
      editsTextOnly(calls),
      lines,
      removesOnly(calls),
    );
  }

  /**
   * A copy of the board for `calls` to run on, by `writer` (the person when null).
   */
  #draft(
    calls: readonly CommandCall[],
    writer: string | null,
    created: string[],
  ): CommandDraft {
    return {
      layers: { list: this.#layers, changed: false },
      tags: { list: this.#tags, changed: false },
      blocks: new Map(this.#blocks),
      connectors: new Map(this.#connectors),
      changedBlocks: new Set(),
      changedConnectors: new Set(),
      removedBlocks: new Set(),
      created,
      newId: (prefix) => this.#newId(prefix),
      datasetMade: (id, value) => this.onDatasetMade(id, value),
      ...(writer === null ? {} : { writer }),
      moves: movesOf(calls),
      origin: this.#blocks,
    };
  }

  /**
   * Takes a draft as the board and sends the scene the patch: every block the change touched
   * and every block it removed, with who removed it (the person's own when `writer` is null), as
   * the core's patches do.
   */
  #commit(draft: CommandDraft, writer: string | null): void {
    const disconnected = [...this.#connectors.keys()].filter((id) => !draft.connectors.has(id));
    this.#blocks = draft.blocks;
    this.#connectors = draft.connectors;
    this.#seq++;
    this.#selection = this.#selection.filter((id) => this.#blocks.has(id));
    const removed = [...(draft.removedBlocks ?? [])];
    const layers = draft.layers?.changed === true ? draft.layers.list : undefined;
    // Changed tags go whole, with every block carrying a tag, whose chips may have changed.
    const tags = draft.tags?.changed === true ? draft.tags.list : undefined;
    if (tags !== undefined) {
      this.#tags = tags;
      for (const [id, block] of draft.blocks) {
        if (block.tags !== undefined) draft.changedBlocks.add(id);
      }
    }
    this.#sink?.apply({
      seq: this.#seq,
      blocks: [...draft.changedBlocks].flatMap((id) => draft.blocks.get(id) ?? []),
      removed,
      removedBy: removed.map((block) => ({
        block,
        name: writer,
        yours: writer === null,
      })),
      connectors: [...draft.changedConnectors].flatMap((id) => draft.connectors.get(id) ?? []),
      disconnected,
      ...(layers === undefined ? {} : { layers }),
      ...(tags === undefined ? {} : { tags }),
      ...(writer === null ? {} : { changedByOthers: [...draft.changedBlocks] }),
    });
    if (layers !== undefined) this.#takeLayers(layers);
  }

  /**
   * Undoes the person's last change, or makes the last undone one again; false when there is
   * none.
   */
  history(step: "undo" | "redo"): boolean {
    const entry = this.#history.take(step);
    if (entry === undefined) {
      this.onHistory(this.#history.sizes);
      return false;
    }
    const { draft, now, linesNow } = stepDraft(entry, this.#blocks, this.#connectors);
    this.#history.stepped(step, now, linesNow);
    this.#commit(draft, null);
    // The blocks the step set back that are on the board, as the core names them (#196).
    this.#stepped = [...draft.changedBlocks];
    this.#record({ kind: "history", step });
    this.onHistory(this.#history.sizes);
    return true;
  }

  /**
   * The blocks the last undo or redo changed that are on the board after it.
   */
  get stepped(): readonly string[] {
    return this.#stepped;
  }

  /**
   * Selects blocks, as the app's controller does after adding one.
   */
  select(ids: readonly string[]): void {
    const known = ids.filter((id) => this.#blocks.has(id));
    this.onSelectionChanged(known);
    this.#selection = known;
    this.#sink?.setSelection(known);
    this.#record({ kind: "select", ids: known });
  }

  /**
   * A label to type, which the harness opens (#67), and a label let go by a drag, one change that
   * goes back when refused (#108), as in the app.
   */
  #labelEvents(): Pick<SceneEvents, "editLabel" | "moveLabel"> {
    return {
      editLabel: (connector, label, position, at) =>
        this.onEditLabel(connector, label, position, at),
      moveLabel: (connector, label, position) => {
        const call = labelMoveCall(connector, label, position);
        if (call === null || !this.run([call])) this.#sink?.endLabelMove?.();
      },
    };
  }

  /**
   * A line drawn between two blocks: the line tool's preset style first, else the person's last
   * line style (#73, #200), as the app's controller adds it.
   */
  #connect(...[from, to, anchors]: Parameters<SceneEvents["connect"]>): void {
    const id = this.#newId("c");
    const style = this.#tool === "connect"
      ? linePresetStyle(this.#toolChoices.get("connect"))
      : undefined;
    const line = withLineStyle(
      connectBlocks(from, to, id, anchors, style),
      this.lastStyles.lineStyle(),
    );
    if (this.run(line)) this.onConnected(id);
  }

  /**
   * The scene's events about connectors: drawing one, choosing one, moving an end, removing and
   * bending.
   */
  #lineEvents(): Pick<
    SceneEvents,
    "connect" | "selectConnectors" | "reconnect" | "removeConnector" | "bend"
  > {
    return {
      // A line drawn with the line tool takes its preset's style, as the app's controller adds it
      // (#73); one drawn from a connection dot does not.
      connect: (from, to, anchors) => this.#connect(from, to, anchors),
      // One line chosen alone teaches its style to the next line drawn (#200).
      selectConnectors: (ids) =>
        linesChosen(
          this.lastStyles,
          ids,
          this.selection.length,
          (id) => this.#connectors.get(id),
        ),
      reconnect: (id, end, block, anchor) => void this.run(reconnectEnd(id, end, block, anchor)),
      removeConnector: (id) => void this.run(removeConnectors([id])),
      bend: (id, points) => void this.run(bendConnector(id, points)),
    };
  }

  /**
   * A drag's drop: frames take in and let go of cards as the app's do (#110), no one else holding
   * a block here; with "Connect blocks brought close" on, the moved blocks are then joined to the
   * blocks near them as a change of their own, as the board controller does (#508, ADR-0249).
   */
  #move(moves: readonly { id: string; x: number; y: number }[], end?: GestureEnd): void {
    const moved = this.run(framedMove(moves, this.blocks(), fakeFraming(end)).calls);
    if (moved && this.#proximity) this.run(shownLines()?.nearCalls(moves, this.blocks()) ?? []);
  }

  /**
   * The events the scene sends, each answered the way the app's board controller answers it.
   */
  events(): SceneEvents {
    // Edits run as the app's command calls; the rest is only kept for the play functions.
    return {
      select: (ids) => {
        this.onSelectionChanged(ids);
        this.#selection = [...ids];
        this.#record({ kind: "select", ids: [...ids] });
      },
      move: (moves, end) => this.#move(moves, end),
      // A held arrow nudge lands as the arrow keys' one change, as the board controller's (#1398).
      nudge: (moves) => void this.run(moveBlocks(moves, this.blocks())),
      duplicate: (ids, offset) => this.onDuplicate(ids, offset),
      reshape: (changes, end) =>
        void this.run(
          framedReshape(changes, this.blocks(), fakeFraming(end)).calls,
        ),
      create: (kind, point, width, height, end) =>
        this.#create(kind, point, width, height, end?.keepParents === true),
      ink: (points, zoom) => this.#ink(points, zoom),
      erase: (ids, path, reach) => this.#erase(ids, path, reach),
      placeSize: (kind) => placeRequest(kind, this.#toolChoices.get(kind)),
      ...this.#lineEvents(),
      rotate: (id, degrees) => void this.run(rotateBlocks([id], degrees)),
      rotateGroup: (turn, end) =>
        void this.run(rotateGroup(turn, this.blocks(), fakeFraming(end)).calls),
      ...markEvents(this),
      quickCreate: (block, side) => quickCreate(this, block, side),
      contentHidden: () => this.say(HIDDEN_MID_GESTURE),
      edit: (id, at) => {
        if (!this.onPointerEdit(id, at)) this.#edit(id, pointerRequest(this.#blocks.get(id), at));
      },
      ...this.#labelEvents(),
      contextMenu: (screen, id) => this.#record({ kind: "contextMenu", screen, id }),
      pointer: (point) => {
        this.#pointer = point;
      },
      camera: (camera) => {
        this.#camera = camera;
        this.onCamera(camera.zoom);
      },
      tool: (tool) => {
        this.#tool = tool;
        this.#record({ kind: "tool", tool });
      },
      // The selection's place and the gestures go to the context toolbar, which the harness
      // wires itself; the board keeps nothing of them.
      selectionFrame: () => {},
      gesture: () => {},
    };
  }

  /**
   * Adds a block where the scene asked, at the width or the box an add tool drew when it drew one
   * (#171, #58), selects it, and opens it for editing unless it is a frame, as the app's
   * controller does.
   */
  #create(
    kind: BlockKind,
    point: Point,
    width?: number,
    height?: number,
    keepParents = false,
  ): void {
    if (
      !isBlockKind(kind) || !isCoordinate(point?.x) || !isCoordinate(point?.y)
    ) {
      this.#record({
        kind: "refused",
        command: "board.block.add",
        reason: "not a place",
      });
      return;
    }
    const { id, calls } = addBlock(
      kind,
      point,
      this.blocks(),
      this.#newId("b"),
      "",
      undefined,
      {
        ...placement(this.lastStyles, this.#toolChoices.get(kind), kind, width, height),
        ...(keepParents ? {} : { capture: { heldBy: () => undefined } }),
      },
    );
    if (!this.run(calls)) return;
    this.select([id]);
    // What opens after adding is the kind's choice, as in the app: a note's text, a frame's name.
    const request = addedRequest(kind);
    if (request !== null) this.#edit(id, request);
  }

  /**
   * Erases the drawings the eraser was let go over, as the app's controller does (#201): no one
   * else holds a block here.
   */
  #erase(ids: readonly string[], path: readonly Point[], reach: number): void {
    const swipe = {
      precise: erasesPrecisely(this.#toolChoices.get(ERASE_TOOL)),
      path,
      reach,
    };
    const erasure = eraseDrawings(
      ids,
      this.blocks(),
      () => undefined,
      swipe,
      () => this.#newId("b"),
    );
    if (erasure.left > 0) this.say(erasedInPart(erasure.left));
    else if (erasure.locked > 0) this.say(lockedSkipped());
    if (erasure.calls.length > 0) this.run([...erasure.calls]);
  }

  /**
   * Makes a drawing of the line the pen drew, as the app's controller does (#167): not selected,
   * the pen kept.
   */
  #ink(samples: readonly StrokePoint[], zoom: number): void {
    const kind = this.#tool;
    if (!isBlockKind(kind)) return;
    const variant = this.#toolChoices.get(kind);
    const drawing = inkDrawing(
      kind,
      samples,
      zoom,
      this.blocks(),
      variant,
      this.#newId("b"),
    );
    if (drawing.calls.length === 0) return this.#sink?.settleInk?.(false);
    const draw = () => {
      if (drawing.reduced) this.say(INK_REDUCED);
      this.run([...drawing.calls]);
      this.#sink?.settleInk?.(false);
    };
    // With Smart drawing on, a stroke that is clearly something becomes that (#168), and any other
    // is drawn as it always was.
    if (!this.#smartDrawing || !penReadsStrokes(kind, variant)) return draw();
    void smartInk(smartHost(this), samples, zoom, drawing.calls).then(
      (made) => {
        if (made) this.#sink?.settleInk?.(true);
        else draw();
      },
    );
  }

  /**
   * Whether Smart drawing is on for this board (#168): the device's preference, as the app's
   * controller is given it.
   */
  #smartDrawing = false;

  /**
   * Turns Smart drawing on or off for the pen (#168).
   */
  setSmartDrawing(on: boolean): void {
    this.#smartDrawing = on;
  }

  /**
   * Whether a released drag joins the moved blocks to the blocks near them (#508).
   */
  #proximity = false;

  /**
   * Turns "Connect blocks brought close" on or off, as the device's preference does (#508).
   */
  setProximityConnect(on: boolean): void {
    this.#proximity = on === true;
  }

  /**
   * Keeps a kind's add tool's flyout choice in use (a shape's outline, #63), which the blocks it
   * adds take, as the app's controller keeps it; no choice forgets it.
   */
  /**
   * Adds a block of `kind` at `at` in its add tool's choice `variant`, as the app's controller
   * adds one dragged from the rail (#534); the tool's own choice stays as it was.
   */
  addChosen(kind: BlockKind, at: Point, variant: string | undefined): void {
    const kept = this.#toolChoices.get(kind);
    if (variant !== undefined) this.#toolChoices.set(kind, variant);
    this.events().create?.(kind, at);
    if (kept === undefined) this.#toolChoices.delete(kind);
    else this.#toolChoices.set(kind, kept);
  }

  chooseTool(tool: string, variant: string | undefined): void {
    if (variant === undefined) this.#toolChoices.delete(tool);
    else this.#toolChoices.set(tool, variant);
  }

  /**
   * Each kind's add tool's flyout choice in use, by kind.
   */
  readonly #toolChoices = new Map<string, string>();

  /**
   * Opens a block for editing, as a kind's instance or a key asks; null asks for what Enter
   * opens.
   */
  edit(id: string, request: EditRequest | null = null): void {
    this.#edit(id, request);
  }

  /**
   * Opens a block for editing: kept for the play functions, and told to the harness.
   */
  #edit(id: string, request: EditRequest | null): void {
    this.#editing = id;
    this.#record({ kind: "edit", id });
    this.onEdit(id, request);
  }
}
