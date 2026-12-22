/// <reference lib="dom" />
/**
 * @module
 * The harness's state as play functions and the Playwright scripts read it: the blocks the
 * fake board holds, the selection, the camera and the canvas element. The mounted harness
 * publishes it on the window under one property, `notoriousStoryHarness`, which only the
 * harness sets (so it exists only in stories), and takes it back when it unmounts. A reader
 * checks its marker before trusting it.
 */
import type {
  BoardScene,
  Camera,
  ConnectorPath,
  DrawnPeer,
  LineLayout,
  LineResult,
  NavigationMode,
  OverlayFrame,
  PaperLift,
  Point,
  Rect,
  SceneBlock,
  SceneConnector,
  ScenePeer,
  TextLook,
  Tool,
} from "@notorious/canvas";
import type { Layer } from "@notorious/model/blocks";
import type { ToolbarState } from "../../packages/app/src/contextToolbarPresenter.ts";
import type { CommandCall } from "../../packages/app/src/edits.ts";
import type { EditAction } from "../../packages/app/src/editing/editController/editTypes.ts";
import type { HarnessEvent } from "./fakeBoard/fakeBoardTypes.ts";
import type { LinkedBoardChange } from "./fakeVault.ts";
import type { CardDraw, FrameApply } from "./drawLog.ts";
import type { SolveCounts } from "./solveStandIn.ts";
import { fallbackWhenExpected, TimeoutError } from "@notorious/validation/errors";

/**
 * The window property the harness publishes its state on.
 */
export const HARNESS_PROPERTY = "notoriousStoryHarness";

/**
 * The marker a published state carries, so a stray value of the same name is never read.
 */
export const HARNESS_MARKER = "notorious-story-harness";

/**
 * What a play function can read from a mounted harness.
 */
export interface HarnessState {
  /**
   * Always HARNESS_MARKER.
   */
  readonly marker: typeof HARNESS_MARKER;
  /**
   * The scene's canvas element, where gestures are dispatched.
   */
  readonly canvas: HTMLCanvasElement;
  /**
   * The blocks as the fake board holds them, after every change it ran.
   */
  blocks(): readonly SceneBlock[];
  /**
   * One block from the fake board.
   */
  block(id: string): SceneBlock | undefined;
  /**
   * What the scene knows of block `id`'s picture, as it draws it (an image's file, a Mermaid
   * diagram's drawing): the fake board holds only the source, and the page adds the picture when
   * the scene takes the block. Undefined for a block with no picture or none on the board.
   */
  scenePicture(id: string): SceneBlock["picture"];
  /**
   * The connectors as the fake board holds them.
   */
  connectors(): readonly SceneConnector[];
  /**
   * The selection: the scene's, which the fake board's mirrors.
   */
  selection(): readonly string[];
  /**
   * The scene's camera now.
   */
  camera(): Camera;
  /**
   * The tool in use.
   */
  tool(): Tool;
  /**
   * What the scene asked of the fake board, oldest first.
   */
  log(): readonly HarnessEvent[];
  /**
   * The middle of a block on the canvas, in canvas pixels, where it is drawn now.
   */
  blockOnScreen(id: string): Point | undefined;
  /**
   * A block's own rectangle on the canvas, in canvas pixels, as the scene outlines it and puts
   * its handles on: without the band its grip adds.
   */
  blockBounds(id: string): Rect | undefined;
  /**
   * The edit's lifecycle now: its phase and the block it is on, if any.
   */
  edit(): { readonly phase: string; readonly block: string | null };
  /**
   * Resolves once every ended edit has sent what it left waiting.
   */
  settled(): Promise<void>;
  /**
   * Opens the edit of block `id` as adding a block does: at once when it is on the board, or once
   * it arrives, waiting for it meanwhile (the edit's "opening" phase); false when it cannot open.
   */
  editWhenItArrives(id: string): boolean;
  /**
   * Runs a change as someone else on the board would, under `writer`'s name (Sam when not
   * given); false when the board refused it.
   */
  remote(calls: readonly CommandCall[], writer?: string): boolean;
  /**
   * The action of the last message shown with one (Restore, Edit again), or null.
   */
  lastAction(): EditAction | null;
  /**
   * The last PNG Copy as image wrote, kept in place of the system clipboard (#197), or null.
   */
  copiedImage(): Blob | null;
  /**
   * The last link Copy link wrote (#225), kept in place of the system clipboard, or null.
   */
  copiedLink(): { readonly text: string; readonly html: string } | null;
  /**
   * The web links followed (#226) or Ctrl+clicked in a card's text (#170), oldest first, kept
   * in place of opening the browser.
   */
  openedLinks(): readonly string[];
  /**
   * How many times the person brought everyone to their view (#151), in place of presence.
   */
  summons(): number;
  /**
   * The kinds whose instances are mounted, as the selection holds them now.
   */
  kinds(): readonly string[];
  /**
   * The labels of the right-click menu for the selection now, separators left out.
   */
  menu(): readonly string[];
  /**
   * A point on the canvas that no block covers, in canvas pixels.
   */
  emptyPoint(): Point | undefined;
  /**
   * Whether the kit's cards are drawn at the zoom now (the scene draws plain cards below it).
   */
  kitCardsDrawn(): boolean;
  /**
   * The blocks in the order the scene draws and hits them, the lowest first (#187).
   */
  drawOrder(): readonly string[];
  /**
   * Gives the board new layers from the bottom up, as a layer edit from anyone would (ADR-0134).
   */
  setLayers(layers: readonly Layer[]): void;
  /**
   * Whether the scene hides a block: in a frame hiding its contents, or on a hidden layer.
   */
  concealed(id: string): boolean;
  /**
   * The blocks a tag highlight keeps whole, every other drawn faint, or null with none on (#987).
   */
  highlighted(): readonly string[] | null;
  /**
   * Whether the scene treats a block as locked: locked itself, or on a locked layer.
   */
  locked(id: string): boolean;
  /**
   * The buried connectors the scene draws among its cards below the card level (#187, ADR-0125).
   */
  buriedConnectors(): readonly string[];
  /**
   * The mounted scene, for the stories that drive what the board controller would: the chat's end
   * strip and highlight (agent chat step 3).
   */
  scene(): BoardScene;
  /**
   * Fits the whole board to the screen, as the app opens a board: what the performance probe
   * starts from, whatever the story's play function left on screen.
   */
  fitBoard(): void;
  /**
   * Shows the camera at once, as the app's view commands do: what the performance probe and the
   * plays that need a zoom set exactly use. A camera that is not finite is ignored by the scene.
   */
  setCamera(camera: Camera): void;
  /**
   * Reads every wheel as the device `mode` names, as the board screen does with the device's
   * "Mouse or trackpad" preference (boardPreferences.ts, #148), and a mouse wheel as the wheel
   * choice says: pans the board, or zooms it (#2664).
   */
  setNavigationMode(mode: NavigationMode, wheel?: "pans" | "zooms"): void;
  /**
   * Turns lining moved, resized and drawn blocks up with the others on or off, as the board screen
   * does with the device's "Align objects" preference (boardPreferences.ts).
   */
  setAlignment(enabled: boolean): void;
  /**
   * Turns Precise selection on or off, as the board screen does with the device's preference
   * (boardPreferences.ts, #2965).
   */
  setPreciseSelection(on: boolean): void;
  /**
   * Turns joining a released block to the block near it on or off, as the board screen does with
   * the device's "Connect blocks brought close" preference (boardPreferences.ts, #508).
   */
  setProximityConnect(on: boolean): void;
  /**
   * The color the board draws at a point of the canvas, in canvas pixels, as red, green, blue and
   * alpha (`BoardScene.drawnColorAt`): what a story reads to check a style is drawn. It reads the
   * board's own drawing, which is what shows below the kit's zoom (35%); from there up a block is
   * drawn by its kit card, which is DOM, and this reads nothing of it (a drawing at 100% scans empty).
   */
  drawnColorAt(point: Point): readonly [number, number, number, number];
  /**
   * The text look the kit's drawing gives block `id` in the scene's theme, in board units from the
   * block's own corner: where the board draws its title at the middle level, so a story can hold it
   * to where the kit's card draws the same words (`bodyAnatomy.ts`). Null for a block not there.
   */
  middleLook(id: string): TextLook | null;
  /**
   * Where the board draws the lines of block `id`'s body at the middle level, as it places them
   * (`lineLayout`): the top of its first line, its line height and how far in it sits, for a body
   * fitted in its box (a sticky's, a shape's). Null for a block not there or one whose look has no
   * body.
   */
  middleLayout(id: string): LineLayout | null;
  /**
   * The lift the board draws under block `id` at the middle level, in board units, or null for a
   * block that casts none or is not there: what a story holds to the shadow the kit's card casts.
   */
  middleLift(id: string): PaperLift | null;
  /**
   * Loads the scene again from the fake board, as a board reloaded after missed events, keeping
   * the selection: what a story does to check a change was stored and not only drawn.
   */
  reload(): void;
  /**
   * What the scene's overlay drew last: the selection's lines, box and handles, the hover and
   * the rest, in board units; null before the first frame.
   */
  overlay(): OverlayFrame | null;
  /**
   * The opacity of the pen's line while it is held or fading after the pen lifted (#1827), or
   * null when none is.
   */
  inkAlpha(): number | null;
  /**
   * Where each connector runs as the scene last drew it, in board units, by id (#41).
   */
  connectorPaths(): ReadonlyMap<string, ConnectorPath>;
  /**
   * How many connectors flowed in the last frame, and how many were left still for the cap.
   */
  connectorFlow(): { readonly shown: number; readonly refused: number };
  /**
   * How many line jump arcs are drawn now (#165).
   */
  connectorJumps(): number;
  /**
   * The selected connectors, the scene's (#44).
   */
  connectorSelection(): readonly string[];
  /**
   * Marks a block as held by someone else, `name`, as a lock from the core would; null takes
   * every such lock away.
   */
  lockBy(id: string | null, name?: string, kind?: "person" | "agent"): void;
  /**
   * Has one agent hold each of the blocks `ids`, each under a name of its own, as a crowd of
   * agents working on a board does (#1914); an empty list lets every hold go.
   */
  agentsHold(ids: readonly string[]): void;
  /**
   * Tells the board who else is on it and where they point, as presence from the core would
   * (#147); the harness's own session is never among them.
   */
  peers(peers: readonly ScenePeer[]): void;
  /**
   * Everyone else's cursors as the last frame drew them, by the scene or over the cards.
   */
  drawnPeers(): readonly DrawnPeer[];
  /**
   * Gives a note its Solve results and its Total, as the core's `board.results` would after
   * working out its text (#490, ADR-0165).
   */
  setResults(block: string, lines: readonly LineResult[], total?: string): void;
  /**
   * What the stand-in for the core working notes out has done (solveStandIn.ts, #1502): notes
   * sent to the real Solve Engine, answers that reached the scene, texts a newer one overtook and
   * work-outs that failed. All zero when the story does not ask for the stand-in.
   */
  solved(): SolveCounts;
  /**
   * Resolves once every note sent to the stand-in has been answered, dropped or reported.
   */
  solvedSettled(): Promise<void>;
  /**
   * Shows `ids` as the selection, as a selection from the app would.
   */
  select(ids: readonly string[]): void;
  /**
   * Runs a registered command through the page's runner, as a key, a menu row or the toolbar
   * does: a selection command selects on the board's own screen (ADR-0101).
   */
  run(name: string, input: unknown): void;
  /**
   * Adds a table over a dataset of `rows` rows and `columns` columns kept in memory, as a table
   * the page adds is (#1668); false when the board refused it.
   */
  addPointedTable(id: string, x: number, y: number, rows: number, columns: number): boolean;
  /**
   * How many frames have drawn the board itself, not only the overlay.
   */
  boardFrames(): number;
  /**
   * How many times the overlay's frame was built (#1312): frames asked for only by others' moving
   * cursors build none.
   */
  overlayFrames(): number;
  /**
   * How many times the overlay's canvas was cleared and painted again (#1312).
   */
  overlayPaints(): number;
  /**
   * How many frames drew others' cursors (#1312).
   */
  peerFrames(): number;
  /**
   * How many blocks are on the scene's board now, which a staged load (#160) fills a slice a frame.
   */
  sceneBlocks(): number;
  /**
   * The tiles standing in for the blocks that wait to load: how many blocks, and how many chunks
   * drawn.
   */
  waitingTiles(): { readonly blocks: number; readonly chunks: number };
  /**
   * The most Pixi Text objects (lines of text and their results) any frame built, which the
   * scene keeps within LINE_TEXTS_PER_FRAME however long a note is (#469).
   */
  mostLineTexts(): number;
  /**
   * Whether the last frame left text still to be built on a later frame (`BoardScene.textPending`);
   * the preview's settle waits for it to be false before a story's picture is taken.
   */
  textPending(): boolean;
  /**
   * Whether pointed blocks' content (a table's rows) is still arriving, so their cards still draw
   * skeletons; the preview's settle waits for it to be false too.
   */
  contentPending(): boolean;
  /**
   * The context toolbar now (`board.view.contextToolbar`): whether it shows, where, on which
   * side, and how long placing it has taken at most.
   */
  toolbar(): ToolbarState;
  /**
   * How many times React has drawn the context toolbar since the harness mounted.
   */
  toolbarRenders(): number;
  /**
   * How long React has spent drawing the context toolbar since the harness mounted, in
   * milliseconds (#94).
   */
  toolbarRenderMs(): number;
  /**
   * Whether a right-click menu is open.
   */
  menuOpen(): boolean;
  /**
   * Changes a board a link card points at, as another window or an agent would: renames it,
   * moves it to another project, deletes it or restores it (ADR-0072).
   */
  changeLinkedBoard(change: LinkedBoardChange): void;
  /**
   * How many board link previews the scene has painted into textures so far.
   */
  picturesPainted(): number;
  /**
   * The blocks an exported picture of `ids` paints, as the board controller gathers them (#236):
   * what their frames hold, a hidden frame's content included.
   */
  exportedBlocks(ids: readonly string[]): readonly string[];
  /**
   * Each frame's apply of others' merged changes on a batched board (#270): when it started, how
   * long it took and how many patches it merged.
   */
  frameApplies(): readonly FrameApply[];
  /**
   * Each kit card React drew, by its block's id and when.
   */
  cardDraws(): readonly CardDraw[];
  /**
   * Forgets the applies and card draws logged so far.
   */
  clearDrawLog(): void;
}

/**
 * The part of a state that publishing reads: its marker. A full HarnessState is one, and so is
 * a bare marked object, which is how a test without a page publishes one.
 */
export type MarkedState = Pick<HarnessState, "marker">;

/**
 * Publishes a state on `target` (the window) and answers a function that takes it back; it
 * takes back only its own state, so a harness mounted later is never removed by an earlier one.
 */
export function publishHarness(
  target: object,
  state: MarkedState,
): () => void {
  Object.defineProperty(target, HARNESS_PROPERTY, {
    value: state,
    configurable: true,
    enumerable: false,
    writable: false,
  });
  return () => {
    if (Reflect.get(target, HARNESS_PROPERTY) === state) {
      Reflect.deleteProperty(target, HARNESS_PROPERTY);
    }
  };
}

/**
 * The state published on `target`, or undefined when there is none or the value there is not
 * a harness's.
 */
export function readHarness(target: object): HarnessState | undefined {
  if (typeof target !== "object" || target === null) return undefined;
  if (!Object.hasOwn(target, HARNESS_PROPERTY)) return undefined;
  const value: unknown = Reflect.get(target, HARNESS_PROPERTY);
  return isHarnessState(value) ? value : undefined;
}

/**
 * Whether `value` carries the harness's marker, which only `publishHarness` puts on the
 * state it publishes.
 */
function isHarnessState(value: unknown): value is HarnessState {
  return typeof value === "object" && value !== null &&
    Reflect.get(value, "marker") === HARNESS_MARKER;
}

/**
 * The name a harness that has begun to mount marks `target` with, until it is published or fails.
 */
export const HARNESS_STARTING_PROPERTY = "notoriousStoryHarnessStarting";

/**
 * A mount under way: settled once its harness is published, or with the reason it could not be.
 */
interface Starting {
  readonly marker: typeof HARNESS_MARKER;
  readonly done: Promise<void>;
}

/**
 * Marks `target` as having a harness on its way, before the slow part of mounting (the scene's
 * renderer), and answers the function that settles the mark: with nothing once the harness is
 * published, or with the error that stopped it. A play that waits then waits for that, however
 * long a loaded machine takes to start a renderer, rather than for a fixed time.
 */
export function announceHarness(target: object): (failure?: Error) => void {
  let settle: (failure?: Error) => void = () => {};
  const done = new Promise<void>((resolve, reject) => {
    settle = (failure) => failure === undefined ? resolve() : reject(failure);
  });
  // A mount that fails with no play waiting is the story's own failure, reported where it renders;
  // `settle` rejects only with an Error, so that is all this listener takes.
  done.catch((error: unknown) => fallbackWhenExpected(error, undefined, Error));
  const mark: Starting = { marker: HARNESS_MARKER, done };
  Object.defineProperty(target, HARNESS_STARTING_PROPERTY, {
    value: mark,
    configurable: true,
    enumerable: false,
    writable: false,
  });
  return (failure) => {
    if (Reflect.get(target, HARNESS_STARTING_PROPERTY) === mark) {
      Reflect.deleteProperty(target, HARNESS_STARTING_PROPERTY);
    }
    settle(failure);
  };
}

/**
 * The mount under way on `target`, or undefined when there is none or the value there is not one.
 */
function startingOn(target: object): Starting | undefined {
  if (typeof target !== "object" || target === null) return undefined;
  if (!Object.hasOwn(target, HARNESS_STARTING_PROPERTY)) return undefined;
  const value: unknown = Reflect.get(target, HARNESS_STARTING_PROPERTY);
  if (typeof value !== "object" || value === null) return undefined;
  const done: unknown = Reflect.get(value, "done");
  return Reflect.get(value, "marker") === HARNESS_MARKER &&
      done instanceof Promise
    ? { marker: HARNESS_MARKER, done }
    : undefined;
}

/**
 * Waits for a harness to be published on `target`, looking every 16 milliseconds. While a harness
 * has announced it is mounting, the clock waits with it, however long it takes, and a mount that
 * fails refuses with its own error; with nothing announced or published for `timeoutMs`, a story
 * that renders no harness, it refuses.
 */
export async function waitForHarness(
  target: object,
  timeoutMs = 10_000,
): Promise<HarnessState> {
  const limit = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 0;
  let started = performance.now();
  let failure: unknown = undefined;
  const heard = new WeakSet<Promise<void>>();
  for (;;) {
    const state = readHarness(target);
    if (state !== undefined) return state;
    // A mount under way holds the clock, and its failure is this wait's; a mount taken down for
    // a later one is passed over as soon as the later one publishes.
    const starting = startingOn(target);
    if (starting !== undefined) {
      started = performance.now();
      if (!heard.has(starting.done)) {
        heard.add(starting.done);
        starting.done.catch((error: unknown) => {
          failure = error;
        });
      }
    }
    if (failure !== undefined) throw failure;
    if (performance.now() - started >= limit) {
      throw new TimeoutError({
        message: `no story harness appeared within ${Math.round(limit)} ms`,
      });
    }
    await new Promise((resolve) => setTimeout(resolve, 16));
  }
}
