/**
 * @module
 *
 * The shapes the board store holds: its commands, menus, history depth, runner, side panel views and its state.
 */
import type { HistoryDepth as HistoryDepthView } from "@notorious/protocol";
import type { Camera, GridStyle, LoadView, Point, Tool } from "@notorious/canvas";
import type { BoardMessage, MessageTone } from "../boardMessage.ts";
import type { PreviewView } from "../boardPreview.ts";
import { type BoardBackgroundName, type Layer } from "@notorious/protocol";
import type { MenuRow } from "../blocks/shared/contract.ts";
import type { LinkAsk } from "../blockHrefs.ts";
import type { DropperField as PickedField } from "../colorSample.ts";
import type { KeptStyle } from "../styleClipboard.ts";
import type { EditAction } from "../editing/editController/editTypes.ts";
import type { Flyout } from "../toolRail.tsx";
import type { PageCall } from "../toolSlots.ts";
import type { LineDrop } from "../plugins/linesPart.ts";
import type { FindView } from "../boardFind.ts";
import type { FollowedPeer, PresenceEntry } from "../types.ts";
import type { Cropping } from "../cropGeometry.ts";
import type { ExportPicture, FramesView } from "./appStore.ts";

/**
 * What the main menu needs of the board's command runner (pageCommands.ts).
 */
export interface BoardCommands {
  run(name: unknown, input?: unknown): void;
}

/**
 * A right-click menu, at a point, for a block or for the board.
 */
export interface Menu {
  /**
   * Where the menu opens, in the window's pixels.
   */
  readonly at: Point;
  /**
   * The block it is for (the one under the pointer, or the selection's), or undefined for the
   * board's own menu.
   */
  readonly block: string | undefined;
  /**
   * The board point it was opened at, where the board menu's Add puts a block.
   */
  readonly board?: Point;
  /**
   * Rows above the selection's own: the toolbar sections that did not fit, when More opened it.
   */
  readonly extra?: readonly MenuRow[];
  /**
   * Opened by the context toolbar's More, which says so to assistive technology while it is open.
   */
  readonly fromMore?: boolean;
  /**
   * A line dropped on the empty board, for the picker of blocks it can end on (#118).
   */
  readonly drop?: LineDrop;
}

/**
 * How many of the person's own changes to the board can be undone and redone, as the core
 * reports them after each change (#145).
 */
export type HistoryDepth = HistoryDepthView;

/**
 * The board screen's command runner, for the chrome outside the board screen (the title bar's
 * board menu): it runs a registered command on the board shown, as the rail and the keys do, and
 * says whether moved blocks snap to the grid, which the scene keeps.
 */
export interface BoardRunner {
  run(call: PageCall): void;
  readonly snapToGrid: boolean;
}

/**
 * The views of the board's side panel this screen draws (#453).
 */
export type SidePanelView = "activity" | "history";

/**
 * The open board's chrome.
 */
export interface BoardState {
  readonly tool: Tool;
  /**
   * Whether the tool in use is locked, a one-time tool kept after each placement (#175): the rail
   * draws a dot on its button.
   */
  readonly toolLocked: boolean;
  /**
   * The board's command runner while a board is on screen, so the main menu runs the board's
   * commands as its keys do; null elsewhere.
   */
  readonly commands: BoardCommands | null;
  setCommands(commands: BoardCommands | null): void;
  /**
   * The person's undo and redo depth on this board: the rail's Undo and Redo are dimmed at 0.
   */
  readonly history: HistoryDepth;
  /**
   * The board's background (#222, ADR-0254): the name of one of eleven, or null for the theme's
   * own ground. The board menu's Background color rows check it.
   */
  readonly background: BoardBackgroundName | null;
  /**
   * The tool rail's open flyout, or null.
   */
  readonly flyout: Flyout | null;
  /**
   * Each rail slot's last flyout choice, by slot id.
   */
  readonly railChoices: Readonly<Record<string, string>>;
  /**
   * Each rail slot's choices used last, newest first, by slot id: a library's Recent (#131).
   */
  readonly railRecent: Readonly<Record<string, readonly string[]>>;
  /**
   * Whether the board's grid shows (G).
   */
  readonly gridVisible: boolean;
  /**
   * The style the grid is drawn in while it shows, and which G brings back (#149).
   */
  readonly gridStyle: "dots" | "lines";
  /**
   * Whether the person keeps the minimap shown (M): this device's `minimap` preference.
   */
  readonly minimapVisible: boolean;
  /**
   * The window is narrower than 1024 pixels, where the minimap hides on its own (#133).
   */
  readonly narrowWindow: boolean;
  /**
   * The minimap shown over a narrow window by M or its toggle, until either hides it or the
   * window widens; the preference is left as it was.
   */
  readonly minimapPeek: boolean;
  /**
   * Whether the keyboard shortcuts sheet is docked at the bottom of the board (#185).
   */
  readonly shortcutsOpen: boolean;
  /**
   * Whether the frames are presented (#235): the board's screen and the title bar then hide their
   * chrome for the presentations plugin's layer, which keeps the slide itself (ADR-0396).
   */
  readonly presenting: boolean;
  /**
   * The pinned slot ids of the rail in the person's order (#207), or null until the layout is read.
   */
  readonly railPinned: readonly string[] | null;
  /**
   * Whether the More tools panel is open (#207).
   */
  readonly toolsPanelOpen: boolean;
  /**
   * Whether all chrome is hidden for a clean view (#207, Ctrl+\).
   */
  readonly chromeHidden: boolean;
  /**
   * Whether the Layers panel is docked at the right of the board (#140).
   */
  readonly layersOpen: boolean;
  /**
   * Whether the comment pins are drawn (#209, Shift+C); shown until the person hides them, for
   * them alone, and kept on this device.
   */
  readonly commentsShown: boolean;
  /**
   * Whether resolved threads are shown, on the board and in the Comments panel (#209); hidden
   * until the person shows them, and kept on this device.
   */
  readonly commentsResolvedShown: boolean;
  /**
   * Whether the Comments panel is docked at the right of the board (#209).
   */
  readonly commentsPanelOpen: boolean;
  /**
   * The find bar's view (#210), or null while the bar is closed.
   */
  readonly find: FindView | null;
  /**
   * Whether an agent or a model is set up, which is the only time Ask an agent shows anywhere.
   * The person's, not a board's: opening another board keeps it. False until the agents area
   * says otherwise, so a build with none shows no Ask an agent.
   */
  readonly agentsReady: boolean;
  /**
   * Whether the Frames panel is open at the right of the board (#104).
   */
  readonly framesOpen: boolean;
  /**
   * How the Frames panel shows its frames (#104): names only, or a picture of each over its name.
   */
  readonly framesView: FramesView;
  /**
   * Which view the board's side panel shows (#453): Activity, History, Thread (#1442), or none
   * while it is closed.
   */
  readonly sidePanel: SidePanelView | null;
  /**
   * The point of the board's history on screen read-only (#453): an index into its changes, -1
   * for before the first, or null while the board shows now.
   */
  readonly pastIndex: number | null;
  /**
   * The board's layers from the bottom up, and the id of the one the person's new blocks go on
   * (#140, ADR-0134).
   */
  readonly layers: readonly Layer[];
  readonly activeLayer: string;
  readonly camera: Camera | null;
  /**
   * The zoom a step or a glide is heading for while the camera eases there, or null: the zoom
   * control shows it at once, so repeated presses read the level they reach (#157).
   */
  readonly zoomTarget: number | null;
  readonly menu: Menu | null;
  readonly message: string | null;
  /**
   * How the message is drawn: neutral for what worked, danger for what failed.
   */
  readonly messageTone: MessageTone;
  /**
   * The message's one action (Restore, Edit again), if it offers one.
   */
  readonly messageAction: EditAction | null;
  /**
   * Another way to lay out what was just pasted (#194): a chip that never blocks, shown for a
   * while, gone with Escape or its close button.
   */
  readonly offer:
    | { readonly text: string; readonly action: EditAction; readonly seconds?: number }
    | null;
  /**
   * A line saying something went well (an export written), shown for a moment.
   */
  readonly notice: string | null;
  /**
   * How many changes the notice's Undo takes back (an import), or 0 for no Undo.
   */
  readonly undo: number;
  /**
   * A refusal that is not a failure (an import over the limit), shown for a moment.
   */
  readonly refusal: { readonly title: string; readonly description: string } | null;
  /**
   * The export dialog is open.
   */
  readonly exporting: boolean;
  /**
   * The image whose alt text field is open under the toolbar (ADR-0124), or null.
   */
  readonly altTextFor: string | null;
  /**
   * The image in crop mode and the picture it showed then (ADR-0124), or null.
   */
  readonly cropping: Cropping | null;
  /**
   * The picture the open export dialog starts on (#236): the blocks it shows and the name its
   * file starts with; null for the board's own export.
   */
  readonly exportPicture: ExportPicture | null;
  /**
   * The folder the last export wrote, while its toast is up, for Show in File Explorer.
   */
  readonly exportedTo: string | null;
  /**
   * The board stopped after failing too often, offered to reopen.
   */
  readonly stopped: boolean;
  /**
   * The core refused to open the board as one made by a newer Notorious: it shows read-only
   * and empty, saying so (#237).
   */
  readonly newerFormat: boolean;
  /**
   * How far the board's first load has come (#160): the Loading pill reads it.
   */
  readonly boardLoad: LoadView;
  /**
   * The board's cached preview picture while it opens (#160, ADR-0264), or null.
   */
  readonly boardPreview: PreviewView | null;
  /**
   * The link card that plays as embedded video (#182), or null: this window's own choice, never
   * saved, synced or offered to an agent.
   */
  readonly playing: string | null;
  readonly peers: readonly PresenceEntry[];
  /**
   * Who the person is on this board, as presence names them (#151), or null before it says:
   * the people bar's own avatar, with Bring everyone to me.
   */
  readonly own: FollowedPeer | null;
  /**
   * The plugins showing a pill at the top middle of the board now, by plugin (the presence
   * plugin's Following pill, ADR-0373), so another view there, such as the timer card, goes below.
   */
  readonly topMiddle: readonly string[];
  /**
   * The local person's selection, by id: app state, never board data. The selection's place on
   * screen is not here: it moves every frame of a pan and lives outside React
   * (`ContextToolbarPresenter`).
   */
  readonly selection: readonly string[];
  /**
   * The board shown's command runner, or null while no board is on screen.
   */
  readonly runner: BoardRunner | null;
  /**
   * The Link to field, open on these blocks with this address typed (#226), or null.
   */
  readonly linkEditing: { readonly ids: readonly string[]; readonly href: string } | null;
  /**
   * The eyedropper picking a color for these blocks' field (#220), or null when it is not.
   */
  readonly picking: { readonly ids: readonly string[]; readonly field: PickedField } | null;
  /**
   * The style Copy style kept (#127), for Paste style, or null before one is copied.
   */
  readonly styleClipboard: KeptStyle | null;
  /**
   * The style Save style as preset keeps while its name is asked for (#223), or null.
   */
  readonly presetNaming: KeptStyle | null;
  /**
   * Whether to open a link on a site not asked about yet this session (#226), or null.
   */
  readonly linkAsk: LinkAsk | null;
  /**
   * The sites the person said may open this session (#226), by their ASCII host.
   */
  readonly trustedSites: ReadonlySet<string>;
  setTool(tool: Tool, locked?: boolean): void;
  setHistory(history: HistoryDepth): void;
  setBackground(background: BoardBackgroundName | null): void;
  openFlyout(flyout: Flyout | null): void;
  chooseVariant(slot: string, variant: string): void;
  /**
   * Puts the choices kept on this device back as each slot's Recent, newest first.
   */
  keepRecent(recent: Readonly<Record<string, readonly string[]>>): void;
  setGridVisible(visible: boolean): void;
  /**
   * Draws the grid as dots or lines, or hides it, keeping the style shown last for G.
   */
  setGridStyle(style: GridStyle): void;
  setMinimapVisible(visible: boolean): void;
  /**
   * Shows or hides the minimap as M and its toggle do: the preference in a wide window, only
   * for now in a narrow one.
   */
  showMinimap(shown: boolean): void;
  setNarrowWindow(narrow: boolean): void;
  setShortcutsOpen(open: boolean): void;
  setLayersOpen(open: boolean): void;
  setCommentsShown(shown: boolean): void;
  setCommentsResolvedShown(shown: boolean): void;
  setCommentsPanelOpen(open: boolean): void;
  setFind(view: FindView | null): void;
  /**
   * Says whether an agent or a model is set up.
   */
  setAgentsReady(ready: boolean): void;
  /**
   * Opens or closes the Frames panel (#104). One panel shows at a time at the right of the
   * board, so opening it closes Layers and the side panel, and opening either closes it.
   */
  setFramesOpen(open: boolean): void;
  /**
   * Shows the Frames panel's frames as a list or as thumbnails (#104).
   */
  setFramesView(view: FramesView): void;
  /**
   * Shows `view` in the side panel, or closes the panel with null. Closing it, or switching to
   * another view, leaves any past moment being viewed.
   */
  setSidePanel(view: SidePanelView | null): void;
  /**
   * Asks for the board as it was after change `index` (-1 before the first), or for now with
   * null. The History panel does the reading.
   */
  setPastIndex(index: number | null): void;
  setLayers(layers: readonly Layer[], active: string): void;
  /**
   * Shows the camera, and the zoom the board is heading for when the board says it (#1405): a
   * target the camera has reached, or a scene that is not easing anywhere, is no target.
   */
  setCamera(camera: Camera, zoomTarget?: number): void;
  setZoomTarget(zoom: number | null): void;
  openMenu(menu: Menu | null): void;
  say(message: BoardMessage | null, action?: EditAction): void;
  /**
   * Shows another way to lay out a paste, or clears it with null.
   */
  setOffer(
    offer:
      | { readonly text: string; readonly action: EditAction; readonly seconds?: number }
      | null,
  ): void;
  setLinkEditing(editing: { readonly ids: readonly string[]; readonly href: string } | null): void;
  setPicking(
    picking: { readonly ids: readonly string[]; readonly field: PickedField } | null,
  ): void;
  keepStyle(kept: KeptStyle | null): void;
  setPresetNaming(kept: KeptStyle | null): void;
  setLinkAsk(ask: LinkAsk | null): void;
  trustSite(site: string): void;
  notify(notice: string | null, undo?: number): void;
  notifyExported(notice: string, folder: string): void;
  setStopped(stopped: boolean): void;
  setNewerFormat(newer: boolean): void;
  setBoardLoad(view: LoadView): void;
  setBoardPreview(view: PreviewView | null): void;
  setPlaying(block: string | null): void;
  refuse(refusal: { readonly title: string; readonly description: string } | null): void;
  setExporting(exporting: boolean): void;
  setAltTextFor(block: string | null): void;
  setCropping(cropping: Cropping | null): void;
  /**
   * Opens the export dialog on a PNG of `picture`'s blocks (#236).
   */
  openPictureExport(picture: ExportPicture): void;
  setPeers(peers: readonly PresenceEntry[]): void;
  setPresenting(presenting: boolean): void;
  setRailPinned(pinned: readonly string[]): void;
  setToolsPanelOpen(open: boolean): void;
  setChromeHidden(hidden: boolean): void;
  setOwn(own: FollowedPeer | null): void;
  /**
   * Says whether plugin `owner` shows a pill at the top middle of the board.
   */
  setTopMiddle(owner: string, shown: boolean): void;
  setSelection(selection: readonly string[]): void;
  /**
   * The board link card whose board's name is being typed on the card (a new sub board), or
   * null (ADR-0072).
   */
  readonly naming: string | null;
  /**
   * The board picker open to link a board or change a card's board, or null.
   */
  readonly linkPicker: LinkPick | null;
  setNaming(naming: string | null): void;
  openLinkPicker(pick: LinkPick | null): void;
  setRunner(runner: BoardRunner | null): void;
  reset(): void;
}

/**
 * What the board picker is open for: a new card at a board point (or the middle of the view
 * for none), or pointing the card `block` at another board.
 */
export type LinkPick =
  | { readonly at: Point | null }
  | { readonly block: string };
