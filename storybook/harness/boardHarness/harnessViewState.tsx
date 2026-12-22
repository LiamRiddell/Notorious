/// <reference lib="dom" />
/**
 * @module
 *
 * The harness's reading of the page: the theme token, the board's bounds on screen and the state it publishes for play functions.
 */
import {
  BoardScene,
  drawingOf,
  FOLDED_STRIP_HEIGHT,
  pageContrast,
  pageSceneTheme,
  type Rect,
  type SceneBlock,
  type SceneLock,
  type SceneTheme,
} from "@notorious/canvas";
import { blockDefinition } from "@notorious/model/blocks";
import { heldChanges } from "../../../packages/app/src/heldBlocks.ts";
import { imageSourceOf } from "../../../packages/app/src/boardClipboard.ts";
import { KitCardLayer } from "../../../packages/app/src/kitCards/kitCardLayer.tsx";
import type { EditController } from "../../../packages/app/src/editing/editController/editController.ts";
import { selectionMenuLabels } from "../boardKinds/harnessMenusAndLinks.tsx";
import { HarnessChrome } from "../harnessChrome.ts";
import { FakeBoard } from "../fakeBoard/fakeBoard.ts";
import type { KindInstances } from "../../../packages/app/src/blocks/kindInstances.ts";
import { FakeVault } from "../fakeVault.ts";
import { HARNESS_MARKER, type HarnessState } from "../harnessState.ts";
import { DRAW_LOG } from "../drawLog.ts";
import { agentHolds } from "../harnessAgents.ts";
import { NO_SOLVING, SolveStandIn } from "../solveStandIn.ts";
import { pointWithRoom } from "../emptyPoint.ts";
import { middleLayoutOf, middleLiftOf, middleLookOf } from "../middleDrawing.ts";
import { gripRect, rectOnScreen, screenCenter } from "../screenGeometry.ts";
import { sceneSetters } from "../sceneSetters.ts";
import { type BoardHarnessProps, OTHER_SESSION, OWN_SESSION } from "./harnessProps.ts";

/**
 * Reads a design token from the page's root, as the app's board controller does.
 */
function readToken(token: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(token);
}

/**
 * The scene's theme for the harness: the page's tokens, for the contrast the story asks for or
 * the page's own (#230).
 */
export function harnessTheme(props: Pick<BoardHarnessProps, "contrast">): SceneTheme {
  return pageSceneTheme(readToken, props.contrast ?? pageContrast());
}

/**
 * A block's own rectangle as the scene hits and outlines it: the card layer's height when it
 * reported one, and a collapsed card's header.
 */
function boundsOf(
  block: SceneBlock,
  heights: ReadonlyMap<string, DrawnSize>,
): Rect {
  const drawn = heights.get(block.id);
  // A note is drawn at its stored height or its content's, whichever is larger (ADR-0087).
  const atLeast = !block.collapsed &&
    blockDefinition(block.kind)?.resize === "grows-with-content";
  const h = atLeast
    ? Math.max(block.h, drawn?.h ?? 0)
    : drawn?.h ?? (block.collapsed ? FOLDED_STRIP_HEIGHT : block.h);
  return { x: block.x, y: block.y, w: drawn?.w ?? block.w, h };
}

/**
 * The size the card layer drew a card at: its height, and its width for a card as wide as its
 * text (an auto-width text block, #171).
 */
export interface DrawnSize {
  readonly h: number;
  readonly w?: number;
}

/**
 * Where a press takes a block: its rectangle with its kind's grip around it (a frame's name
 * band above it), read from the same drawing the scene hit tests with.
 */
function drawnRect(
  block: SceneBlock,
  heights: ReadonlyMap<string, DrawnSize>,
  zoom: number,
): Rect {
  return gripRect(boundsOf(block, heights), drawingOf(block.kind).grip, zoom);
}

/**
 * The state the harness publishes for one mounted scene.
 */
export function harnessState(
  scene: BoardScene,
  fake: FakeBoard,
  instances: KindInstances,
  edits: EditController,
  layer: KitCardLayer,
  heights: ReadonlyMap<string, DrawnSize>,
  canvas: HTMLCanvasElement,
  chrome: HarnessChrome,
  vault: FakeVault,
  solving: SolveStandIn | null,
): Omit<HarnessState, "run" | "addPointedTable" | "contentPending"> {
  // The locks the harness last set, to tell which blocks a new set changes.
  let held: readonly SceneLock[] = [];
  const lockBy: HarnessState["lockBy"] = (id, name = "Sam", kind) => {
    const holder = { session: OTHER_SESSION, name, ...(kind === undefined ? {} : { kind }) };
    const locks = id === null ? [] : [{ block: id, holder }];
    // As the board controller does: the toolbar and an open menu hear of a selected block
    // taken or let go of at once.
    const changed = heldChanges(held, locks);
    held = locks;
    fake.holders.clear();
    for (const lock of locks) fake.holders.set(lock.block, lock.holder.name);
    scene.setLocks(locks, OWN_SESSION);
    instances.locksChanged(changed);
  };
  // A break request from the edit controller lifts the lock the way the board does.
  fake.onBreak = () => lockBy(null);
  return {
    scene: () => scene,
    toolbar: () => chrome.toolbar(),
    toolbarRenders: () => chrome.renders,
    toolbarRenderMs: () => chrome.renderMs,
    menuOpen: () => chrome.menu.current() !== null,
    edit: () => {
      const open = edits.current();
      return { phase: edits.phase, block: open?.session.target.id ?? null };
    },
    settled: () => edits.settled(),
    editWhenItArrives: (id) => edits.enter({ item: "block", id }, { entry: "end" }),
    remote: (calls, writer) => fake.remote(calls, writer),
    lastAction: () => fake.lastAction,
    copiedImage: () => fake.copiedImage,
    copiedLink: () => fake.copiedLink,
    openedLinks: () => fake.openedLinks,
    summons: () => fake.summons,
    kinds: () => instances.mountedKinds(),
    menu: () => selectionMenuLabels(scene, instances),
    marker: HARNESS_MARKER,
    canvas,
    blocks: () => fake.blocks(),
    connectors: () => fake.connectors(),
    block: (id) => fake.block(id),
    scenePicture: (id) => scene.block(id)?.picture,
    selection: () => scene.selection,
    camera: () => scene.camera,
    tool: () => scene.tool,
    log: () => fake.log(),
    blockOnScreen: (id) => {
      const block = fake.block(id);
      return block === undefined ? undefined : screenCenter(
        scene.camera,
        drawnRect(block, heights, scene.camera.zoom),
      );
    },
    blockBounds: (id) => {
      const block = fake.block(id);
      return block === undefined ? undefined : rectOnScreen(scene.camera, boundsOf(block, heights));
    },
    emptyPoint: () =>
      pointWithRoom(
        scene.camera,
        fake.blocks().map((block) => drawnRect(block, heights, scene.camera.zoom)),
        canvas,
      ),
    kitCardsDrawn: () => layer.draws(scene.camera.zoom),
    drawOrder: () => scene.drawOrder(),
    setLayers: (layers) => fake.setLayers(layers),
    concealed: (id) => scene.concealed(id),
    highlighted: () => {
      const kept = scene.highlighted;
      return kept === null ? null : [...kept].sort();
    },
    locked: (id) => scene.locked(id),
    buriedConnectors: () => scene.buriedConnectors(),
    fitBoard: () => scene.fit(),
    setCamera: (camera) => scene.setCamera(camera),
    ...sceneSetters(scene),
    setProximityConnect: (on) => fake.setProximityConnect(on),
    drawnColorAt: (point) => scene.drawnColorAt(point),
    middleLook: (id) => middleLookOf(scene, id),
    middleLayout: (id) => middleLayoutOf(scene, id),
    middleLift: (id) => middleLiftOf(scene, id),
    reload: () => {
      // As a board loaded again after missed events: the scene takes the board whole, the
      // selection kept where its blocks still are.
      const selected = scene.selection;
      scene.load(
        vault.decorate(fake.blocks()),
        fake.connectors(),
        fake.layers(),
      );
      fake.select(selected.filter((id) => fake.block(id) !== undefined));
    },
    overlay: () => scene.overlayFrame,
    inkAlpha: () => scene.inkAlpha,
    connectorPaths: () => scene.connectorPaths,
    connectorFlow: () => scene.flow,
    connectorJumps: () => scene.jumps,
    connectorSelection: () => scene.connectorSelection,
    select: (ids) => fake.select(ids),
    setResults: (block, lines, total) => scene.setResults(block, lines, total),
    solved: () => solving?.counts ?? NO_SOLVING,
    solvedSettled: () => solving?.settled() ?? Promise.resolve(),
    boardFrames: () => scene.boardFrames,
    overlayFrames: () => scene.overlayFrames,
    overlayPaints: () => scene.overlayPaints,
    peerFrames: () => scene.peerFrames,
    sceneBlocks: () => scene.blocks().length,
    waitingTiles: () => scene.waitingTiles,
    changeLinkedBoard: (change) => vault.change(change),
    picturesPainted: () => scene.picturesPainted,
    exportedBlocks: (ids) =>
      imageSourceOf(ids, {
        drawn: scene.drawnBlocks({ concealed: true }),
        connectors: scene.connectors(),
        paths: scene.imagePaths,
        theme: scene.theme,
      }).blocks.map((block) => block.id),
    frameApplies: () => DRAW_LOG.applies,
    cardDraws: () => DRAW_LOG.cards,
    clearDrawLog: () => DRAW_LOG.clear(),
    mostLineTexts: () => scene.mostLineTexts,
    textPending: () => scene.textPending,
    peers: (peers) => scene.setPeers(peers, OWN_SESSION),
    drawnPeers: () => scene.drawnPeers,
    lockBy,
    agentsHold: (ids) => scene.setLocks(agentHolds(ids), OWN_SESSION),
  };
}
