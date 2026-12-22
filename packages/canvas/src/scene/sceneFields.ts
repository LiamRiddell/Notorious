/**
 * @module
 *
 * The first half of the board scene's fields.
 */
import type { KindModule, Reach } from "../sceneParties.ts";
import { Container, Graphics } from "pixi.js";
import {
  type BlockDefinition,
  type BlockStyle,
  CONNECTOR_WIDTH,
  type ConnectorPath,
  DEFAULT_CAPS,
  DEFAULT_PREVIEW_STYLE,
  drawnWidth,
  erasable,
  type PathCaps,
  type ResolvedConnectorStyle,
} from "@notorious/model/blocks";
import { type DrawingsSource } from "../drawingsNear.ts";
import { OutlineRings } from "../outlineRing.ts";
import { type BlockRules } from "../blocks/rules.ts";
import { BlockMarks } from "../blockMarks.ts";
import { BlockSprite } from "../blockSprite/blockSprite.ts";
import { type LineWindow, type SceneBlock } from "../blockSprite/spriteTypes.ts";
import { ArrivalPeek, PAGE_PEEK_TIMERS, PeekIntent } from "../peekIntent.ts";
import { CardFolds } from "../cardFolds.ts";
import { BlockEnters } from "../blockEnters.ts";
import { BlockGlides } from "../blockGlides.ts";
import { ContentGhosts } from "../contentGhosts.ts";
import { DepartedBlocks } from "../departedBlocks.ts";
import { type CardLayer, type DrawnCard, type DrawnLine } from "../cardLayer.ts";
import { BuriedStrokes } from "../buriedStrokes.ts";
import { type BurialSource, LineBurial } from "../lineBurial.ts";
import { type SceneConnector } from "../sceneConnector.ts";
import type { LineResult } from "../noteLayout.ts";
import { type Camera, type Rect } from "../camera.ts";
import { type Flight, type ZoomMotion } from "../cameraMotion.ts";
import { LabeledBlocks } from "../labeledBlocks.ts";
import { BodyMemory } from "../headerBodies.ts";
import { hiddenAtRest, NameShowing } from "../restingHeaders.ts";
import { type LabelMove } from "../connectorLabels.ts";
import { ConnectorJumps } from "../connectorJumps.ts";
import { ChatSeams } from "../chatSeams.ts";
import { CrossedHighlight } from "../crossedHighlight.ts";
import { LinkFlash } from "../linkFlash.ts";
import { FlowLayer, FlowRoster } from "../connectorFlow.ts";
import { ConnectorRoutes } from "../connectorRoutes.ts";
import { ConnectorStrokes } from "../connectorStrokes.ts";
import { FrameSlice } from "../frameSlice.ts";
import { OwedLines } from "../owedLines.ts";
import { RectGrid } from "../rectGrid.ts";
import { SelectionSummaries } from "../selectionSummary.ts";
import { type FarBlock, type FarSource, FarTiles } from "../farTiles.ts";
import { noGridWritten } from "../gridWriter.ts";
import { BlockFolds } from "../blockFolds.ts";
import { type ReactionHover } from "../reactionPills.ts";
import type { Reactor } from "@notorious/model/blocks";
import { UnseenChanges } from "../unseenChanges.ts";
import { SceneLayers } from "../sceneLayers.ts";
import { type BendPreview } from "../bendInput.ts";
import { type OverlayFrame } from "../overlay/overlayTypes.ts";
import { type SceneMotion, sceneMotion } from "../canvasMotion.ts";
import { OverlayFades } from "../overlayFades.ts";
import { type FileDrop } from "../fileDrop.ts";
import { PanInertia } from "../panInertia.ts";
import {
  type Decorations,
  type LinePreview,
  NO_DECORATIONS,
  type PointerKind,
  type PreviewPlace,
  type ReconnectPreview,
} from "../sceneInput.ts";
import { type SceneTheme } from "../sceneTheme.ts";
import { PeerCursors } from "../peerCursors.ts";
import { type GridStyle } from "../gridBackground.ts";
import { SpatialIndex } from "../spatialIndex.ts";
import { StyleInterner } from "../styleInterning.ts";
import { FrameDue, type FramePart } from "../frameDue.ts";
import { FORM_SLICE_MS, ROUTE_SLICE_MS } from "./sceneConstants.ts";

/**
 * The first half of the board scene's fields: its state, with no behavior of its own.
 */
export abstract class BoardSceneFields {
  protected abstract readonly cards: CardLayer | null;
  protected abstract readonly definitions: (kind: unknown) => BlockDefinition | undefined;
  protected abstract drawnRect(id: string): Rect | undefined;
  protected abstract farBlock(id: string): FarBlock | null;
  protected abstract flowColor(): string;
  protected abstract readonly flowLayer: FlowLayer<HTMLCanvasElement>;
  protected abstract lineStyleById(id: string | undefined): ResolvedConnectorStyle;
  protected abstract moduleOf(kind: string): KindModule;
  protected abstract movingFar(): readonly FarBlock[];
  protected abstract openPeek(id: string): void;
  protected abstract readMotion(): void;
  protected abstract rulesOf(id: string): BlockRules | undefined;
  protected abstract schedule(part?: FramePart): void;

  protected readonly index = new SpatialIndex((id) => this.internalChat.blockChanged(id));

  protected readonly rings = new OutlineRings();

  /**
   * What the eraser asks of the scene (`drawingsNear`).
   */
  protected readonly erasing: DrawingsSource = {
    query: (area) => this.index.query(area),
    block: (id) => this.internalBlocks.get(id),
    concealed: (id) => this.internalConcealed.has(id),
    erasable: (kind) => erasable(this.definitions(kind)),
    drawing: (kind) => this.moduleOf(kind).drawing,
    rect: (id) => this.drawnRect(id),
  };

  protected readonly internalBlocks = new Map<string, SceneBlock>();

  /**
   * The connectors, which connectors end on each block, and where each runs (#52).
   */
  protected readonly routes = new ConnectorRoutes<SceneConnector>();

  /**
   * The blocks and connectors that changed outside a gesture since the connectors were last
   * worked out (a patch, a measured height), whose connectors alone are worked out again (#159).
   */
  protected readonly linesBlocks = new Set<string>();

  protected readonly linesConnectors = new Set<string>();

  /**
   * The one source each connector's route is checked against, filled again for each connector.
   */
  protected readonly routeScratch: {
    connector: object;
    readonly from: { block: object; w: number | undefined; h: number | undefined };
    readonly to: { block: object; w: number | undefined; h: number | undefined };
  } = {
    connector: {},
    from: { block: {}, w: undefined, h: undefined },
    to: { block: {}, w: undefined, h: undefined },
  };

  /**
   * The connectors no gesture moves, drawn by Pixi a square of the board at a time (#159).
   */
  protected readonly strokes = new ConnectorStrokes();

  /**
   * The rectangle each connector's path covers, in a grid (#42), so a frame on the canvas over
   * the kit's cards draws only the connectors on screen without a walk over every one.
   */
  protected readonly lineGrid = new RectGrid();

  /**
   * The widest line any connector is drawn with, in board units: the bound a hover asks the
   * grid within (#1106). It only grows between full routes, which work it out again.
   */
  protected widestLine = 0;

  /**
   * The connectors that jump over the lines below them (#165, ADR-0224), and the arcs worked out.
   */
  protected readonly jumpers = new Set<string>();

  protected readonly internalJumps = new ConnectorJumps();

  /**
   * The board far out, a few Graphics a square of the board (#159), whether the scene draws it
   * so now, and the board's version its squares were last checked at.
   */
  protected readonly farTiles = new FarTiles();

  protected readonly gridWritten = noGridWritten();

  protected internalGridStyle: GridStyle = "dots";

  /**
   * The kind of pointer the board was last used with: a finger's hit tests reach TOUCH_REACH
   * pixels for handles, dots, lines and their ends (#233).
   */
  protected internalPointerKind: PointerKind = "mouse";

  /**
   * Whether the system forces its colors, read live, when the grid is drawn in gray text.
   */
  protected readonly forcedColors = globalThis.matchMedia?.("(forced-colors: active)") ?? null;

  protected readonly moreContrast = globalThis.matchMedia?.("(prefers-contrast: more)") ?? null;

  protected farMode = false;

  /**
   * The blocks that changed since the squares were last shown: moved, restyled, measured,
   * removed, or edited.
   */
  protected readonly farTouched = new Set<string>();

  // Whether a square in view was left to draw on a later frame.
  protected farOwed = false;

  protected readonly farSource: FarSource = {
    blocksIn: (area) => this.index.query(area),
    farBlock: (id) =>
      this.preview?.has(id) === true || this.pending.has(id) ? null : this.farBlock(id),
    moving: () => this.movingFar(),
  };

  protected readonly results = new Map<string, readonly LineResult[]>();

  /**
   * Each note's Total as its Solve worker worked it out (ADR-0165), for the notes that have one.
   */
  protected readonly totals = new Map<string, string>();

  protected readonly sprites = new Map<string, BlockSprite>();

  protected readonly dirty = new Set<string>();

  /**
   * Two render groups moved by the camera: the blocks, and what is drawn over them every frame
   * (connectors, the selection, locks and cursors). A render group is moved on the GPU, and
   * redrawing the decorations rebuilds only their own small batch, never the blocks'.
   */
  protected readonly layers = {
    world: new Container({ isRenderGroup: true }),
    decor: new Container({ isRenderGroup: true }),
    frames: new Container(),
    liveLines: new Graphics(),
    ink: new Graphics(),
    cards: new Container(),
    peers: new Container(),
  };

  /**
   * Which connectors a card stacked above them covers (#187, ADR-0125), read from the index; the
   * buried ones drawn among the cards' sprites below the card level, and which those are now.
   */
  protected readonly burial = new LineBurial();

  /**
   * Everyone else's cursors, smoothed between the points presence brings (#621); a frame they ask
   * for draws them alone (#1312).
   */
  protected readonly peerCursors = new PeerCursors(this.layers.peers, () => this.schedule("peers"));

  protected readonly burialSource: BurialSource = {
    cardsIn: (area) => this.index.query(area),
    card: (id) => this.index.card(id),
  };

  protected readonly buriedStrokes = new BuriedStrokes(this.layers.cards);

  protected readonly between = new Set<string>();

  /**
   * Whether the connectors drawn among the cards were chosen far out, where none is.
   */
  protected betweenFar = false;

  /**
   * The connectors not yet looked at for burial since the last full choice: those off screen then
   * (#1103).
   */
  protected readonly unchecked = new Set<string>();

  /**
   * The connectors whose paths still have the width of an earlier zoom step: a step works out the
   * ones near the screen and the rest wait here (#1103). They are worked out when they come near the
   * screen, or in the spare time of a frame.
   */
  protected readonly widthOwed = new OwedLines();

  protected readonly routeSlice = new FrameSlice(ROUTE_SLICE_MS);

  /**
   * The buried connectors handed to the card layer last frame, by id, reused while unchanged.
   */
  protected handedLines = new Map<string, DrawnLine>();

  /**
   * The path each handed line was traced from, so an unchanged path is not traced again.
   */
  protected readonly linesDrawnFrom = new WeakMap<
    DrawnLine,
    {
      readonly path: ConnectorPath;
      readonly style: ResolvedConnectorStyle;
      readonly theme: SceneTheme;
    }
  >();

  /**
   * Each kind name met so far, resolved once to its drawing and rules: a block coming into
   * view, a hit test or a gesture reads this map, never the registries.
   */
  protected readonly modulesByKind = new Map<string, KindModule>();

  /**
   * The furthest a grip of any kind met so far reaches past its block, for hit tests.
   */
  protected readonly reach: Reach = { above: 0, below: 0, left: 0, right: 0 };

  /**
   * The cards handed to the card layer last, in stacking order, and the version they were
   * made at, so a pan inside the culled area hands them over again without sorting.
   */
  protected handedList: {
    readonly version: number;
    readonly cards: readonly DrawnCard[];
    /**
     * Each card's id and where it stacks, in the same order: what a buried connector handed to
     * the layer is placed above (ADR-0125).
     */
    readonly ids: readonly string[];
    readonly stacks: readonly number[];
  } | null = null;

  /**
   * The heights the card layer drew cards at, which is where they are hit.
   */
  protected readonly measured = new Map<string, number>();

  /**
   * The widths the card layer drew cards at, for a card as wide as its text (an auto-width text
   * block, ADR-0079), which is where they are hit.
   */
  protected readonly measuredWidths = new Map<string, number>();

  protected cardsShown = false;

  /**
   * The cards handed to the card layer last frame, reused while unchanged.
   */
  protected handed = new Map<string, DrawnCard>();

  /**
   * The camera last told to the app, which hears of it at most once a frame.
   */
  protected toldCamera: Camera | null = null;

  /**
   * The preview and the places waiting for the core when the app was last told of them.
   */
  protected toldPreview: { preview: unknown; pending: number } = { preview: null, pending: 0 };

  /**
   * Whether a card was drawn at a new height since the app was last told.
   */
  protected heightsChanged = false;

  /**
   * The connectors whose style sets a flow, by id, and how many of them flowed in the last frame
   * and were left still for the cap.
   */
  protected readonly flowing = new FlowRoster();

  protected readonly flowSize = { width: 0, height: 0, resolution: 1 };

  protected readonly flowView: { x: number; y: number; w: number; h: number } = {
    x: 0,
    y: 0,
    w: 0,
    h: 0,
  };

  protected flowTint = { number: -1, css: "" };

  protected readonly onMotionChange = () => {
    this.readMotion();
    this.schedule("overlay");
  };

  /**
   * The clock and zoom of the frame being drawn, which `#flowOne` reads, so it is made once.
   */
  protected flowTime = 0;

  protected flowZoom = 1;

  protected readonly flowOne = (id: string) => {
    const path = this.routes.paths.get(id);
    // A line a card covers is drawn between the cards (ADR-0125); its light would show over the
    // card, so it stays still.
    if (path === undefined || this.handedLines.has(id)) return;
    const style = this.lineStyleById(id);
    this.flowLayer.line(
      path,
      style,
      drawnWidth(style.width, this.flowZoom),
      this.flowColor(),
      this.flowTime,
    );
  };

  /**
   * The motion the frame loop runs on, from the motion policy (ADR-0412), worked out on start and
   * when the policy changes, never per frame (#1724).
   */
  protected canvasMotion: SceneMotion = sceneMotion();

  /**
   * The overlay's fades: the hover line, the selection appearing, the handle growing, the guides.
   */
  protected readonly overlayFades = new OverlayFades();

  /**
   * Pan inertia (#1728): the drag's last moves and the throw under way.
   */
  protected readonly inertia = new PanInertia();

  /**
   * The label being dragged along its line, or let go and waiting for the board (#108).
   */
  protected labelMove: LabelMove | null = null;

  /**
   * Where each connector runs as last drawn, by id, and the one the connector tool draws, in
   * board units: what both connector layers draw and what tests read.
   */
  protected previewPath: ConnectorPath | null = null;

  /**
   * The connectors a gesture is moving last frame, drawn on their own layer so the rest are not
   * drawn again each frame (#52), and whether that layer drew anything.
   */
  protected live: ReadonlySet<string> = new Set();

  protected liveDrawn = false;

  /**
   * Where the blocks a gesture or a patch moved were drawn last frame (#522), so a line that went
   * around a block is worked out again when the block leaves its search area.
   */
  protected movedAreas: readonly Rect[] = [];

  /**
   * Whether more avoiding lines were near a moved block than a gesture's frame works out again.
   */
  protected avoidOwed = false;

  /**
   * The zoom the connectors' width was last worked out for (`lineZoom`), and whether they were
   * drawn over the kit's cards, so a pan redraws neither and crossing the card level swaps them.
   */
  protected lineZoom = Number.NaN;

  protected linesOnCards: boolean | null = null;

  /**
   * The width the connectors were last drawn at, in board units, which a press reaches from.
   */
  protected lineWidth: number = CONNECTOR_WIDTH;

  /**
   * Each connector's style read whole, by the connector as the board holds it, so a style is read
   * once per change, not once per frame (ADR-0100).
   */
  protected lineStyles = new WeakMap<SceneConnector, ResolvedConnectorStyle>();

  /**
   * Styles shown on connectors ahead of the core (#62): an option under the pointer, or one
   * chosen and on its way. A connector's own patch, or `previewLineStyle(ids, null)`, ends it.
   */
  protected linePreviews = new Map<string, ResolvedConnectorStyle>();

  /**
   * The narrowest line on the board, in board units, which the zoom the widths are worked out at
   * follows; worked out again when a connector changes.
   */
  protected thinnest: number = CONNECTOR_WIDTH;

  protected thinnestStale = true;

  /**
   * Each group's style, by its key, as the still layer's tiles last took them.
   */
  protected groupStyles = new Map<string, ResolvedConnectorStyle>();

  /**
   * The selected connectors (#44), kept apart from the blocks, whose ids may be the same.
   */
  protected internalConnectorSelection: readonly string[] = [];

  /**
   * A connector end being dragged, drawn where the drag has it (#48); after the release, the end
   * as dropped, shown until the board's patch of the connector arrives or the change is refused.
   */
  protected reconnecting: ReconnectPreview | null = null;

  /**
   * A bend being dragged or just dropped, drawn ahead of the board until it answers (#102).
   */
  protected bending: BendPreview | null = null;

  /**
   * The blocks whose kind draws a name above them and where each sits, so a cull looks only at
   * those on screen (#1315).
   */
  protected readonly labeled = new LabeledBlocks((id) => this.rulesOf(id)?.gathers === true);

  /**
   * What the gestures draw over the board: the marquee, guides, hover and drop target.
   */
  protected decorations: Decorations = NO_DECORATIONS;

  /**
   * Where files dragged over the board from another app will land (#195), or null while none
   * are: the point under the pointer, and the frame they will go in.
   */
  protected fileDrop: FileDrop | null = null;

  protected motion: ZoomMotion | null = null;

  protected flight: Flight | null = null;

  // Blocks a link went to, ringed for a moment (#225).
  protected readonly internalFlash = new LinkFlash({
    rect: (id) => this.drawnRect(id),
    reduced: () => this.canvasMotion.reduced,
    redraw: () => this.schedule("overlay"),
    now: () => performance.now(),
  });

  // The agent chat's highlight and the renderer's resizes (agent chat step 3).
  protected readonly internalChat = new ChatSeams({
    rect: (id) => this.internalConcealed.has(id) ? undefined : this.index.rect(id),
    motion: () => this.canvasMotion,
    redraw: () => this.schedule("overlay"),
    gliding: () => this.flight !== null,
  });

  /**
   * When the last frame was drawn, for easing the camera and moving it at the edges.
   */
  protected lastFrame = 0;

  /**
   * The time this frame has for changing forms and drawing text (FORM_SLICE_MS), and whether some
   * work had to wait.
   */
  protected readonly slice = new FrameSlice(FORM_SLICE_MS);

  protected textOwed = false;

  /**
   * How many more Text objects this frame may build, the most any frame built, and the rows of
   * the board the last cull covered, whose lines are built.
   */
  protected lineBudget = 0;

  protected internalMostLineTexts = 0;

  protected lineWindow: LineWindow = { top: 0, bottom: 0 };

  /**
   * Counts every change to what is drawn, and what the last cull covered, so a pan that stays
   * inside it skips culling.
   */
  protected version = 0;

  protected culled:
    | { area: Rect; version: number; zoom: number; cards: boolean }
    | null = null;

  protected internalSnapToGrid = false;

  /**
   * Whether a moved, resized or drawn block lines up with other blocks' edges and centers, with
   * guides (Preferences, Align objects); on by default.
   */
  protected internalAlignment = true;

  protected readonly listening = new AbortController();

  protected preview: ReadonlyMap<string, PreviewPlace> | null = null;

  /**
   * Where blocks were dropped or resized, shown until the change comes back from the core.
   */
  protected readonly pending = new Map<string, PreviewPlace>();

  /**
   * The blocks a change from the board moved, drawn sliding to their new place (#510): each frame
   * of a glide writes where the block is drawn into `#pending`.
   */
  protected readonly glides = new BlockGlides();

  // The blocks new to the board, drawn entering (rule P4, `blockEnters.ts`).
  protected readonly enters = new BlockEnters();

  protected readonly ghosts = new ContentGhosts();

  // The blocks the board removed, still drawn while they fade out (#3031).
  protected readonly departed = new DepartedBlocks();

  // What a hidden frame concealed at the last sync: a show fades in only what it hid (#2478).
  protected framed = new Set<string>();

  /**
   * The cards a change from the board collapsed or expanded, drawn changing height (#771,
   * ADR-0189): each frame of a fold writes the height the card is drawn at into `#pending`.
   */
  protected readonly cardFolds = new CardFolds();

  /**
   * When the peek of a collapsed card the pointer rests on opens and closes (#771, ADR-0189), and
   * the camera it opened under: a view that moves closes it.
   */
  protected readonly peek = new PeekIntent(PAGE_PEEK_TIMERS, {
    open: (id) => this.openPeek(id),
    close: () => {
      this.peekAt = null;
      if (!this.destroyed) this.cards?.peek?.(null);
    },
  });

  protected peekAt: Camera | null = null;

  protected readonly arrival = new ArrivalPeek();

  /**
   * The collapsed cards someone else changed since the person last looked (ADR-0166): each card
   * the card layer draws carries `activity` while it is marked.
   */
  protected readonly unseen = new UnseenChanges();

  /**
   * The angle each block a turn has under way, or has released until the core confirms it, is
   * shown at (#97).
   */
  protected readonly turning = new Map<string, number>();

  /**
   * Each block shown turned by `#turning`, kept while neither it nor its angle changes, so a frame
   * that draws it again makes no new object.
   */
  protected readonly turnedBlocks = new Map<string, { from: SceneBlock; shown: SceneBlock }>();

  /**
   * The one shared object per distinct style.
   */
  protected readonly styles = new StyleInterner();

  /**
   * Styles shown ahead of the core, by block: a color tried under the pointer, or one chosen and
   * on its way. A block's own patch, or `previewStyle(ids, null)`, ends its preview.
   */
  protected readonly styled = new Map<string, BlockStyle>();

  /**
   * Each previewed block as it is shown, kept while its block and preview stay the same, so its
   * card is not drawn again every frame.
   */
  protected readonly shownStyled = new Map<
    string,
    { readonly from: SceneBlock; readonly shown: SceneBlock }
  >();

  protected previewLine: LinePreview | null = null;

  /**
   * The style the connector being drawn is shown in (#515): the one the person has chosen, or
   * the default. Held whole, with its caps, so a frame of the drag allocates nothing.
   */
  protected internalPreviewStyle: ResolvedConnectorStyle = DEFAULT_PREVIEW_STYLE;

  protected previewCaps: PathCaps = DEFAULT_CAPS;

  /**
   * The blocks the connector being drawn crosses (#519), highlighted while the drag is on.
   */
  protected readonly crossed = new CrossedHighlight();

  /**
   * The connection dot the pointer is on and when it came there, for the quick create preview
   * (#79), and the timer that draws it once GHOST_DELAY has passed.
   */
  protected dotSince: { readonly key: string; readonly at: number } | null = null;

  protected ghostTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * The copies an Alt drag would drop, where the pointer has them, or null.
   */
  protected copyPreview: readonly Rect[] | null = null;

  protected internalSelection: readonly string[] = [];

  /**
   * The selection as a set, for the checks the overlay makes every frame.
   */
  protected selected: ReadonlySet<string> = new Set();

  /**
   * What every frame and pointer move reads of the selection, kept while the board and the
   * selection stand (#1105).
   */
  protected readonly summaries = new SelectionSummaries();

  /**
   * The blocks each frame holds, by the frame's id, kept as blocks arrive, move between frames
   * and leave, so asking whether a frame is empty costs nothing.
   */
  protected readonly children = new Map<string, Set<string>>();

  /**
   * The ids of the blocks that can hold others (frames), so a drop reads the few frames and not
   * every block (#1109).
   */
  protected readonly internalFrames = new Set<string>();

  /**
   * The blocks locked in place (#136), linking somewhere (#226, #1314) and showing reactions
   * (#232, ADR-0184), kept as blocks arrive, so the badges, the pills and the gestures ask a set
   * rather than read every block.
   */
  protected readonly marks = new BlockMarks();

  /**
   * Who the viewer is on this board, which marks their own reactions; null until told.
   */
  protected self: Reactor | null = null;

  /**
   * The reaction pill the pointer rests on, whose tooltip names who reacted; null for none.
   */
  protected reactionHover: ReactionHover | null = null;

  /**
   * The frames hiding what they hold (#128), and every block inside one at any depth: a hidden
   * block is drawn by no layer, left out of the spatial index (so no press, hover, marquee or
   * snap finds it) and out of the minimap, and a connector touching only hidden blocks is not
   * drawn. Worked out again when a frame is hidden or shown, or a block changes frame.
   */
  protected readonly hiddenFrames = new Set<string>();

  /**
   * The folded blocks (#550, ADR-0139), and the blocks their folds put away: concealed like a
   * hidden frame's content, with every connector that has an end on one.
   */
  protected readonly folds = new BlockFolds();

  protected foldedAway: ReadonlySet<string> = new Set();

  /**
   * The board's layers (ADR-0134): where each block stacks, and which blocks a hidden or locked
   * layer hides or locks.
   */
  protected readonly boardLayers = new SceneLayers();

  protected readonly blockOf = (id: string): SceneBlock | undefined => this.internalBlocks.get(id);

  protected internalConcealed: ReadonlySet<string> = new Set();

  protected concealDirty = false;

  /**
   * The frames clipping what they hold at their edges (#134), and the clipping frames whose
   * contents must be put in the spatial index again because the frame moved, was resized, began
   * or stopped clipping, or changed frame: a block inside a clipping frame is indexed by the part
   * of it that shows, so a press, a hover or a marquee on the part cut off finds nothing.
   */
  protected readonly clipFrames = new Set<string>();

  protected readonly clipDirty = new Set<string>();

  /**
   * What the next frame owes (#1312): the board, or only the overlay (what the pointer hovers),
   * only others' cursors, or neither. A frame asked for by moving cursors alone leaves the overlay
   * as it was, neither built nor painted again.
   */
  protected readonly due = new FrameDue();

  /**
   * How many times the overlay's frame was built, for the story harness to read (#1312).
   */
  protected internalOverlayFrames = 0;

  /**
   * How many frames drew others' cursors, for the story harness to read (#1312).
   */
  protected internalPeerFrames = 0;

  /**
   * What the overlay drew last, for tests and the story harness to read.
   */
  protected internalOverlayFrame: OverlayFrame | null = null;

  /**
   * The selected blocks' union as the overlay last drew them, in board units, for the
   * selection's rectangle on screen.
   */
  protected selectionBounds: Rect | undefined = undefined;

  /**
   * How many frames drew the board, not only the overlay, for the story harness to read.
   */
  protected internalBoardFrames = 0;

  /**
   * The work to run at the start of the next frame (`beforeFrame`).
   */
  protected readonly internalBeforeFrame: (() => void)[] = [];

  /**
   * What the names were last highlighted for, so an unchanged selection and hover cost nothing.
   */
  protected readonly bodies = new BodyMemory(this.index, (id) => this.internalBlocks.get(id)?.kind);

  // What the names last shown say about when a change of the highlight needs them shown again.
  protected readonly showing = new NameShowing((id) => {
    const kind = this.internalBlocks.get(id)?.kind;
    return kind !== undefined && hiddenAtRest(this.moduleOf(kind).drawing.nameLabel ?? {}, false);
  });

  protected highlightedFor:
    | { selection: readonly string[]; decorations: Decorations; version: number }
    | null = null;

  /**
   * The block being edited where it sits: handed to the card layer every frame at any zoom,
   * whether or not it is on screen, and its own drawing hidden (block-modules.md, At every
   * zoom). The card handed for it last, reused while unchanged.
   */
  protected internalEditing: string | null = null;

  /**
   * The page rectangle an edit last asked to keep in view, kept in view again when the on-screen
   * keyboard changes the visible part of the page (#233).
   */
  protected revealed: Rect | null = null;

  /**
   * Whether the board can't be written now (#237): no handles, dots or rotate handle, and every
   * gesture that would change it refused.
   */
  protected internalReadOnly = false;

  protected editingCard: DrawnCard | null = null;

  protected editingHanded = false;

  /**
   * Whether the scene was destroyed, after which it schedules no frame.
   */
  protected destroyed = false;
}
