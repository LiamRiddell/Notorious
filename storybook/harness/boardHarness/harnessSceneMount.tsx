/// <reference lib="dom" />
/**
 * @module
 *
 * Mounting the real board scene in the harness: the scene hook, the events it sends to the fake board and the load and take down of a board.
 */
import { messageText } from "../../../packages/app/src/boardMessage.ts";
import { useEffect, useState } from "react";
import { BoardScene, followContrast, type Point, type SceneEvents } from "@notorious/canvas";
import { type ConnectorAnchor } from "@notorious/model/blocks";
import { followTool } from "../../../packages/app/src/boardPort.ts";
import {
  PAGE_REGISTRY,
  PageCommands,
} from "../../../packages/app/src/pageCommands/pageCommands.ts";
import type { AltTextEdit } from "../../../packages/app/src/editing/altTextEdit.ts";
import { readOnlyWords } from "../../../packages/app/src/boardAccess.ts";
import type { TreeEntry } from "../../../packages/app/src/types.ts";
import { harnessFind } from "../findHarness.ts";
import { openStaged } from "../openingProbe.ts";
import { useAppStore } from "../../../packages/app/src/store/appStore.ts";
import { useBoardStore } from "../../../packages/app/src/store/boardStore.ts";
import { KitCardLayer } from "../../../packages/app/src/kitCards/kitCardLayer.tsx";
import { type DiagramDrawings } from "../../../packages/app/src/diagramDrawings.ts";
import type { TableCells } from "../../../packages/plugin-tables/src/tableCells.ts";
import { tableCellsFor } from "../tableCellsHarness.ts";
import { PointedDatasets } from "../pointedDatasetHarness.ts";
import { listenToLinkClicks } from "../../../packages/app/src/linkClicks.ts";
import { makeLineDrops } from "../../../packages/app/src/plugins/pageComposition.ts";
import { newItemId } from "../../../packages/app/src/edits.ts";
import type { BoardClipboard } from "../../../packages/app/src/boardClipboard.ts";
import { listenToClipboard } from "../../../packages/app/src/clipboardEvents.ts";
import { listenToHarnessDrops } from "../dropHarness.ts";
import type { EditController } from "../../../packages/app/src/editing/editController/editController.ts";
import { editingFor, kindInstancesFor, sinkWithInstances } from "../boardKinds/harnessEditing.tsx";
import { type HarnessMenus, harnessMenus } from "../boardKinds/harnessMenusAndLinks.tsx";
import { harnessPort, listenToHarnessKeys } from "../boardKinds/harnessPort.tsx";
import { harnessPresence } from "../followHarness.ts";
import { returnPlan } from "../../../packages/app/src/wayBack.ts";
import { HarnessChrome } from "../harnessChrome.ts";
import { FakeBoard } from "../fakeBoard/fakeBoard.ts";
import type { BoardComments } from "../../../packages/plugin-comments/src/boardComments.ts";
import { harnessComments } from "../harnessScenery.ts";
import type { KindInstances } from "../../../packages/app/src/blocks/kindInstances.ts";
import { FakeVault } from "../fakeVault.ts";
import type { LinkActions } from "../../../packages/app/src/boardLinkActions.ts";
import { activationAt, addedRequest } from "../../../packages/app/src/editing/entryRequests.ts";
import { announceHarness, type HarnessState, publishHarness } from "../harnessState.ts";
import { DRAW_LOG, frameBatchedSink } from "../drawLog.ts";
import { isChatOpen } from "../harnessAgents.ts";
import { SolveStandIn, solvingSink } from "../solveStandIn.ts";
import { spawnSolveWorker } from "../solveSpawn.ts";
import type { Tag } from "@notorious/protocol";
import { InvalidOperationError, UnexpectedError } from "@notorious/validation/errors";
import {
  type BoardHarnessProps,
  HARNESS_REACTOR,
  HEADER_CALLS,
  OWN_SESSION,
  READ_ONLY_VAULT,
} from "./harnessProps.ts";
import { type DrawnSize, harnessState, harnessTheme } from "./harnessViewState.tsx";

/**
 * Mounts the scene in `host` for as long as the harness is on screen: loads the board, opens
 * the camera, follows the theme, and publishes the state. Answers whether it is ready, and the
 * error that stopped it, if one did.
 */
export function useBoardScene(
  host: React.RefObject<HTMLDivElement | null>,
  props: BoardHarnessProps,
  layer: KitCardLayer,
  onZoom: (zoom: number) => void,
): {
  ready: boolean;
  failure: Error | null;
  parts: EditController | null;
  cells: TableCells | null;
  pointed: PointedDatasets | null;
  drawings: DiagramDrawings | null;
  scene: BoardScene | null;
  chrome: Mounted["chrome"] | null;
} {
  const [mounted, setMounted] = useState<Omit<Mounted, "takeDown"> | null>(
    null,
  );
  const parts = mounted?.parts ?? null;
  const ready = parts !== null;
  const [failure, setFailure] = useState<Error | null>(null);
  useEffect(() => {
    const element = host.current;
    if (element === null) return;
    let disposed = false;
    let cleanup = () => {};
    // A play waits for this mount, however long the renderer takes to start on a loaded machine.
    const settle = announceHarness(globalThis);
    // A scene that cannot start (no WebGL, a bad board) fails the story rather than hanging it.
    mountScene(element, props, layer, onZoom, () => !disposed).then((made) => {
      settle();
      if (disposed) return made.takeDown();
      cleanup = made.takeDown;
      setMounted({
        parts: made.parts,
        cells: made.cells,
        pointed: made.pointed,
        drawings: made.drawings,
        scene: made.scene,
        chrome: made.chrome,
      });
    }, (error: unknown) => {
      const failure = error instanceof Error ? error : UnexpectedError.from(error, "page");
      settle(failure);
      if (!disposed) setFailure(failure);
    });
    return () => {
      disposed = true;
      // A mount taken down before it finished is no longer one a play waits for.
      settle();
      cleanup();
      setMounted(null);
    };
  }, [host, props.board, props.camera, props.options, layer, onZoom]);
  return {
    ready,
    failure,
    parts,
    cells: mounted?.cells ?? null,
    pointed: mounted?.pointed ?? null,
    drawings: mounted?.drawings ?? null,
    scene: mounted?.scene ?? null,
    chrome: mounted?.chrome ?? null,
  };
}

/**
 * A mounted harness: the edit lifecycle, the scene, the chrome and its menus, and what takes it
 * all down.
 */
export interface Mounted {
  readonly parts: EditController;
  /**
   * The board's table cells (#1409).
   */
  readonly cells: TableCells;
  /**
   * The tables over datasets kept in memory, which a performance probe adds (#1668).
   */
  readonly pointed: PointedDatasets;
  /**
   * The drawings a Mermaid diagram's editor asks for (#1412).
   */
  readonly drawings: DiagramDrawings;
  readonly scene: BoardScene;
  readonly chrome: {
    readonly parts: HarnessChrome;
    readonly menus: HarnessMenus;
    readonly instances: KindInstances;
    readonly commands: PageCommands;
    /**
     * The board's comments, when the story has any (#208).
     */
    readonly comments: BoardComments | null;
    /**
     * The board link commands over the fake board and its vault.
     */
    readonly links: LinkActions;
    /**
     * The document id of the board the story shows, which the board picker leaves out.
     */
    readonly board: string;
    /**
     * The vault's tree now, which the board picker lists.
     */
    readonly entries: () => readonly TreeEntry[];
    /**
     * Shows a message as the board would, for a refused rail press.
     */
    readonly say: (message: string) => void;
    /**
     * Turns the device's Smart drawing preference on or off for the pen (#168).
     */
    readonly setSmartDrawing: (on: boolean) => void;
    /**
     * Opens a web link as the core would (#226): kept on the fake board and said, never opened.
     */
    readonly openLink: (href: string) => void;
    /**
     * The person's last style per kind on the fake board (#200).
     */
    readonly lastStyles: FakeBoard["lastStyles"];
    /**
     * The board's tags as the page keeps them (#231), which the tags popover lists.
     */
    readonly tags: () => readonly Tag[];
    /**
     * The image alt text edit over the fake board (#1327), which the open field reads.
     */
    readonly altText: AltTextEdit | null;
  };
  readonly takeDown: () => void;
}

/**
 * The scene's events: the fake board's answers, the kind instances told of the selection, and
 * the chrome told of the selection's place, the gestures, the camera and the tool, as the app's
 * controller tells its toolbar.
 */
function sceneEvents(
  answers: SceneEvents,
  chrome: HarnessChrome,
  instances: () => KindInstances | null,
  props: BoardHarnessProps,
  hooks: {
    readonly onZoom: (zoom: number) => void;
    readonly say: (message: string) => void;
    readonly followLink: (id: string) => void;
    /**
     * A pressed play glyph plays its embed (#182, ADR-0270).
     */
    readonly play: (id: string) => void;
    /**
     * Places the comment pins again, as the board controller does when the view or the blocks
     * as drawn move.
     */
    readonly placePins: () => void;
    /**
     * Reads where the blocks are again for the comment pins, as the board controller does when a
     * gesture draws blocks somewhere else.
     */
    readonly arrangePins: () => void;
    /**
     * The zoom the scene is heading for, once it exists (#1405).
     */
    readonly zoomTarget: () => number | undefined;
  },
): SceneEvents {
  return {
    ...answers,
    select: (ids) => {
      answers.select(ids);
      instances()?.selectionChanged();
      chrome.selected(ids);
      // As the board screen: the reader (#229) reads the selection from the board store.
      if (props.chrome === true) useBoardStore.getState().setSelection(ids);
    },
    previewed: () => hooks.arrangePins(),
    camera: (camera) => {
      answers.camera(camera);
      chrome.camera(camera);
      hooks.onZoom(camera.zoom);
      hooks.placePins();
      // As the board screen: the chrome reads the zoom level from the board store.
      // Crop mode follows the camera through the store, as on the board screen (ADR-0124).
      const store = useBoardStore.getState();
      // The scene's own target goes with the camera, as the board controller sends it (#1405).
      if (props.chrome === true || store.cropping !== null) {
        store.setCamera(camera, hooks.zoomTarget());
      }
    },
    tool: (tool, locked) => {
      answers.tool(tool, locked);
      chrome.tool(tool);
      followTool(tool, locked);
    },
    contextMenu: (screen, id, connector) => {
      answers.contextMenu(screen, id);
      if (props.contextUi === true) chrome.contextMenu(screen, id, connector);
    },
    // With the app's menus drawn, a line dropped on the empty board opens their picker (#118);
    // without them, the scene keeps it with a free end.
    ...(props.contextUi === true
      ? {
        dropLine: (
          from: string,
          fromAnchor: ConnectorAnchor,
          point: Point,
          screen: Point,
        ) => chrome.dropLine({ from, fromAnchor, point }, screen),
      }
      : {}),
    selectionFrame: (frame) => chrome.selectionFrame(frame),
    followLink: (id) => hooks.followLink(id),
    play: (id) => hooks.play(id),
    gesture: (kind) => chrome.gesture(kind),
    // A gesture refused on a read-only board says why, as the board controller does (#237).
    ...(props.readOnly === undefined ? {} : {
      refusedWrite: () =>
        hooks.say(
          readOnlyWords(props.readOnly ?? "core_disconnected", READ_ONLY_VAULT)
            .refusal,
        ),
    }),
    selectConnectors: (ids) => {
      answers.selectConnectors?.(ids);
      chrome.linesSelected();
    },
  };
}

/**
 * Makes the scene, wires it to a fake board, the kind instances and the edit controller, and
 * answers the edit controller and the function that takes it all down. The state is published
 * for the plays only while `current` says the mount is still wanted: a mount dropped before it
 * finished (a story that ended with no play, before its scene was up) never publishes, since it
 * would put its state over the next story's and take both away when it is taken down (#1403).
 */
async function mountScene(
  element: HTMLDivElement,
  props: BoardHarnessProps,
  layer: KitCardLayer,
  onZoom: (zoom: number) => void,
  current: () => boolean,
): Promise<Mounted> {
  const fake = new FakeBoard(props.board);
  const vault = new FakeVault(props.board.links);
  // The board's tags, which the blocks are drawn with as chips (#231), as the controller keeps them.
  vault.tags.set(props.board.tags ?? []);
  const chrome = new HarnessChrome(element);
  // The rail's state is the app's board store: a story starts from a fresh board's.
  useBoardStore.getState().reset();
  // A board closing leaves the tools' kept choices (the device's) alone, so a story clears them,
  // and shows the minimap, hidden by default (ADR-0462), as the budgets were taken with it.
  useBoardStore.setState({ railChoices: {}, railRecent: {}, minimapVisible: true });
  if (props.peers !== undefined) useBoardStore.getState().setPeers(props.peers);
  // The person is Sam on the harness's board, as presence would name them (#151).
  useBoardStore.getState().setOwn({
    session: OWN_SESSION,
    name: "Sam",
    kind: "person",
  });
  fake.onHistory = (depth) => useBoardStore.getState().setHistory(depth);
  // The chrome hears the board's layers and the active layer, as the board controller tells it.
  fake.onLayers = (layers, active) => useBoardStore.getState().setLayers(layers, active);
  useBoardStore.getState().setLayers(fake.layers(), fake.activeLayer);
  // The camera goes to the fake board and the chrome.
  let instances: KindInstances | null = null;
  // A pressed link badge, play glyph or header button runs its command once the page's commands
  // exist (#226, #182).
  let pageCommand: ((name: string, input: unknown) => void) | null = null;
  // The comment pins, made once the scene they sit on exists (#208).
  let comments: BoardComments | null = null;
  // The scene once it is made, which the camera's zoom target is read from.
  let made: BoardScene | null = null;
  const events = {
    ...sceneEvents(fake.events(), chrome, () => instances, props, {
      onZoom,
      say: (message) => fake.say(message),
      followLink: (id) => pageCommand?.("app.link.follow", { block: id }),
      play: (id) => pageCommand?.("app.embed.activate", { block: id }),
      placePins: () => comments?.place(),
      arrangePins: () => comments?.arrange(),
      zoomTarget: () => made?.zoomTarget,
    }),
    headerCommand: (name: string, input: unknown) => {
      HEADER_CALLS.push({ command: name, input });
      // The agent chat is the AI agent plugin's: its commands exist only while the plugin is on.
      if (!isChatOpen(name) && PAGE_REGISTRY.get(name) !== undefined) pageCommand?.(name, input);
    },
  };
  const scene = await BoardScene.create(
    element,
    events,
    harnessTheme(props),
    layer,
    props.options ?? {},
  );
  made = scene;
  scene.setSelf(HARNESS_REACTOR);
  if (props.comments !== undefined) {
    comments = harnessComments(scene, props.comments);
  }
  if (props.toolbarKeyboardOnly === true) chrome.presenter.keyboardOnly(true);
  const kinds = kindInstancesFor(scene, fake);
  instances = kinds;
  // The real Solve Engine in a worker works a note out as its text changes, and its answers reach
  // the scene as the core's `board.results` do; a story that does not ask has none (#1502).
  const solving = props.solve === true
    ? new SolveStandIn(spawnSolveWorker, {
      answer: (answer) => scene.setResults(answer.note, answer.lines, answer.total),
      report: (error) => reportError(error),
    })
    : null;
  solving?.seed(props.board.blocks);
  if (props.readOnly !== undefined) scene.setReadOnly(true);
  // A line just drawn is selected alone, as the board controller selects it (#73).
  fake.onConnected = (id) => {
    fake.select([]);
    scene.setConnectorSelection([id]);
  };
  vault.attach(scene);
  const focusElement = () => element.focus({ preventScroll: true });
  const edits = editingFor(scene, fake, kinds, focusElement, chrome.insets);
  // Tables over datasets kept in memory, drawn and edited as the page does (#1668).
  const pointed = new PointedDatasets(() => fake.blocks());
  fake.onDatasetMade = (id, value) => pointed.create(id, value);
  // A table's cells, as the board controller makes them (#1409).
  const cells = tableCellsFor(scene, fake, edits, {
    pointed,
    // The size the renderer last measured, as the page reads it: `element.clientWidth` forces a
    // layout on every camera change, which cost a zoom frame in a thousand about 25 ms (#1730).
    viewport: () => scene.viewport,
    focusBoard: focusElement,
    readOnly: props.readOnly !== undefined,
    insets: chrome.insets,
    // A press on a column's name opens the toolbar's Column menu, as in the app (#1410).
    openPopup: (popup) => chrome.presenter.requestPopup(popup),
    vault,
  });
  // The page's runner, once made: what a board link's double click and Enter run.
  let runner: PageCommands | null = null;
  const command = (name: string, input: unknown) => {
    if (isChatOpen(name)) return void HEADER_CALLS.push({ command: name, input });
    try {
      runner?.run(name, input);
    } catch (error) {
      fake.say(error instanceof Error ? error.message : String(error));
    }
  };
  // A double click on a board link opens its board, as in the app, in place of an edit.
  const editing = fake.onEdit;
  fake.onEdit = (id, request) => {
    const call = activationAt(scene.block(id), request?.caret);
    // A block's edit lets a table's selected cell go first, as the board controller does.
    if (call === null) {
      cells.release();
      editing(id, request);
    } else command(call.command, call.input);
  };
  const heights = new Map<string, DrawnSize>();
  chrome.attach({
    scene,
    select: (ids) => fake.select(ids),
    leaveEdit: () => edits.leave("press-away"),
  });
  let clipboard: BoardClipboard | null = null;
  // The plugins' parts run over this scene, and a send carrying a bring is a summons (#151).
  const following = harnessPresence(scene, element, {
    ownSession: OWN_SESSION,
    say: (message) => fake.say(message),
    select: (ids) => fake.select(ids),
    command,
    sent: (plugins) => {
      if (plugins.get("presence")?.presence?.().bring !== undefined) fake.summons += 1;
    },
  });
  const port = harnessPort(scene, fake, edits, {
    summonToolbar: () => chrome.presenter.summon(),
    plugins: following.plugins,
    clipboard: (made) => {
      clipboard = made;
    },
    canvas: () => element,
    closeMenu: () => {
      const open = chrome.menu.current() !== null;
      chrome.menu.set(null);
      return open;
    },
    openMenu: () => chrome.openMenuFromKeyboard(),
    find: harnessFind(
      scene,
      fake,
      chrome.insets,
      () => element.focus({ preventScroll: true }),
    ),
    vault,
    command,
    cells,
    insets: chrome.insets,
  });
  const commands = new PageCommands(port);
  pageCommand = (name, input) => commands.run(name, input);
  runner = commands;
  const drops = makeLineDrops({
    block: (id) => scene.block(id),
    blocks: () => scene.blocks(),
    run: (calls) => Promise.resolve(fake.run(calls)),
    endDroppedLine: () => scene.endDroppedLine(),
    select: (ids) => fake.select(ids),
    selectConnectors: (ids) => {
      scene.setConnectorSelection(ids);
      chrome.linesSelected();
    },
    editAdded: (id, kind) => {
      const request = addedRequest(kind);
      if (request !== null) edits.enter({ item: "block", id }, request);
    },
    say: (message) => fake.say(messageText(message)),
    focusBoard: () => element.focus({ preventScroll: true }),
    pick: (at, drop) => chrome.menu.set({ at, block: undefined, drop }),
    newId: (letter) => newItemId(letter),
  });
  chrome.drops = drops;
  const menus: HarnessMenus = {
    ...harnessMenus(scene, fake, kinds, edits, commands),
    menuForDrop: (drop) => drops.entries(drop),
    closeDrop: (drop) => void drops.closed(drop),
  };
  // A board the scene cannot take, or a scene with no canvas, takes the scene down again
  // before the story fails, so a failed story leaves no WebGL context behind.
  try {
    layer.onHeight = (id, height, width) => {
      heights.set(
        id,
        width === undefined ? { h: height } : { h: height, w: width },
      );
      scene.setDrawnSize(id, height, width);
    };
    // As in the board controller: once the layer has drawn a card, the scene stops drawing its
    // own copy under it, which would otherwise show through around a frame's name.
    layer.onDrawn = () => scene.redraw();
    const sink = sinkWithInstances(
      scene,
      kinds,
      () => edits,
      (blocks) => vault.decorate(blocks),
      (patch, before) => {
        // As the board controller: the toolbar reads a selected line a patch changed again.
        if (scene.connectorSelection !== before) chrome.linesSelected();
        else chrome.connectors.patched(patch);
        // The Frames panel reads its rows again, as the board screen's revision makes it.
        chrome.frames.bump();
        // The alt text field hears of its image's changes, as the board controller tells it.
        fake.altText?.patched();
        // A table's selected cell hears of its table changing or going (#1409).
        cells.patched(patch);
        port.part("presentations")?.framesChanged?.();
      },
      (tags) => vault.tags.set(tags),
    );
    DRAW_LOG.clear();
    // As the board screen: the reader (#229) reads a selection the board sets from the store too.
    const told = props.chrome === true
      ? {
        ...sink,
        setSelection: (ids: readonly string[]) => {
          sink.setSelection(ids);
          useBoardStore.getState().setSelection(ids);
        },
      }
      : sink;
    const attached = props.batched === true ? frameBatchedSink(told, scene) : told;
    fake.attach(solving === null ? attached : solvingSink(attached, solving));
    loadBoard(scene, props, vault, element);
    const canvas = element.querySelector("canvas");
    if (!(canvas instanceof HTMLCanvasElement)) {
      throw new InvalidOperationError({ message: "the scene made no canvas" });
    }
    const stopTheme = followTheme(() => scene.setTheme(harnessTheme(props)));
    const stopKeys = listenToHarnessKeys(port, commands, fake);
    // The browser's copy, cut and paste events reach the board's clipboard, as in the app.
    const stopClipboard = clipboard === null ? () => {} : listenToClipboard(clipboard);
    // Files, links and text dropped from other apps reach the board, as in the app (#195).
    const stopDrops = listenToHarnessDrops(element, scene, fake, vault, clipboard, cells);
    // Leaving the page ends an open edit and sends what was typed, as the board screen does.
    const leaving = () => {
      edits.leave("close");
      fake.altText?.leave("close");
      cells.leave("close");
    };
    addEventListener("pagehide", leaving);
    // Ctrl+click on a link follows it through the port, as on the board screen (#170).
    // Back to a view of this board returns to it, as the board screen does (#1253).
    const stopReturn = useAppStore.subscribe((state) => {
      if (state.viewReturn === null) return;
      const view = useAppStore.getState().takeViewReturn();
      if (view === null) return;
      const plan = returnPlan(view, (id) => scene.block(id) !== undefined);
      if (plan.camera !== null) scene.glideTo(plan.camera);
      if (plan.select !== null) fake.select([plan.select]);
    });
    const stopLinks = listenToLinkClicks(
      element,
      (url) => void port.openAddress(url),
    );
    const published: HarnessState = {
      ...harnessState(
        scene,
        fake,
        kinds,
        edits,
        layer,
        heights,
        canvas,
        chrome,
        vault,
        solving,
      ),
      run: (name, input) => commands.run(name, input),
      contentPending: () => pointed.content.queued() > 0,
      addPointedTable: (id, x, y, rows, columns) => {
        pointed.register(id, rows, columns);
        const block = { id, kind: "table", x, y, w: 640, h: 420, title: "Dataset" };
        const asset = "D00000000000000000000000PT";
        const added = fake.remote([
          { command: "board.block.add", input: { block: { ...block, content: { asset } } } },
        ], "Agent");
        pointed.frame(scene.camera, {
          width: element.clientWidth,
          height: element.clientHeight,
        }, scene.selection);
        return added;
      },
    };
    const unpublish = current() ? publishHarness(globalThis, published) : () => {};
    return {
      parts: edits,
      cells,
      pointed,
      drawings: vault.diagramDrawings,
      scene,
      chrome: {
        parts: chrome,
        menus,
        tags: () => vault.tags.tags,
        instances: kinds,
        commands,
        comments,
        links: port.links,
        board: vault.board,
        entries: () => vault.vault.entries,
        say: (message) => fake.say(message),
        setSmartDrawing: (on) => fake.setSmartDrawing(on),
        lastStyles: fake.lastStyles,
        altText: fake.altText,
        openLink: (href) => {
          fake.openedLinks.push(href);
          fake.say(`Opening ${href}`);
        },
      },
      takeDown: () => {
        unpublish();
        removeEventListener("pagehide", leaving);
        stopLinks();
        stopReturn();
        stopKeys();
        stopClipboard();
        stopDrops();
        stopTheme();
        chrome.close();
        edits.close();
        cells.close();
        kinds.close();
        void solving?.close();
        vault.attach(null);
        following.stop();
        takeDown(scene, fake, layer);
      },
    };
  } catch (error) {
    following.stop();
    chrome.close();
    edits.close();
    kinds.close();
    void solving?.close();
    takeDown(scene, fake, layer);
    throw error;
  }
}

/**
 * Loads the story's board into the scene with its Solve results, and opens the camera.
 */
function loadBoard(
  scene: BoardScene,
  props: BoardHarnessProps,
  vault: FakeVault,
  element: HTMLElement,
): void {
  if (props.opening === true && props.camera !== undefined) {
    // As the board controller's first load: the view known, what meets it drawn first (#160).
    const { x, y, zoom } = props.camera;
    scene.setCamera(props.camera);
    openStaged(scene, {
      blocks: vault.decorate(props.board.blocks),
      connectors: props.board.connectors,
      layers: props.board.layers,
    }, { x, y, w: element.clientWidth / zoom, h: element.clientHeight / zoom });
    for (const note of props.board.results) {
      scene.setResults(note.block, note.lines, note.total);
    }
    return;
  }
  scene.load(
    vault.decorate(props.board.blocks),
    props.board.connectors,
    props.board.layers,
  );
  for (const note of props.board.results) {
    scene.setResults(note.block, note.lines, note.total);
  }
  if (props.camera === undefined) scene.fit();
  else scene.setCamera(props.camera);
}

/**
 * Takes a scene down and unhooks the fake board and the card layer from it.
 */
function takeDown(
  scene: BoardScene,
  fake: FakeBoard,
  layer: KitCardLayer,
): void {
  fake.attach(null);
  layer.onHeight = () => {};
  layer.onDrawn = () => {};
  // As the board controller closes a board: the layer outlives it, so its cards go now (#472).
  layer.clear();
  scene.destroy();
}

/**
 * Calls `redraw` when the page's theme changes: the toolbar's `data-theme` switch, or the
 * system's theme, which the app follows.
 */
function followTheme(redraw: () => void): () => void {
  const observer = new MutationObserver(redraw);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  const scheme = matchMedia("(prefers-color-scheme: dark)");
  scheme.addEventListener("change", redraw);
  const stopContrast = followContrast(redraw);
  return () => {
    observer.disconnect();
    scheme.removeEventListener("change", redraw);
    stopContrast();
  };
}
