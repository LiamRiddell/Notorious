/**
 * @module
 *
 * The state of the board scene.
 */
import type { SceneLock, SceneOptions } from "../sceneParties.ts";
import { Application } from "pixi.js";
import {
  BLOCK_KINDS,
  type BlockDefinition,
  blockDefinition,
  type BlockStyle,
  type ConnectorPath,
} from "@notorious/model/blocks";
import type { BlockDrawing } from "../blocks/drawing.ts";
import { drawingOf } from "../blocks/registry.ts";
import { type SceneBlock } from "../blockSprite/spriteTypes.ts";
import { BlockPickUps } from "../blockPickUps.ts";
import { EraseFades } from "../eraseFades.ts";
import type { SceneEvents } from "../sceneEvents.ts";
import { type CardLayer } from "../cardLayer.ts";
import { type SceneConnector } from "../sceneConnector.ts";
import { StagedBlocks } from "../stagedBlocks.ts";
import { PictureFades } from "../pictureFades.ts";
import { WaitingTiles } from "../waitingTiles.ts";
import { type Camera, HOME_CAMERA, type Rect, visibleRect } from "../camera.ts";
import { NameLabelLayer } from "../nameLabels.ts";
import { HeaderMarkSource } from "../headerMarks.ts";
import { type NameTouch, nameTouch } from "../nameTouch.ts";
import { ConnectorLabelLayer } from "../connectorLabels.ts";
import { fontWidths } from "../fontWidths.ts";
import { motionPolicy } from "@notorious/ui/motion";
import { FlowLayer } from "../connectorFlow.ts";
import { type LiveStyle, liveStyle } from "../liveStyle.ts";
import { ConnectorLayer } from "../connectorDrawing.ts";
import { type OverlayFrame } from "../overlay/overlayTypes.ts";
import { SceneOverlay } from "../overlay/sceneOverlay.ts";
import { AgentChips } from "../agentChips.ts";
import { marksIn, overlayStyleOf } from "../overlayStyle.ts";
import { SceneInput, type Tool } from "../sceneInput.ts";
import { SelectionFrameReporter } from "../selectionReport.ts";
import { type SceneTheme } from "../sceneTheme.ts";
import {
  type OverlayPeerSelection,
  type PeerSelection,
  type PeerSelectionInput,
} from "../peerSelections.ts";
import { InkFade } from "../inkFade.ts";
import { PreviewTextures } from "../previewTextures.ts";
import { LABEL_TEXT_SIZE } from "./sceneConstants.ts";
import { BoardSceneFields } from "./sceneFields.ts";

/**
 * The second half of the board scene's fields and its constructor, with no behavior of its own.
 */
export abstract class BoardSceneState extends BoardSceneFields {
  protected abstract clippedPath(
    connector: SceneConnector,
    path: ConnectorPath,
  ): ConnectorPath | null;
  protected abstract inputHost(): ConstructorParameters<typeof SceneInput>[0];
  protected abstract landGlides(): void;
  protected abstract listenWithInertia(canvas: HTMLCanvasElement): void;
  protected abstract obstaclesNear(area: Rect, skip: readonly string[]): Rect[];
  protected abstract overlayLocks(): OverlayFrame["locks"];
  protected abstract overlayPeerSelections(view: Rect): readonly OverlayPeerSelection[];
  abstract reveal(client: Rect): void;
  protected abstract touch(id: string): void;

  protected locks: readonly SceneLock[] = [];

  /**
   * What each header says of its block besides its name: who holds it, and the find match.
   */
  protected readonly headerMarks = new HeaderMarkSource(
    () => this.locks,
    () => this.session,
    () => this.found,
  );

  /**
   * What everyone else has selected (#84), and each selection resolved against the board, kept
   * while the board, the locks and the theme stay as they were.
   */
  protected peerSelections: readonly PeerSelection[] = [];

  protected peerSelectionCache: {
    readonly version: number;
    readonly locks: readonly SceneLock[];
    readonly theme: SceneTheme;
    readonly inputs: readonly PeerSelectionInput[];
  } | null = null;

  protected session = "";

  protected internalCamera: Camera = HOME_CAMERA;

  protected internalTool: Tool = "select";

  /**
   * Whether the one-time tool in use stays after it places what it adds (#175).
   */
  protected internalToolLocked = false;

  /**
   * The style the pen's next line takes (#167): its ink, width and tool, from the choice in use.
   */
  protected inkStyle: BlockStyle = Object.freeze({});

  // The drawings the eraser has marked, faded to the dim until it is let go (#201, #1827).
  protected readonly eraseFades = new EraseFades();

  protected readonly inkFade = new InkFade();

  // Paper a drag holds rises and settles (#1820): a block that casts a lift and keeps its size.
  protected readonly pickUps = new BlockPickUps((id, place) => {
    const block = this.internalBlocks.get(id);
    return block !== undefined && this.drawings(block.kind).lift !== undefined &&
      place.w === block.w && place.h === block.h;
  }, (id) => this.touch(id));

  /**
   * The matches of the find bar and the current one (#210): they are outlined, and every other
   * block is drawn faint. Null while the bar is closed or has found nothing.
   */
  protected found: { readonly ids: ReadonlySet<string>; readonly current: string | null } | null =
    null;

  /**
   * The blocks a tag highlight keeps whole, every other drawn faint (#987); null with none.
   */
  protected internalHighlighted: ReadonlySet<string> | null = null;

  protected visible = new Set<string>();

  protected linesDirty = true;

  protected frame = 0;

  /**
   * The blocks of a board opened at a view that wait to be put on it (#160).
   */
  protected readonly staged = new StagedBlocks<SceneBlock>();

  /**
   * The pictures fading in over their placeholders (#160, ADR-0265).
   */
  protected readonly fades = new PictureFades();

  /**
   * The connector a press at a board point takes (#44): none under a card, which wins as it does
   * for every press; otherwise the nearest line within reach, or an arrowhead under the point.
   */
  protected labelWidth = (line: string, size: number = LABEL_TEXT_SIZE): number => {
    const measure = fontWidths(this.internalTheme.fontCanvas);
    let width = 0;
    for (const character of line) width += measure(character, false, size);
    return width * size;
  };

  /**
   * Whether a fade of the overlay was still under way when it was last drawn.
   */
  protected fadesMoving = false;

  /**
   * The agents' name chips (#1914): a press on one opens the agent's thread, and the keyboard
   * lists them and rings one.
   */
  readonly agentChips = new AgentChips(() => {
    const screen = this.app.screen;
    return {
      locks: this.overlayLocks(),
      peers: this.overlayPeerSelections(
        visibleRect(this.internalCamera, screen.width, screen.height),
      ),
      camera: this.internalCamera,
      screen,
      font: overlayStyleOf(this.internalTheme).font,
      ringGap: marksIn(this.internalTheme).peerRingGap,
    };
  }, () => this.schedule("overlay"));

  protected readonly app: Application;

  readonly #host: HTMLElement;

  protected readonly events: SceneEvents;

  /**
   * Where the grid's image, size and place are written, a stylesheet rule naming the host
   * (liveStyle.ts), and what was written last, and the grid's style (#149).
   */
  protected readonly grid: LiveStyle;

  /**
   * The board link previews painted so far, at most one more a frame (ADR-0072).
   */
  protected readonly pictures: PreviewTextures;

  protected readonly input: SceneInput;

  protected override readonly cards: CardLayer | null;

  protected readonly drawings: (kind: unknown) => BlockDrawing;

  protected override readonly definitions: (kind: unknown) => BlockDefinition | undefined;

  /**
   * The cursor drawn for each other person or agent, by session, with the name it shows.
   */
  protected readonly overlay: SceneOverlay;

  /**
   * The canvas the connectors draw on from the card level, over the kit's cards (ADR-0083).
   */
  protected readonly connectorLayer: ConnectorLayer;

  /**
   * The light along flowing connectors (#514, ADR-0199), a second canvas over the lines.
   */
  protected override readonly flowLayer: FlowLayer<HTMLCanvasElement>;

  /**
   * The labels on the connectors (#67), over the connectors and under the names.
   */
  protected readonly lineLabels: ConnectorLabelLayer;

  /**
   * The names drawn above blocks at one size on screen (a frame's), over the cards.
   */
  protected readonly names: NameLabelLayer;

  protected readonly nameTouch: NameTouch;

  protected readonly selectionReporter: SelectionFrameReporter;

  protected internalTheme: SceneTheme;

  /**
   * The flat tiles standing in for the blocks that wait (#160, ADR-0265).
   */
  protected readonly waiting: WaitingTiles;

  protected constructor(
    app: Application,
    host: HTMLElement,
    events: SceneEvents,
    theme: SceneTheme,
    cards: CardLayer | null,
    options: SceneOptions,
  ) {
    super();
    this.app = app;
    this.cards = cards;
    this.drawings = options.drawings ?? drawingOf;
    this.definitions = options.definitions ?? blockDefinition;
    // Every listed kind is resolved now, so the grips' reach is known before the first hit test.
    for (const kind of BLOCK_KINDS) this.moduleOf(kind);
    this.#host = host;
    this.grid = liveStyle(host);
    this.events = events;
    this.internalTheme = theme;
    this.pictures = new PreviewTextures(theme, options.painter);
    const layers = this.layers;
    this.waiting = new WaitingTiles(theme);
    layers.world.addChild(
      this.waiting.container,
      layers.frames,
      layers.cards,
      this.farTiles.container,
    );
    layers.decor.addChild(this.strokes.container, layers.liveLines, layers.ink, layers.peers);
    // Cards stack in the index's order, and the blocks being dragged rise above the rest.
    for (const layer of [layers.frames, layers.cards]) layer.sortableChildren = true;
    app.stage.addChild(layers.world, layers.decor);
    // The connectors go over the kit's cards and under the names and the overlay added after;
    // their labels go over the overlay, so a selected or hovered line's mark passes behind their
    // text as the line does (#108).
    this.connectorLayer = new ConnectorLayer(host);
    this.flowLayer = new FlowLayer<HTMLCanvasElement>(host);
    // A reader who turns reduced motion off while the board is idle gets the flow back.
    this.listening.signal.addEventListener("abort", motionPolicy.subscribe(this.onMotionChange));
    this.readMotion();
    this.names = new NameLabelLayer(host);
    this.nameTouch = nameTouch(
      this.names,
      app.canvas,
      () => this.internalCamera,
      this.listening.signal,
    );
    this.overlay = new SceneOverlay(host);
    this.lineLabels = new ConnectorLabelLayer(host);
    this.lineLabels.setTheme(theme);
    this.routes.avoidWith((area, skip) => this.obstaclesNear(area, skip));
    this.routes.clipWith((connector, path) => this.clippedPath(connector, path));
    this.selectionReporter = new SelectionFrameReporter((frame) => events.selectionFrame(frame));
    this.input = new SceneInput(this.inputHost());
    this.#listenToPresses(app);
  }

  /**
   * Listens for the presses and the keyboard that touch the whole scene.
   */
  #listenToPresses(app: Application): void {
    // A press lands every glide first, so what it hits is drawn where the board has it (#510).
    app.canvas.addEventListener("pointerdown", () => {
      this.landGlides();
      this.peek.close();
    }, {
      capture: true,
      signal: this.listening.signal,
    });
    this.listenWithInertia(app.canvas);
    // The on-screen keyboard opening or closing during an edit keeps its caret in view (#233).
    globalThis.visualViewport?.addEventListener("resize", () => {
      if (this.internalEditing !== null && this.revealed !== null) this.reveal(this.revealed);
    }, { signal: this.listening.signal });
  }
}
