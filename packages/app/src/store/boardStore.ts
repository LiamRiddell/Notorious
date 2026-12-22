/**
 * @module
 *
 * The board store: its starting state, the recent boards and the readings of the view.
 */
import { messageText, messageTone } from "../boardMessage.ts";
import { sameDepth } from "../historyDepth.ts";
import { create } from "zustand";
import type { Camera, GridStyle } from "@notorious/canvas";
import { DEFAULT_LAYER_ID } from "@notorious/protocol";
import { readCommentView, writeCommentView } from "../commentView.ts";
import { DEFAULT_LAYERS } from "../boardLayers.ts";
import { useAppStore } from "./appStore.ts";
import type { BoardState } from "./boardStoreTypes.ts";

/**
 * The board chrome's state when a board opens.
 */
const BOARD_START = {
  sidePanel: null,
  pastIndex: null,
  tool: "select",
  toolLocked: false,
  commands: null,
  history: { undo: 0, redo: 0 },
  background: null,
  flyout: null,
  camera: null,
  zoomTarget: null,
  menu: null,
  message: null,
  messageTone: "neutral",
  messageAction: null,
  offer: null,
  linkEditing: null,
  picking: null,
  styleClipboard: null,
  presetNaming: null,
  linkAsk: null,
  trustedSites: new Set<string>(),
  notice: null,
  undo: 0,
  refusal: null,
  exporting: false,
  altTextFor: null,
  cropping: null,
  exportPicture: null,
  exportedTo: null,
  stopped: false,
  newerFormat: false,
  boardLoad: { phase: "idle" },
  boardPreview: null,
  playing: null,
  peers: [],
  own: null,
  topMiddle: [],
  selection: [],
  naming: null,
  linkPicker: null,
  // A board opened starts on Default; the panel stays as the person left it.
  layers: DEFAULT_LAYERS,
  activeLayer: DEFAULT_LAYER_ID,
  find: null,
} as const;

/**
 * The most choices a slot's Recent keeps.
 */
export const RECENT_KEPT = 6;

/**
 * A slot's Recent with `variant` used now: first, once, at most RECENT_KEPT long.
 */
export function recentWith(
  recent: Readonly<Record<string, readonly string[]>>,
  slot: string,
  variant: string,
): readonly string[] {
  const before = Object.hasOwn(recent, slot) ? recent[slot] ?? [] : [];
  return Object.freeze(
    [variant, ...before.filter((each) => each !== variant)].slice(0, RECENT_KEPT),
  );
}

/**
 * The open board's chrome, for the board screen.
 */
export const useBoardStore = create<BoardState>()((set, get) => ({
  ...BOARD_START,
  railChoices: {},
  railRecent: {},
  runner: null,
  gridVisible: true,
  gridStyle: "dots",
  minimapVisible: false,
  narrowWindow: false,
  minimapPeek: false,
  shortcutsOpen: false,
  presenting: false,
  railPinned: null,
  toolsPanelOpen: false,
  chromeHidden: false,
  layersOpen: false,
  agentsReady: false,
  commentsShown: readCommentView().shown,
  commentsResolvedShown: readCommentView().resolved,
  commentsPanelOpen: false,
  framesOpen: false,
  framesView: "list",
  setTool: (tool, locked = false) => set({ tool, toolLocked: locked }),
  setCommands: (commands) => set({ commands }),
  setHistory: (history) => set((state) => sameDepth(state.history, history) ? state : { history }),
  setBackground: (background) =>
    set((state) => state.background === background ? state : { background }),
  openFlyout: (flyout) => set({ flyout }),
  chooseVariant: (slot, variant) =>
    set((state) => ({
      railChoices: { ...state.railChoices, [slot]: variant },
      railRecent: { ...state.railRecent, [slot]: recentWith(state.railRecent, slot, variant) },
    })),
  keepRecent: (recent) => set({ railRecent: recent }),
  setGridVisible: (gridVisible) => set({ gridVisible }),
  setGridStyle: (style) =>
    set(style === "none" ? { gridVisible: false } : { gridVisible: true, gridStyle: style }),
  setMinimapVisible: (minimapVisible) => set({ minimapVisible }),
  showMinimap: (shown) =>
    set((state) => state.narrowWindow ? { minimapPeek: shown } : { minimapVisible: shown }),
  // Narrowing hides the minimap on its own; widening shows it as the preference says.
  setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
  setFind: (find) => set({ find }),
  // The Layers, Comments, Frames and side panels dock at the same edge, so opening one closes the others.
  setLayersOpen: (layersOpen) =>
    set(
      layersOpen
        ? {
          layersOpen,
          commentsPanelOpen: false,
          framesOpen: false,
          sidePanel: null,
          pastIndex: null,
        }
        : { layersOpen },
    ),
  setCommentsShown: (commentsShown) => {
    set({ commentsShown });
    writeCommentView({ shown: commentsShown, resolved: get().commentsResolvedShown });
  },
  setCommentsResolvedShown: (commentsResolvedShown) => {
    set({ commentsResolvedShown });
    writeCommentView({ shown: get().commentsShown, resolved: commentsResolvedShown });
  },
  setCommentsPanelOpen: (commentsPanelOpen) =>
    set(
      commentsPanelOpen
        ? {
          commentsPanelOpen,
          layersOpen: false,
          framesOpen: false,
          sidePanel: null,
          pastIndex: null,
        }
        : { commentsPanelOpen },
    ),
  setFramesOpen: (framesOpen) =>
    set(
      framesOpen
        ? {
          framesOpen,
          layersOpen: false,
          commentsPanelOpen: false,
          sidePanel: null,
          pastIndex: null,
        }
        : { framesOpen },
    ),
  setAgentsReady: (agentsReady) =>
    set((state) => state.agentsReady === agentsReady ? state : { agentsReady }),
  setFramesView: (framesView) => set({ framesView }),
  setSidePanel: (sidePanel) =>
    set((state) => {
      if (state.sidePanel === sidePanel) return state;
      return sidePanel === null ? { sidePanel, pastIndex: null } : {
        sidePanel,
        pastIndex: null,
        layersOpen: false,
        commentsPanelOpen: false,
        framesOpen: false,
      };
    }),
  setPastIndex: (pastIndex) => set({ pastIndex }),
  setLayers: (layers, activeLayer) => set({ layers, activeLayer }),
  setNarrowWindow: (narrowWindow) =>
    set((state) =>
      state.narrowWindow === narrowWindow ? state : { narrowWindow, minimapPeek: false }
    ),
  // The target is the board's own when it gives one, and is let go once the camera reaches it.
  setCamera: (camera, zoomTarget) =>
    set((state) => {
      const target = zoomTarget === undefined ? state.zoomTarget : validZoomTarget(zoomTarget);
      return { camera, zoomTarget: zoomReached(camera, target) ? null : target };
    }),
  setZoomTarget: (zoom) => set({ zoomTarget: validZoomTarget(zoom) }),
  openMenu: (menu) => set({ menu }),
  say: (message, action) =>
    set({
      message: message === null ? null : messageText(message),
      messageTone: message === null ? "neutral" : messageTone(message),
      messageAction: action ?? null,
    }),
  setOffer: (offer) => set({ offer }),
  setLinkEditing: (linkEditing) => set({ linkEditing }),
  setPicking: (picking) => set({ picking }),
  keepStyle: (styleClipboard) => set({ styleClipboard }),
  setPresetNaming: (presetNaming) => set({ presetNaming }),
  setLinkAsk: (linkAsk) => set({ linkAsk }),
  trustSite: (site) => set((state) => ({ trustedSites: new Set([...state.trustedSites, site]) })),
  notify: (notice, undo = 0) => set({ notice, undo: notice === null ? 0 : undo, exportedTo: null }),
  notifyExported: (notice, folder) => set({ notice, undo: 0, exportedTo: folder }),
  setStopped: (stopped) => set({ stopped }),
  setNewerFormat: (newerFormat) => set({ newerFormat }),
  setBoardLoad: (boardLoad) => set({ boardLoad }),
  setBoardPreview: (boardPreview) => set({ boardPreview }),
  setPlaying: (playing) => set({ playing }),
  refuse: (refusal) => set({ refusal }),
  setExporting: (exporting) => set({ exporting, exportPicture: null }),
  setAltTextFor: (altTextFor) => set({ altTextFor }),
  setCropping: (cropping) => set({ cropping }),
  openPictureExport: (exportPicture) => set({ exporting: true, exportPicture }),
  setPeers: (peers) => set({ peers }),
  setPresenting: (presenting) => set({ presenting }),
  setRailPinned: (railPinned) => set({ railPinned }),
  setToolsPanelOpen: (toolsPanelOpen) => set({ toolsPanelOpen }),
  setChromeHidden: (chromeHidden) => set({ chromeHidden }),
  setOwn: (own) => set({ own }),
  setTopMiddle: (owner, shown) =>
    set((state) => {
      if (state.topMiddle.includes(owner) === shown) return {};
      return {
        topMiddle: shown
          ? [...state.topMiddle, owner]
          : state.topMiddle.filter((one) => one !== owner),
      };
    }),
  setSelection: (selection) => set({ selection: [...selection] }),
  setNaming: (naming) => set({ naming }),
  openLinkPicker: (linkPicker) => set({ linkPicker }),
  setRunner: (runner) => set({ runner }),
  // The sites the person let open stay asked for the rest of the session (#226).
  reset: () => set((state) => ({ ...BOARD_START, trustedSites: state.trustedSites })),
}));

/**
 * How the grid is drawn now: its style while it shows, else none (#149).
 */
export function shownGrid(state: Pick<BoardState, "gridVisible" | "gridStyle">): GridStyle {
  return state.gridVisible ? state.gridStyle : "none";
}

/**
 * Whether the minimap is on screen: the preference in a wide window, and in a narrow one only
 * while M or its toggle shows it (#133).
 */
export function minimapShows(
  state: Pick<BoardState, "minimapVisible" | "narrowWindow" | "minimapPeek">,
): boolean {
  return state.narrowWindow ? state.minimapPeek : state.minimapVisible;
}

/**
 * A zoom target as the store keeps it: a positive finite zoom, else none.
 */
function validZoomTarget(zoom: number | null): number | null {
  return zoom !== null && Number.isFinite(zoom) && zoom > 0 ? zoom : null;
}

/**
 * Whether the camera has reached a zoom target, within 0.2%, or there is none.
 */
export function zoomReached(camera: Camera, target: number | null): boolean {
  if (target === null) return true;
  return !Number.isFinite(camera.zoom) || Math.abs(camera.zoom / target - 1) <= 0.002;
}

/**
 * Whether the board's view is not known yet: its camera has not arrived, so no zoom level or
 * minimap can be drawn as a fact (#3372).
 */
export function viewPending(state: Pick<BoardState, "camera">): boolean {
  return state.camera === null;
}

/**
 * The zoom the zoom control shows, in whole percent: where a step or a glide is heading, else
 * the camera's zoom, else 100%.
 */
export function shownPercent(state: Pick<BoardState, "camera" | "zoomTarget">): number {
  return Math.round((state.zoomTarget ?? state.camera?.zoom ?? 1) * 100);
}

/**
 * Opens the board with `document` at `blocks`, as a block link goes to them (#225): the board
 * left and its view go on the way back, with `from`, the block the link was on, to select again,
 * and the blocks are fitted, selected and ringed once the board has loaded. Answers false, opening nothing, when no board in the vault has that document
 * or nothing is shown to come back to.
 */
export function openAtBlocks(
  document: string,
  blocks: readonly string[],
  from: string | null = null,
): boolean {
  const app = useAppStore.getState();
  const left = app.board;
  const target = app.app?.entries.find((entry) =>
    entry.kind === "board" && entry.documentId === document
  );
  if (left === null || target === undefined || target.id === left.id) return false;
  const camera = useBoardStore.getState().camera;
  app.followLink(target, { entry: left.id, camera, block: from });
  useAppStore.setState({ arrival: { document, camera: null, block: null, blocks: [...blocks] } });
  return true;
}

/**
 * Remembers the view of the board shown and the block `from` a block link to blocks on this same
 * board is followed from (#1253), so Back returns to it. Answers false, adding nothing, when no
 * board is shown.
 */
export function hopOnBoard(from: string | null): boolean {
  const app = useAppStore.getState();
  const board = app.board;
  if (board === null) return false;
  return app.hop({ entry: board.id, camera: useBoardStore.getState().camera, block: from });
}
