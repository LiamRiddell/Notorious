/**
 * @module
 *
 * The board controller's fields and its constructor, with no behavior of its own.
 */
import type { BoardMessage } from "../boardMessage.ts";
import type { BoardChromeEvents } from "../boardChromeEvents.ts";
import { ContentWindowRouter } from "../contentWindowRouter.ts";
import { newBoardClosed, playHeldInput } from "../newBoards.ts";
import { PointedContentDriver } from "../pointedContentDriver.ts";
import { nextTimerTurn } from "@notorious/common";
import {
  BoardScene,
  type Camera,
  type GestureEnd,
  type GridStyle,
  type ImageSource,
  LoadProgress,
  type NavigationMode,
  type Point,
  type SceneGesture,
  type SceneLock,
  type Tool,
  type WheelChoice,
} from "@notorious/canvas";
import { NoteActions } from "../noteActions.ts";
import { Duplicator } from "../duplicates.ts";
import { BoardClipboard } from "../boardClipboard.ts";
import { KindInstances } from "../blocks/kindInstances.ts";
import type { ActionTarget, EditRequest } from "../blocks/shared/contract.ts";
import { BoardStyles } from "../boardStyles.ts";
import { brandColorsPort } from "../brandColors.ts";
import { type PresetPort, stylePresetsPort } from "../stylePresets.ts";
import { myColorsPort } from "../myColors.ts";
import { LastStyleMemory, withLineStyle } from "../lastStyles.ts";
import { useAnnouncementStore } from "../announcementStore.ts";
import { type SteppedBlocks } from "../historyStep.ts";
import { CATCH_UP_MS, ChangeWatch } from "../changeWatch.ts";
import { CanvasInsets } from "../canvasInsets.ts";
import { linkPictureExports } from "../linkCardExportPictures.ts";
import type { BoardFind } from "../boardFind.ts";
import { ContextToolbarPresenter } from "../contextToolbarPresenter.ts";
import { ConnectorOffers } from "../connectorOffers.ts";
import { keyboardMenuPoint, sceneToolbarHost } from "../toolbarWiring.ts";
import { type HeaderKeys } from "../headerKeys.ts";
import { type Bridge, type PageEvent, unlessCoreFailed } from "../bridge.ts";
import { EventFrames, type FrameClock, sceneFrames } from "../eventFrames.ts";
import {
  BOARD_CAMERA_SAVED,
  type BoardBackgroundName,
  DEFAULT_LAYER_ID,
  type Layer,
  type StartView,
  type WriterView,
} from "@notorious/protocol";
import {
  type CommandCall,
  type FramedCalls,
  framedReshape,
  type FramingOptions,
  newItemId,
} from "../edits.ts";
import { WriteChains } from "../writeChains.ts";
import type { EditController } from "../editing/editController/editController.ts";
import type { PendingKeys } from "../editing/pendingKeys.ts";
import { addedRequest } from "../editing/entryRequests.ts";
import { type FrameRow } from "../framesList.ts";
import { DEFAULT_LAYERS } from "../boardLayers.ts";
import { LinkDirectory } from "../boardLinks.ts";
import { PictureThreads } from "../picturePins.ts";
import { partBridge, partSceneOf } from "../plugins/boardPartScene.ts";
import { BoardEndStrip } from "../boardEndStrip.ts";
import { sceneLookup } from "../blockLookup.ts";
import { PictureDirectory, PictureRefresh } from "../boardPictures.ts";
import { DiagramDirectory } from "../boardDiagrams.ts";
import type { DiagramDrawings } from "../diagramDrawings.ts";
import { decodeDiagram, releaseDiagram } from "../diagramDecode.ts";
import { PAGE_DIAGRAM_RENDERER } from "../diagramRenderer.ts";
import { PictureActions } from "../pictureActions.ts";
import { bridgePictures } from "../bridgePictures.ts";
import { AgentPictures, type PictureTheme } from "../agentPictures.ts";
import { BoardFramePictures } from "../boardFramePictures.ts";
import type { BoardFrames } from "../plugins/boardFrames.ts";
import { CameraKeeper, liveKeptView } from "../cameraKeeper.ts";
import { OpeningFrame } from "../openingFrame.ts";
import { ViewGate } from "../viewGate.ts";
import { type PreviewKeeper } from "../boardPreview.ts";
import { previewParts } from "../boardPreviewWiring.ts";
import type { OpenPreview } from "../openPreview.ts";
import type { PluginId } from "@notorious/plugins";
import type { BoardPart } from "../plugins/pagePlugin.ts";
import { type BoardEditor } from "../plugins/boardEditor.ts";
import { makeBoardParts, makeLineDrops } from "../plugins/pageComposition.ts";
import { pageTheme } from "../screenTheme.ts";
import { TagDirectory } from "../tagLook.ts";
import type { FollowedPeer, PresenceEntry } from "../types.ts";
import type { LabelEdits, LineDrops } from "../plugins/linesPart.ts";
import { type ReadOnlyReason } from "../boardAccess.ts";
import { frameRectOf } from "../pictureName.ts";
import { AltTextEdit } from "../editing/altTextEdit.ts";
import type { CardsWithHooks, SceneFactory } from "./boardControllerTypes.ts";

/**
 * The board controller's fields and its constructor, with no behavior of its own.
 */
export abstract class BoardControllerState {
  protected abstract clientPoint(point: Point): Point;
  abstract get connectorSelection(): readonly string[];
  abstract edit(id: string, request?: EditRequest, typed?: PendingKeys): boolean;
  abstract frames(): FrameRow[];
  protected abstract framing(end: GestureEnd | undefined): FramingOptions;
  abstract fromScreen(client: Point): Point | undefined;
  protected abstract imageSource(
    ids: readonly string[],
    concealed?: boolean,
    theme?: PictureTheme | null,
    comments?: boolean,
    visible?: readonly string[] | null,
  ): ImageSource | null;
  abstract listenToSurface(element: HTMLElement): () => void;
  protected abstract makeAgentPictures(bridge: Bridge): AgentPictures;
  protected abstract makeAltText(): AltTextEdit;
  protected abstract makeBoardEditor(): BoardEditor;
  protected abstract makeClipboard(): BoardClipboard;
  protected abstract makeDuplicator(): Duplicator;
  protected abstract makeEdits(): EditController;
  protected abstract makeFind(bridge: Bridge, board: string): BoardFind;
  protected abstract makeInstances(): KindInstances;
  protected abstract makeLabelEdits(): LabelEdits;
  protected abstract makePreview(board: string, bridge: Bridge): ReturnType<typeof previewParts>;
  protected abstract makeShiftPeek(): () => void;
  protected abstract onEvents(events: readonly PageEvent[]): void;
  protected abstract resync(): void;
  abstract run(calls: readonly CommandCall[], note?: string | null): Promise<boolean>;
  abstract runAction(target: ActionTarget, block: string | undefined): void;
  protected abstract runFramed(framed: FramedCalls): Promise<boolean>;
  abstract say(message: BoardMessage): void;
  abstract select(ids: readonly string[]): void;
  abstract selectConnectors(ids: readonly string[]): void;
  abstract get selection(): readonly string[];
  protected abstract sendPresence(): void;
  protected abstract showPeers(): void;
  abstract viewport(): { readonly width: number; readonly height: number };
  protected abstract whenLoaded(): Promise<boolean>;

  readonly board: string;

  /**
   * The board's events, handed on once a frame (#270).
   */
  protected readonly internalFrames: EventFrames;

  protected readonly bridge: Bridge;

  /**
   * The board's content windows: each pointed block view's transport, and the events that answer
   * them (#1754).
   */
  readonly contentWindows = new ContentWindowRouter({
    open: (block, request) =>
      this.bridge.call("content.window.open", { board: this.board, block, request }),
    close: (subscription) =>
      this.bridge.call("content.window.close", { board: this.board, subscription }),
  });

  /**
   * The board's pointed blocks and their content, driven from the camera (#1670).
   */
  readonly pointedContent = new PointedContentDriver(
    this.contentWindows,
    () => this.scene?.blocks() ?? [],
  );

  /**
   * Answers the pictures agents ask this window for (ADR-0142).
   */
  protected readonly agentPictures: AgentPictures;

  /**
   * What the Frames panel paints its pictures of frames with (#104, ADR-0399).
   */
  protected readonly framePictures = new BoardFramePictures({
    source: (ids) => this.imageSource(ids),
    size: (id) => this.scene?.block(id),
  });

  /**
   * The board's frames as a docked panel reads them (ADR-0399): the order of frames and what each
   * frame and what it holds is painted with.
   */
  readonly boardFrames: BoardFrames = Object.freeze({
    frames: () => this.frames(),
    pictures: this.framePictures,
  });

  protected readonly chrome: BoardChromeEvents;

  protected scene: BoardScene | null = null;

  protected internalHeader: HeaderKeys | null = null;

  /**
   * The picker for a line dropped on the empty board (#118).
   */
  protected readonly drops: LineDrops = makeLineDrops({
    block: (id) => this.scene?.block(id),
    blocks: () => this.scene?.blocks() ?? [],
    // A line dropped on the empty board takes the person's last line style (#200).
    run: (calls) => this.run(withLineStyle(calls, this.lastStyles.lineStyle())),
    endDroppedLine: () => this.scene?.endDroppedLine(),
    select: (ids) => {
      if (ids.length > 0 || this.selection.length > 0) this.select(ids);
    },
    selectConnectors: (ids) => this.selectConnectors(ids),
    editAdded: (id, kind) => {
      // The block arrives with its patch; the edit opens in the same turn, as an added block's.
      const request = addedRequest(kind);
      if (request !== null) this.edit(id, request);
    },
    say: (message) => this.chrome.message(message),
    focusBoard: () => this.host?.focus({ preventScroll: true }),
    pick: (at, drop) => this.chrome.pickForLine?.(at, drop),
    newId: (letter) => newItemId(letter),
  });

  /**
   * Each kind's add tool's flyout choice in use (a shape's outline, #63), by kind.
   */
  protected readonly toolChoices = new Map<Tool, string>();

  /**
   * The view to open at instead of fitting the board, set by Back before the board loads.
   */
  protected arrival: {
    readonly camera: Camera | null;
    readonly block: string | null;
    readonly blocks?: readonly string[];
  } | null = null;

  /**
   * Keeps where the board is viewed on this device, so it reopens there; it starts once the
   * board has arrived at its first view.
   */
  protected readonly cameraKeeper: CameraKeeper;

  protected cameraKept = false;

  protected readonly viewGate = new ViewGate((view) =>
    this.chrome.camera(view, this.scene?.zoomTarget ?? view.zoom)
  );

  protected readonly opening = new OpeningFrame(() => this.scene?.camera ?? null);

  /**
   * The board's preview picture shown while it opens, and the keeper of the next one (#160,
   * ADR-0264).
   */
  protected readonly openPreview: OpenPreview;

  protected readonly previewKeeper: PreviewKeeper;

  /**
   * Whether every block of the first load is on the board.
   */
  protected fullyLoaded = false;

  /**
   * The pictures waiting for the first load to finish, told when it has (#564).
   */
  protected loadWaiters: (() => void)[] = [];

  /**
   * The board's start view (ADR-0088): what a first visit shows, null for none.
   */
  protected internalStartView: StartView | null = null;

  /**
   * The board's background (#222, ADR-0254): a name, or null for the theme's own ground.
   */
  protected internalBackground: BoardBackgroundName | null = null;

  /**
   * Reads a token of the page's theme, kept so a background set later can read the theme again.
   */
  protected readToken: (token: string) => string = (token) =>
    getComputedStyle(document.documentElement).getPropertyValue(token);

  /**
   * What the board does for an image's picture: replace, save and copy (ADR-0482).
   */
  readonly pictureActions: PictureActions = new PictureActions({
    board: () => this.board,
    bridge: () => this.bridge,
    block: (id) => this.scene?.block(id),
    selection: () => this.selection,
    say: (message) => this.chrome.message(message),
    run: (calls) => this.run(calls),
    prime: (image, bytes) => this.pictures.prime(image, bytes),
  });

  /**
   * The person's last style per kind on this board, and for lines (#200, ADR-0195): what the
   * next block they add, and the next line they draw, take.
   */
  readonly lastStyles: LastStyleMemory = new LastStyleMemory(
    () => this.bridge,
    (message) => this.say(message),
  );

  /**
   * What the context toolbar's style popovers do on this board: preview through the scene, set
   * through `runAction`, and keep the person's My colors.
   */
  readonly styles: BoardStyles = new BoardStyles({
    previewStyle: (ids, patch) => this.scene?.previewStyle(ids, patch),
    runAction: (target) => this.runAction(target, undefined),
    onBoard: (id) => this.scene?.block(id) !== undefined,
    block: (id) => this.scene?.block(id),
    previewLines: (ids, patch) => this.scene?.previewLineStyle(ids, patch),
    lineOnBoard: (id) => this.scene?.connector(id) !== undefined,
    // The person's My colors, kept by the core for every board (#219).
    palette: myColorsPort(() => this.bridge, (message) => this.say(message)),
    // The vault's brand colors, kept in its tree for every board of the vault (#221).
    brand: brandColorsPort(() => this.bridge, (message) => this.say(message)),
    // The person's last style per kind on this board (#200).
    memory: this.lastStyles,
    tags: () => this.tags.tags,
  });

  /**
   * The vault's style presets (#223), kept in its tree for every board of the vault.
   */
  readonly presets: PresetPort = stylePresetsPort(() => this.bridge);

  /**
   * The selected connectors' part of the context toolbar (#62).
   */
  readonly connectorOffers: ConnectorOffers = new ConnectorOffers({
    connectorSelection: () => this.connectorSelection,
    connector: (id) => this.scene?.connector(id),
  });

  protected internalLoaded = false;

  protected themeWatch: MutationObserver | null = null;

  protected session = "";

  /**
   * The gesture on the board now (a drag, a resize, a draw), or null; a bring waits for it.
   */
  protected gestureKind: SceneGesture | null = null;

  // The agent chat's end strip and highlight on this board (agent chat steps 3 and 4).
  protected readonly endStrip = new BoardEndStrip({
    scene: () => this.scene,
    selection: () => this.selection,
    host: () => this.host,
  });

  /**
   * The part each composed plugin keeps for this board (ADR-0364), such as the timers plugin's
   * own timer and the ones others run (#993), sent and heard with presence, or the presence
   * plugin's follower, which moves the camera (ADR-0373).
   */
  protected readonly parts: ReadonlyMap<PluginId, BoardPart> = makeBoardParts({
    now: () => performance.now(),
    send: () => this.sendPresence(),
    self: () => ({ session: this.session, name: this.ownShown?.name ?? "" }),
    own: () =>
      this.ownShown === null ? null : { kind: this.ownShown.kind, name: this.ownShown.name },
    board: () => this.board,
    blocks: () => this.scene?.blocks() ?? [],
    selection: () => this.selection,
    say: (message) => this.chrome.message(message),
    announce: (words) => useAnnouncementStore.getState().announce(words),
    ...partBridge(() => this.bridge),
    highlight: (ids) => this.scene?.setHighlighted(ids),
    camera: () => this.scene?.camera ?? null,
    viewport: () => this.viewport(),
    glide: (camera, duration) => this.scene?.glideTo(camera, duration),
    blockRect: (id) => this.scene?.block(id),
    pointer: () => this.pointer,
    menuPoint: () => this.scene === null ? null : keyboardMenuPoint(this.scene, this.insets).at,
    toWindow: (at) => this.clientPoint(at),
    busy: () => this.gestureKind !== null || (this.scene?.editing ?? null) !== null,
    allowsBringing: () => this.bringing,
    redrawCursors: () => this.showPeers(),
    scene: () => this.scene === null ? null : partSceneOf(this.scene),
    listenToSurface: (element) => this.listenToSurface(element),
    run: (command, input) => this.run([{ command, input }]),
    command: (command, input) => void this.chrome.command?.(command, input),
    // The templates plugin names, reads and places its templates through these (ADR-0380).
    blockText: (id) => this.scene?.block(id),
    request: (command, input, answer) => this.bridge.command(command, input, answer),
    paste: (fragment, start) => this.clipboard.dropFragment(fragment, start),
    fromScreen: (client) => this.fromScreen(client),
    // The presentations plugin's slides and the camera it cuts to (ADR-0396).
    frames: () => this.frames(),
    ...this.endStrip.host(),
    frameRect: (id) => frameRectOf(this.scene?.block(id)),
    setCamera: (camera) => this.scene?.setCamera(camera),
    select: (ids) => this.select(ids),
  });

  protected stopEvents: () => void = () => {};

  /**
   * Ends the wait for the board's first snapshot, which `open` holds until the scene is
   * loaded and can be fitted.
   */
  protected firstLoad: () => void = () => {};

  /**
   * How far the first load has come, for the Loading pill (#160, ADR-0253).
   */
  protected readonly loading = new LoadProgress(
    {
      now: () => performance.now(),
      after: (run, ms) => {
        const timer = setTimeout(run, ms);
        return () => clearTimeout(timer);
      },
    },
    (view) => this.chrome.loading?.(view),
  );

  /**
   * The view this device last showed the board at, kept for Retry.
   */
  protected keptAtOpen: Camera | null = null;

  /**
   * Stops following the system's light or dark theme.
   */
  protected stopTheme: () => void = () => {};

  /**
   * Whether the board has closed, which a scene still being made checks when it is ready.
   */
  protected closed = false;

  protected readonly createScene: SceneFactory;

  protected pointerTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * The board's comment threads, which a picture paints the pins of when asked (#208).
   */
  protected readonly pictureThreads = new PictureThreads();

  protected pointer: Point | null = null;

  /**
   * The view last sent with presence (#152), so a camera that moved less than a pixel sends
   * nothing.
   */
  protected sentView: WriterView | null = null;

  /**
   * Who the person is on this board, as last told to the chrome (#151).
   */
  protected ownShown: FollowedPeer | null = null;

  /**
   * The other people and agents on the board, as last shown; null before they are first shown.
   */
  protected others: readonly PresenceEntry[] | null = null;

  /**
   * Whether other people's and agents' cursors are drawn (View, Collaborators' cursors).
   */
  protected internalCursorsShown = true;

  /**
   * How the wheel is read and whether blocks line up with each other, kept for a scene still
   * being made (Preferences, Mouse or trackpad and Align objects).
   */
  protected navigation: NavigationMode = "auto";

  protected wheel: WheelChoice = "pans";

  protected alignment = true;

  protected preciseSelection = false;

  protected bringing = true;

  protected proximity = false;

  protected smartDrawing = false;

  /**
   * Whether the pen's pressure counts (#1100).
   */
  protected penPressure = true;

  protected undoDepth = 0;

  protected gridStyle: GridStyle = "dots";

  protected connectorPreviewStyle: unknown = undefined;

  protected readonly cards: CardsWithHooks | null;

  /**
   * The kind instances of the selection: one per kind selected, each its kind's lifecycle.
   */
  protected readonly internalInstances: KindInstances;

  /**
   * The one editing lifecycle of the board.
   */
  protected readonly internalEdits: EditController;

  /**
   * Typing a connector's label where it sits (#67), one edit at a time with the block edits.
   */
  protected readonly labelEdits: LabelEdits;

  /**
   * An image's alt text field (#180, #1327): what is typed, kept until the board takes it.
   */
  readonly altText: AltTextEdit;

  /**
   * The composed plugin's editor of parts of its kind's blocks where they sit (the tables plugin's
   * cells, #1409, ADR-0389), one edit at a time with the block edits.
   */
  readonly boardEditor: BoardEditor;

  /**
   * The board's diagram drawings as an editor asks for them, made on first ask.
   */
  protected drawings: DiagramDrawings | null = null;

  /**
   * The change the last patch applied brought the board to.
   */
  protected seq = 0;

  /**
   * Who holds which blocks, as the core last said, to tell which holds a new list changes.
   */
  protected locks: readonly SceneLock[] = [];

  /**
   * The element the board is drawn in, which takes the keyboard back when an edit ends.
   */
  protected host: HTMLElement | null = null;

  /**
   * Stops the drops (#195), the reactions' hold (ADR-0421) and the preview outlines (#3560).
   */
  protected stopDrops: () => void = () => {};

  /**
   * The chrome floating over the canvas, which the context toolbar keeps clear of.
   */
  readonly insets = new CanvasInsets();

  /**
   * When the context toolbar shows and where, outside React.
   */
  readonly toolbar: ContextToolbarPresenter;

  /**
   * Stops hearing Shift for the toolbar's peek (#101).
   */
  protected readonly stopPeek: () => void;

  /**
   * Find on this board (#210): the find bar's matches, steps and camera.
   */
  readonly find: BoardFind;

  /**
   * The elements over the canvas whose wheel moves the board, each with what stops it (null
   * while the scene is not made yet).
   */
  protected readonly surfaces = new Map<HTMLElement, (() => void) | null>();

  /**
   * Duplicating the selection: Ctrl+D, Alt with an arrow, the menu and an Alt drag.
   */
  protected readonly duplicates: Duplicator;

  /**
   * Copy, cut and paste on the board, from the keys and the menus.
   */
  readonly clipboard: BoardClipboard;

  /**
   * What the note's menu rows do: Copy as Markdown, Fit height to content.
   */
  readonly notes: NoteActions = new NoteActions(
    () => this.scene,
    (changes) =>
      this.runFramed(framedReshape(changes, sceneLookup(this.scene), this.framing(undefined))),
  );

  /**
   * Blocks just made (copies, a paste) the view moves to show once they arrive, or null.
   */
  protected showing: readonly string[] | null = null;

  /**
   * The board's layers from the bottom up, and the one the person's new blocks go on (#140,
   * ADR-0134): theirs alone, never saved.
   */
  protected internalLayers: readonly Layer[] = DEFAULT_LAYERS;

  protected internalActiveLayer: string = DEFAULT_LAYER_ID;

  /**
   * The last undo or redo, whose blocks are selected once its change arrives, or null.
   */
  protected stepped: SteppedBlocks | null = null;

  /**
   * Told when an undo or redo has arrived on the board, so the vault is stepped with it (#1745).
   */
  afterStep: ((step: "undo" | "redo") => void) | null = null;

  /**
   * The undo or redo under way, which the next one waits for.
   */
  protected stepping: Promise<void> = Promise.resolve();

  /**
   * The chains of writes under way (#1326): a drag's move and the connectors drawn after it, a pen
   * line and the drawing made once the board would not read it, an import's runs. An undo or redo
   * waits for those under way when it is asked for.
   */
  protected readonly chains = new WriteChains();

  /**
   * Whether a past moment of the board's history is drawn in place of the live board (#453).
   */
  protected past = false;

  /**
   * Why the board can't be written now, with the line a refused write says, or null (#237).
   */
  protected internalReadOnly: { readonly reason: ReadOnlyReason; readonly refusal: string } | null =
    null;

  /**
   * Whether this read-only spell has said its refusal yet: a drag or a keystroke says it once.
   */
  protected saidReadOnly = false;

  /**
   * Whether the blocks waiting to be shown are fitted to the screen rather than only revealed:
   * a card whose name is to be typed while the board is too far out to draw it.
   */
  protected fitShowing = false;

  /**
   * What the board link cards show of the boards they point at (ADR-0072).
   */
  protected readonly links: LinkDirectory;

  /**
   * The pictures the board's images show (ADR-0117), read from the vault through the core.
   */
  protected readonly pictures: PictureDirectory;

  protected readonly repictured: PictureRefresh;

  /**
   * The link cards' kept pictures an export paints (#1881), read only while Link previews is on.
   */
  protected readonly linkPictures = linkPictureExports(
    () => this.bridge,
    () => this.chrome.linkPreviews?.() === true,
  );

  /**
   * The drawings the board's Mermaid diagrams show (#1263, ADR-0334), made through the page's
   * diagram renderer, and the refresh that draws a diagram again once its drawing is made.
   */
  protected readonly diagrams: DiagramDirectory;

  protected readonly rediagrammed: PictureRefresh;

  /**
   * The board's tags, and the chips each tagged block is drawn with (ADR-0123).
   */
  protected readonly tags = new TagDirectory();

  /**
   * Reads the board afresh when a change it answered never reached the page (#1863).
   */
  protected readonly changes: ChangeWatch;

  /**
   * Opens `board`. With `cards`, the cards on screen are drawn by that layer when they can be
   * read (the kit's cards), and the heights it draws them at go to the scene. The scene is made
   * by `createScene`, `BoardScene.create` unless a test stands in for it.
   */
  constructor(
    board: string,
    bridge: Bridge,
    chrome: BoardChromeEvents,
    cards: CardsWithHooks | null = null,
    createScene: SceneFactory = BoardScene.create,
    frames: FrameClock = sceneFrames(() => this.scene),
    catchUpMs: number = CATCH_UP_MS,
  ) {
    this.board = board;
    // Keys and presses made while this board was being made are played to it once it is ready.
    void this.whenLoaded().then((ready) => ready ? playHeldInput(board) : newBoardClosed(board))
      .catch((error: unknown) => reportError(error));
    this.changes = new ChangeWatch({ resync: () => this.resync() }, catchUpMs);
    this.internalFrames = new EventFrames((events) => this.onEvents(events), frames);
    this.links = new LinkDirectory(board);
    this.pictures = bridgePictures(bridge, (asset) => this.repictured.note(asset));
    this.repictured = new PictureRefresh(
      this.pictures,
      () => this.closed ? null : this.scene,
    );
    this.diagrams = new DiagramDirectory({
      renderer: PAGE_DIAGRAM_RENDERER,
      decode: decodeDiagram,
      release: releaseDiagram,
      theme: pageTheme,
      changed: (source) => this.rediagrammed.note(source),
      pause: nextTimerTurn,
    });
    this.rediagrammed = new PictureRefresh(
      this.diagrams,
      () => this.closed ? null : this.scene,
    );
    this.createScene = createScene;
    this.bridge = bridge;
    this.agentPictures = this.makeAgentPictures(bridge);
    this.chrome = chrome;
    this.cards = cards;
    this.cameraKeeper = new CameraKeeper(
      (camera) => {
        void bridge.command("app.board.camera.save", { board, camera }, BOARD_CAMERA_SAVED)
          .catch((error) => unlessCoreFailed(error, undefined));
      },
      undefined,
      () => liveKeptView(this.scene),
    );
    const preview = this.makePreview(board, bridge);
    this.openPreview = preview.opening;
    this.previewKeeper = preview.keeper;
    // The kinds' instances and the editing lifecycle both work through this controller.
    this.internalInstances = this.makeInstances();
    this.internalEdits = this.makeEdits();
    this.labelEdits = this.makeLabelEdits();
    this.altText = this.makeAltText();
    this.boardEditor = this.makeBoardEditor();
    this.toolbar = new ContextToolbarPresenter(
      sceneToolbarHost(() => this.scene, () => this.host),
      this.insets,
    );
    this.stopPeek = this.makeShiftPeek();
    this.duplicates = this.makeDuplicator();
    this.clipboard = this.makeClipboard();
    this.find = this.makeFind(bridge, board);
    // The toolbar forgets an edit's caret once the edit ends.
    this.internalEdits.subscribe(() => {
      if (this.internalEdits.current() === null) this.toolbar.editing(null);
    });
  }
}
