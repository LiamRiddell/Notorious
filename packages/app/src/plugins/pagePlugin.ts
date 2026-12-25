/**
 * @module
 * What a plugin package hands the page (ADR-0364): its commands for the page's registry, the
 * handlers that run them on the board's screen, a part that lives with each open board, the views
 * drawn over the board and the panels docked at its edge, the rows it adds to the board menu, the main menu's Edit and View and the
 * people bar's menus, the panels the context toolbar opens for it, the views it draws in the board's
 * side panel (History, the history plugin's, ADR-0378), the
 * sections it draws in Settings (`settingsViews`: the sync plugin's Storage, the AI agent plugin's
 * models, ADR-0382), and the block kinds it owns. A board part hears the board's presence, snapshot, patches and the events the board does
 * not read itself, may end what it shows on Escape, may call the core for the board, may move the board's
 * camera, as the presence plugin follows a leader (ADR-0373), and reads what the board stores
 * through what the board hands it, such as the board's tags, which are the core's whether the
 * plugin that edits them is on or off (the tags plugin's seam, plugins.md). The page never imports
 * a plugin package; the app's composition (`apps/desktop/plugins/page.ts`) hands each plugin's
 * `PagePlugin` to `composePage` once, before the first draw.
 *
 * ```mermaid
 * flowchart LR
 *   PLUGIN["PagePlugin"] --> COMMANDS["commands: the page registry"]
 *   PLUGIN --> HANDLERS["handlers: PageCommands.run"]
 *   PLUGIN --> PART["boardPart: one for each open board"]
 *   PLUGIN --> VIEWS["boardViews: drawn over the board"]
 *   PLUGIN --> MENU["viewMenu: the board menu's View"]
 *   PLUGIN --> EDIT["editMenu, mainMenuView: the main menu's Edit and View"]
 *   PLUGIN --> PANELS["toolbarPanels: the context toolbar's popovers"]
 *   PLUGIN --> PEOPLE["peopleMenu: the people bar's menus"]
 *   PLUGIN --> LAYERS["boardLayers, boardPanels, presenceTrailing: on the board's surface, docked, beside presence"]
 *   PLUGIN --> SIDE["sidePanelViews: the board's side panel"]
 *   PLUGIN --> PRESENTING["presentingViews: in place of the chrome while presented"]
 *   PART -->|"presence(), hear(), changed(), cursors(), loaded(), patched(), event(), dismiss()"| CONTROLLER["BoardController"]
 *   CONTROLLER -->|"drawn(), personMoved(), moved(), pressed()"| PART
 *   PLUGIN --> KINDS["blockKinds: a drawing and a view for each kind"]
 *   PLUGIN --> NOTE["note: a note's colors, each line's end, its editor's extensions"]
 *   PLUGIN --> LINES["lines: the line's toolbar, menu, label editor and dropped line's picker"]
 * ```
 */
import type { BoardMessage } from "../boardMessage.ts";
import type { ComponentType, RefObject } from "react";
import type { Camera, HaloTone, Point, Rect, SceneBlock } from "@notorious/canvas";
import type { NuiMenuItem } from "@notorious/ui/kit";
import type { CommandPlugin } from "@notorious/commands";
import type { Schema } from "@notorious/validation";
import type { ModelPart } from "@notorious/model/plugin";
import type { PluginPart } from "@notorious/plugins";
import type {
  BoardPatchView,
  CoreMethodName,
  CoreMethodReply,
  Floating,
  PinLookup,
  PresenceTimer,
} from "@notorious/protocol";
import type { PageEvent } from "../bridge.ts";
import type { TagTarget } from "../blocks/selectionToolbar.ts";
import type { Viewport } from "../cameraKeeper.ts";
import type { CanvasInsets } from "../canvasInsets.ts";
import type { MenuEntry } from "../overlays.tsx";
import type { SettingsViews, VaultSidebarRow } from "./appViews.ts";
import type { BlockKindPart } from "./blockKindPart.ts";
import type { BoardFrames } from "./boardFrames.ts";
import type { BoardEditorPart } from "./boardEditor.ts";
import type { LinesPart } from "./linesPart.ts";
import type { BoardRecordPort } from "./boardRecordPort.ts";
import type { NotePart } from "../blocks/shared/notePart.ts";
import type { LinkActions } from "../boardLinkActions.ts";
import type { BoardPort } from "../pageCommands/pageCommandTypes.ts";
import type { StylePorts } from "../stylePanel.tsx";
import type { PageCall } from "../toolSlots.ts";
import type { BoardSnapshot, PresenceEntry } from "../types.ts";
import type { FrameRow } from "../framesList.ts";
import type { KeyPress } from "../keyboard/keyPress.ts";
import type { PluginWordsPart } from "./pluginWords.ts";
import type { ScreenFrame } from "../screenFrame.ts";
import type { WindowDockPort } from "../windowDock.ts";

/**
 * The fields of the person's presence a plugin's board part fills: the protocol names each one, so
 * the wire stays the core's (ADR-0240 for `timer`, ADR-0227 for `bring`, ADR-0237 for `floating`,
 * ADR-0238 for `chat`). A part leaves out a field it has nothing for.
 */
export interface PluginPresence {
  readonly timer?: PresenceTimer;
  /**
   * Who the person brings to their view (#184), as the protocol's `BRING`.
   */
  readonly bring?: { readonly everyone: boolean; readonly sessions: readonly string[] };
  /**
   * The session whose view the person follows (#153).
   */
  readonly follows?: string;
  /**
   * The message next to the person's cursor (#985).
   */
  readonly chat?: string;
  /**
   * The last emoji the person floated (#984).
   */
  readonly floating?: Floating;
}

/**
 * What a board part reads of a block on the board: where it is, its kind, the count a dot vote
 * left on it (ADR-0243) and the ids of the tags it carries (ADR-0123).
 */
export type BoardPartBlock = Pick<
  SceneBlock,
  "id" | "kind" | "x" | "y" | "w" | "h" | "votes" | "tags"
>;

/**
 * Where the board finds what a board part pins to: a block's rectangle as it is drawn (so a pin
 * follows a drag frame by frame), a connector's point at a fraction along it, and its two ends.
 */
export interface BoardPartLookup extends PinLookup {
  connectorEnds(id: string): { readonly from: Point; readonly to: Point } | undefined;
}

/**
 * What a board part reads of the board as it is drawn now (the comments plugin's pins, #208).
 */
export interface BoardPartScene {
  readonly camera: Camera;
  readonly viewport: { readonly width: number; readonly height: number };
  /**
   * Where a block is drawn (mid-drag too) and where a connector runs, as a pin reads them.
   */
  readonly lookup: BoardPartLookup;
  /**
   * The board rectangle on screen now, or null for a view with no size.
   */
  visible(): {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
  } | null;
  /**
   * The smallest block that holds a board point, or undefined for the empty board.
   */
  blockAt(point: Point): string | undefined;
  /**
   * A block's name as the board shows it (its title, else its first line, else its kind), or
   * undefined for a block the board does not have.
   */
  blockName(id: string): string | undefined;
}

/**
 * What a tool that only reports where it was pressed is over: the block or the connector under
 * the pointer, or neither for the empty board.
 */
export interface PressTarget {
  readonly block?: string | undefined;
  readonly connector?: string | undefined;
}

/**
 * How a part asks for the board's end strip. `owner` is set by the page, never by a part: the
 * plugin asking. One owner holds the strip at a time; another owner's `reserveEnd` and
 * `releaseEnd` are refused while it is held, and the page gives the strip back when the owner's
 * part closes or its plugin is turned off.
 */
export interface EndStripOptions {
  readonly animate?: boolean;
  readonly owner?: string;
}

/**
 * What a board part may ask of the board it lives with.
 */
export interface BoardPartHost {
  /**
   * This page's clock, in milliseconds; only differences between its readings matter.
   */
  now(): number;
  /**
   * Sends the person's presence soon, which reads every part's `presence()`.
   */
  send(): void;
  /**
   * Who the person is on the board, as presence names them.
   */
  self(): { readonly session: string; readonly name: string };
  /**
   * Who the person is on the board as their presence shows them, with their kind, or null before
   * presence says. Absent where no presence is heard.
   */
  own?(): { readonly kind: "person" | "agent"; readonly name: string } | null;
  /**
   * The board's id. Read it when it is needed, never while the part is being made.
   */
  board(): string;
  /**
   * The blocks on the board as it is drawn now; none before it is loaded.
   */
  blocks(): readonly BoardPartBlock[];
  /**
   * The ids of the blocks the person has selected.
   */
  selection(): readonly string[];
  /**
   * Says something in the board's status line.
   */
  say(message: BoardMessage): void;
  /**
   * Has the board's polite live region say `words`, for assistive technology only (#1907).
   * Absent where no live region is drawn.
   */
  announce?(words: string): void;
  /**
   * Calls a Core API method for the board, as the board's own parts do: its answer, or a
   * BridgeError when the core fails or refuses it.
   */
  call<Name extends CoreMethodName>(
    method: Name,
    params: Record<string, unknown>,
  ): Promise<CoreMethodReply<Name>>;
  /**
   * Follows a Core API topic for the board's page, as the bridge does: the listener hears its
   * snapshot, then each event after it (each one's data is the listener's to read against its
   * schema). Answers the function that stops following, or rejects with a BridgeError when the core
   * refuses the topic. The chat follows `run/<id>` with it for a reply's words and steps (ADR-0538).
   * Absent where no bridge is attached.
   */
  follow?(
    topic: string,
    listener: (event: { readonly name: string; readonly data: unknown }) => void,
  ): Promise<() => void>;
  /**
   * Draws the blocks `ids` whole and every other block faint, or everything whole with null (the
   * tags plugin's highlight, #987). Absent where the board draws no highlight.
   */
  highlight?(ids: readonly string[] | null): void;
  /**
   * Rings blocks `ids` with the chat's halo in `tone`, or with one outline of their bounds past
   * 200 of them, fading in, held and fading out (agent chat 5.27). Answers whether it was
   * accepted: ids that are not a list of ids and an unknown tone are refused, ids the board does
   * not have draw nothing, and an empty list takes the highlight away. Apart from `highlight`,
   * which fades the other blocks. Absent where nothing is drawn.
   */
  halo?(ids: readonly string[], tone: HaloTone): boolean;
  /**
   * Takes `width` pixels at the window's end for a docked column, without resizing the board
   * per frame: the card's end edge moves by clip while the camera glides to the refit view, then
   * the layout takes the width and the renderer resizes once (agent chat 7.6). `animate` false,
   * or reduced motion, does it in one frame. Answers whether it was accepted: a width that is
   * not above zero, a board that is closing and one not yet drawn are refused. A second call
   * hurries the first to its end state. Absent where nothing is drawn.
   */
  reserveEnd?(width: number, options?: EndStripOptions): boolean;
  /**
   * Gives the end strip back: the renderer resizes once and the camera eases back to the view
   * remembered at docking, or keeps the person's view when they moved it meanwhile. Answers
   * whether it was accepted. Absent where nothing is drawn.
   */
  releaseEnd?(options?: EndStripOptions): boolean;
  /**
   * The board's camera now, or null before the board is drawn.
   */
  camera(): Camera | null;
  /**
   * The size of the board's window, in screen pixels.
   */
  viewport(): Viewport;
  /**
   * Eases the board's camera to `camera` over `duration` milliseconds, or jumps with reduced
   * motion (ADR-0373).
   */
  glide(camera: Camera, duration: number): void;
  /**
   * Where block `id` is drawn, or undefined for one the board does not draw.
   */
  blockRect(id: string): Rect | undefined;
  /**
   * Where the person points on the board, in board units, or null while they point elsewhere.
   */
  pointer(): Point | null;
  /**
   * Where the board's menu opens from the keyboard, a screen point over the canvas: the middle
   * of the safe area. Null before the board is drawn.
   */
  menuPoint(): Point | null;
  /**
   * A point over the canvas as a point in the window's pixels.
   */
  toWindow(at: Point): Point;
  /**
   * Whether the person is in the middle of a gesture on the board or editing text.
   */
  busy(): boolean;
  /**
   * Whether the person lets other people bring them to their view (Preferences).
   */
  allowsBringing(): boolean;
  /**
   * Draws everyone else's cursors again, reading every part's `cursors`.
   */
  redrawCursors(): void;
  /**
   * The board as it is drawn now, or null before it is drawn: where each block is drawn mid-drag,
   * a connector's ends, the smallest block under a point and a block's name. Absent where nothing
   * is drawn.
   */
  scene?(): BoardPartScene | null;
  /**
   * Lets the wheel and a middle drag over `element`, a layer drawn over the canvas, move the board
   * as over the canvas itself; answers the function that stops it. Absent where nothing moves.
   */
  listenToSurface?(element: HTMLElement): () => void;
  /**
   * Runs board commands as the board's own parts do, with the person's undo: true when they were
   * done, a refusal being shown by the board. Absent where nothing runs them.
   */
  run?(command: string, input: Readonly<Record<string, unknown>>): Promise<boolean>;
  /**
   * Runs a page command, such as `app.link.follow`, as a key would. Absent where nothing does.
   */
  command?(command: string, input: Readonly<Record<string, unknown>>): void;
  /**
   * The title and text of block `id` as drawn, or undefined when the board does not draw it: the
   * templates plugin's Save as template names a template from its first block (ADR-0380). Absent
   * where nothing is drawn.
   */
  blockText?(id: string): { readonly title: string; readonly text: string } | undefined;
  /**
   * Runs a registered command outside the board through the page's bridge and answers what it
   * answers, read through `answer`, such as a vault command's APP_SNAPSHOT; throws with the core's
   * reason (ADR-0380). Absent where nothing runs them.
   */
  request?<Answer>(
    command: string,
    input: Readonly<Record<string, unknown>>,
    answer: Schema<Answer>,
  ): Promise<Answer>;
  /**
   * Pastes `fragment` as a copy is, under new ids, selected and shown: in the middle of the view,
   * or, given `start`, a board point, with its top start there as a drop puts it (#3431), in the
   * innermost frame under it. The templates plugin's Place (ADR-0380). Absent where nothing pastes.
   */
  paste?(fragment: unknown, start?: Point): Promise<void>;
  /**
   * The board point under a page point, or undefined while no board is drawn: what a drag from a
   * plugin's panel reads to know where it would land (#3431). Absent where nothing is drawn.
   */
  fromScreen?(client: Point): Point | undefined;
  /**
   * The board's frames in the order of frames, nested ones after their frame, as the Frames
   * panel lists them and Duplicate's arrow keys step through them (`frameRows`): the
   * presentations plugin's slides (ADR-0396). Absent where nothing is drawn.
   */
  frames?(): readonly FrameRow[];
  /**
   * Where frame `id` is drawn, or undefined for a block that is no frame or that the board does
   * not draw. Absent where nothing is drawn.
   */
  frameRect?(id: string): Rect | undefined;
  /**
   * Sets the board's camera at once, a cut with no glide, as a slide is shown. Absent where
   * nothing is drawn.
   */
  setCamera?(camera: Camera): void;
  /**
   * Selects blocks `ids`, as the board's own parts do. Absent where nothing is selected.
   */
  select?(ids: readonly string[]): void;
}

/**
 * What a plugin keeps for one open board: made as the board opens and closed with it, whether
 * the plugin is on or off, so turning a plugin on mid-session finds its part ready. What a person
 * reaches (commands, views, menu rows) follows the plugin's switch.
 */
export interface BoardPart {
  /**
   * The presence fields the part adds now, read each time the person's presence is sent.
   */
  presence?(): PluginPresence;
  /**
   * Everyone else's presence on the board, each time it arrives.
   */
  hear?(others: readonly PresenceEntry[]): void;
  /**
   * Everyone else's presence when it changed from the last shown, after their cursors are drawn:
   * the presence plugin follows its leader and answers a bring from here.
   */
  changed?(others: readonly PresenceEntry[]): void;
  /**
   * What everyone else's cursors draw of them at `now` (this page's clock): a part may leave out
   * what has run its time, as a chat message does, and calls `redrawCursors` when that changes.
   */
  cursors?(others: readonly PresenceEntry[], now: number): readonly PresenceEntry[];
  /**
   * The board is drawn in `surface`, which a part may listen to until it closes.
   */
  drawn?(surface: EventTarget): void;
  /**
   * The person moved the view themselves: a view command, the minimap.
   */
  personMoved?(): void;
  /**
   * The board's whole snapshot was loaded: the first load, or a fresh one after missed events.
   */
  loaded?(snapshot: BoardSnapshot): void;
  /**
   * A patch landed on the board, after the board drew it.
   */
  patched?(patch: BoardPatchView): void;
  /**
   * An event on the board's topic the board does not read itself, such as `board.votes`. Answers
   * false when the event is one the part reads and its data does not fit, so the board reads
   * itself again rather than draw from it; true otherwise.
   */
  event?(event: PageEvent): boolean;
  /**
   * The camera moved: what the part places over the blocks follows it, frame by frame.
   */
  moved?(): void;
  /**
   * A gesture drew blocks somewhere else (a drag, before it lands): what the part places over the
   * blocks follows them, frame by frame. A part that leaves this out hears `moved` instead, so it
   * reads where the blocks are again with every camera frame; a part with many things placed over
   * the blocks (the comment pins) takes this to read them only when they moved (#2926).
   */
  arranged?(): void;
  /**
   * A tool that only reports where it was pressed (the Comment tool, #208) was pressed at board
   * point `point`, over `target`.
   */
  pressed?(tool: "comment", point: Point, target: PressTarget): void;
  /**
   * Escape: ends what the part shows the person alone (a highlight, following someone's view or
   * the way back to it); true when it ended something, which stops Escape there.
   */
  dismiss?(): boolean;
  /**
   * The board's frames changed: one was added, removed, moved, renamed, hidden or put in another
   * place in the order of frames, or the board was loaded (the presentations plugin's slides,
   * ADR-0396).
   */
  framesChanged?(): void;
  /**
   * A key pressed anywhere on the board's screen, offered first while the part holds the whole
   * screen (a presentation, ADR-0396): "handled" when it took it, "ignored" to leave it to the
   * window, and null while it holds nothing, for the board's own keys to run.
   */
  screenKey?(press: KeyPress): "handled" | "ignored" | null;
  /**
   * A link to `blocks` on `board` is about to be followed (#1253): true when the part took it, as
   * a presentation shows the slide a link names, so the board does not jump.
   */
  follows?(board: string, blocks: readonly string[]): boolean;
  /**
   * A link to a comment thread on `board` is about to be followed (#1834): true when the part
   * showed the thread, as the comments plugin glides to its pin and opens its card.
   */
  followThread?(board: string, thread: string): boolean;
  /**
   * The plugin was turned off while the board is open: end what the part shows on its own, so
   * nothing it holds stays on screen with no way out.
   */
  off?(): void;
  /**
   * The board is closing: stop every timer and forget what was heard.
   */
  close(): void;
}

/**
 * The part of the board's port a plugin's handler may use: the plugin's own part of the board,
 * the page's Copy as image (`copyImage`), whose painting is the core's since the window paints
 * the same picture for the core's own exports (the export extras plugin's command, ADR-0364),
 * the board's side panel and past moment (`sidePanel`, `setSidePanel`, `pastIndex`, `viewPast`),
 * which the board store keeps since Activity shares the panel and the board draws the moment
 * itself (the history plugin's commands, ADR-0378), and the style panel's Save style as preset
 * and Apply preset (`savePreset`, `applyPreset`), which read and set the selection's style as Copy
 * style and Paste style do, with the selection that says whether they may run (the templates
 * plugin's commands, ADR-0380), and the status line and the edits a handler makes to the
 * selection (`say`, `selectionEdits`, the arranging plugin's, ADR-0376). The layers plugin's commands
 * (ADR-0377) reach the Layers panel's place, which the board store docks one at a time with the
 * other panels, the person's active layer, which the board controller puts every new block on, and
 * Move to layer, which it runs on the selection. Bulk mode's stickies (`bulkStickies`) are made by
 * the board's own paste (the stickies plugin's command, ADR-0384). The groups plugin's Group and
 * Ungroup (ADR-0392) read the blocks as drawn (`drawn`), whether an edit is open (`editing`),
 * select what they made or freed (`select`) and, with only frames selected, unwrap them as the
 * reference whiteboard's Ungroup does (`unwrapSelection`). The connectors plugin's view commands
 * (ADR-0393) keep the one selected line's style for new lines (`setDefaultLine`, the board's own
 * last styles), open a label on it (`editLineLabel`, the board's own label editor) and style the
 * line being drawn (`setConnectorPreviewStyle`, which the canvas draws). The sub boards plugin's
 * New sub board (ADR-0395) makes the board and its card through the board link's own action
 * (`links.newSubBoard`), which the board picker's New board shares, so links keep it and the
 * handler sees that one action alone.
 * The frames plugin's view commands (ADR-0396) frame the selection (`frameSelection`) and fold
 * what the selected frames hold (`collapseInFrame`), open the Frames panel, which the board store
 * docks one at a time with the other panels (`framesOpen`, `setFramesOpen`, `setFramesView`), and
 * go to, step through and add frames (`showFrame`, `stepFrame`, `addFrameAfter`), the order of
 * frames being the core's, which Duplicate's Alt with an arrow steps through too.
 * The Solve plugin's Help (`solve.help.open`) opens its documentation with `openAddress`, the
 * board's own way of opening a web address: asked about once per site, opened by the core
 * (`app.link.open`), never by the page navigating.
 * The page's runner hands a handler the whole port; a handler sees only
 * this.
 */
export interface PluginPort extends PortMethods {
  /**
   * The board link's own New sub board, the one link action a plugin's handler runs.
   */
  readonly links: Pick<LinkActions, "newSubBoard">;
}

/**
 * The members of the board's port a plugin's handler has as they are.
 */
type PortMethods = Pick<
  BoardPort,
  | "part"
  | "copyImage"
  | "copyAddress"
  | "sidePanel"
  | "setSidePanel"
  | "pastIndex"
  | "viewPast"
  | "savePreset"
  | "applyPreset"
  | "selection"
  | "connectorSelection"
  | "say"
  | "selectionEdits"
  | "layersOpen"
  | "setLayersOpen"
  | "setActiveLayer"
  | "moveToLayer"
  | "editing"
  | "drawn"
  | "select"
  | "unwrapSelection"
  | "bulkStickies"
  | "frameSelection"
  | "collapseInFrame"
  | "framesOpen"
  | "setFramesOpen"
  | "setFramesView"
  | "showFrame"
  | "stepFrame"
  | "addFrameAfter"
  | "setDefaultLine"
  | "editLineLabel"
  | "setConnectorPreviewStyle"
  | "editorCommand"
  | "openAddress"
>;

/**
 * How one of a plugin's view commands runs on the board's screen, and when it can. Its input is
 * already read against the command's schema when it runs.
 */
export interface PluginHandler {
  run(input: unknown, port: PluginPort): void;
  available?(input: unknown, port: PluginPort): boolean;
}

/**
 * What a view drawn over the board is given.
 */
export interface BoardViewProps {
  /**
   * The board's insets, which a view registers with so the context toolbar keeps clear of it.
   */
  readonly insets: CanvasInsets | null;
  /**
   * The board's surface, which a view measures itself against.
   */
  readonly surface: RefObject<HTMLDivElement | null>;
  /**
   * Runs a registered command from the view.
   */
  readonly run: (call: PageCall) => void;
}

/**
 * Answers the block with a link drawn at a point of the board's screen, if the keys held let a
 * click follow it (#1253).
 */
export type LinkedAt = (
  point: { readonly x: number; readonly y: number },
  held: { readonly shift: boolean; readonly alt: boolean },
) => string | undefined;

/**
 * What a view drawn in place of the board's chrome while the board is presented is given (the
 * presentations plugin's layer, ADR-0396): how it runs a registered command, and the linked block
 * under a point, which a click follows.
 */
export interface PresentingViewProps {
  readonly run: (call: PageCall) => void;
  readonly linkedAt?: LinkedAt;
}

/**
 * What a view beside the people on the board is given: how it runs a registered command.
 */
export interface PresenceViewProps {
  readonly run: (call: PageCall) => void;
}

/**
 * What a panel docked at the board's edge is given: what a view is, the layer each block is
 * drawn on (its outermost holder's), by id, which the board's scene reads (the layers plugin's
 * panel, ADR-0377), and the board's frames with their pictures (the frames plugin's Frames panel,
 * ADR-0399).
 */
export interface BoardPanelProps extends BoardViewProps {
  readonly layerOf: (id: string) => string;
  /**
   * The board's frames in the order of frames and what their pictures are painted with, or null
   * before the board is open.
   */
  readonly frames: BoardFrames | null;
  /**
   * Goes up each time the board's frames change, so a panel reads them again then alone.
   */
  readonly framesRevision: number;
}

/**
 * What the window hands a layer a plugin draws over every screen with a vault (agent chat step 2).
 */
export interface WindowLayerProps {
  /**
   * What the screen on show publishes: a board's canvas, its lane and its chrome insets; null
   * on a screen with no canvas (Home, Settings) and while a canvas has no size.
   */
  readonly frame: ScreenFrame | null;
  /**
   * The layer's own reservation of the end strip the screens lay out beside. Released when the
   * layer unmounts, including when its boundary replaces it.
   */
  readonly dock: WindowDockPort;
  /**
   * The widest strip the window can lay out now, which changes as the window is resized or the
   * navigation panel docks; 0 in a window too narrow for any. A grant never exceeds it.
   */
  readonly room: number;
}

/**
 * One row a plugin adds to the board menu's View, with the call each of its rows makes by value.
 * The row is drawn only while the commands it calls are shown (`commandIsShown`).
 */
export interface BoardMenuEntry {
  /**
   * The row as the kit's Menu draws it, a submenu or a plain row.
   */
  item(): NuiMenuItem;
  /**
   * The page call each row's value makes.
   */
  readonly calls: ReadonlyMap<string, PageCall>;
}

/**
 * Runs a registered board command from a main menu row, as its key would.
 */
export type MenuRun = (command: string, input?: Record<string, unknown>) => void;

/**
 * One row a plugin adds to the main menu's Edit on a board, after a rule. The main menu lists it
 * only while the plugin is on.
 */
export interface EditMenuEntry {
  /**
   * The row as the main menu draws it, made each time the menu opens, its rows running their
   * commands through `run`.
   */
  entry(run: MenuRun): MenuEntry;
}

/**
 * What the context toolbar hands the panel it opens for a sticky's Tags row (#231).
 */
export interface TagsPanelProps {
  readonly target: TagTarget;
  readonly label: string;
  readonly ports: StylePorts;
  readonly keyboard: boolean;
  onClose(): void;
}

/**
 * The panels a plugin draws for the context toolbar's rows, by the row's action.
 */
export interface ToolbarPanels {
  /**
   * The popover of a Tags row (the tags plugin's).
   */
  readonly tags?: ComponentType<TagsPanelProps>;
}

/**
 * What the board's side panel hands a view a plugin draws in it (ADR-0378): what a view over the
 * board is given, the board, and its record, through which the view reads the board's history
 * and activity and has the board drawn as it was. The view never holds the bridge or the board.
 */
export interface SidePanelViewProps extends BoardViewProps {
  readonly board: string;
  readonly record: BoardRecordPort;
}

/**
 * The views a plugin draws in the board's side panel, by the panel's view. The panel offers a
 * view's tab only while a plugin that draws it is on.
 */
export interface SidePanelViews {
  /**
   * History, the lane graph of the board's changes (the history plugin's).
   */
  readonly history?: ComponentType<SidePanelViewProps>;
}

/**
 * The rows a plugin adds to the people bar's menus (ADR-0373): a person's menu, before the
 * board's own row and after it, and the person's own menu. Each is made as the menu draws, and
 * drawn again when the plugin's `subscribe` says what it reads changed. The people bar lists them
 * only while the plugin is on.
 */
export interface PeopleMenuEntry {
  /**
   * The rows of `peer`'s menu: `first` before the board's Go to their cursor, `last` after it.
   */
  person(
    peer: PresenceEntry,
    run: (call: PageCall) => void,
  ): { readonly first: readonly MenuEntry[]; readonly last: readonly MenuEntry[] };
  /**
   * The rows of the person's own menu.
   */
  own(run: (call: PageCall) => void): readonly MenuEntry[];
  /**
   * Calls `listener` when what the rows read changes; answers how to stop.
   */
  subscribe(listener: () => void): () => void;
}

/**
 * Everything a plugin package hands the page.
 */
export interface PagePlugin extends PluginPart {
  /**
   * The plugin's commands, the same the core's registry takes.
   */
  readonly commands: CommandPlugin;
  /**
   * How each of the plugin's view commands runs on the board's screen, by its name. A name the
   * plugin's manifest does not own is left out.
   */
  readonly handlers?: Readonly<Record<string, PluginHandler>>;
  /**
   * Makes the plugin's part for one open board.
   */
  readonly boardPart?: (host: BoardPartHost) => BoardPart;
  /**
   * The views drawn over the board while the plugin is on, each in a boundary of its own.
   */
  readonly boardViews?: readonly ComponentType<BoardViewProps>[];
  /**
   * The rows the plugin adds to the board menu's View, after Present.
   */
  readonly viewMenu?: readonly BoardMenuEntry[];
  /**
   * The rows the plugin adds to the main menu's Edit, after a rule.
   */
  readonly editMenu?: readonly EditMenuEntry[];
  /**
   * The block kinds the plugin owns, each joined to the canvas's drawings and the app's views when
   * the page is composed, whatever the plugin's switch (ADR-0364 addendum). While the plugin is
   * off a block of the kind is its read-only placeholder.
   */
  readonly blockKinds?: readonly BlockKindPart[];
  /**
   * Makes the plugin's editor of parts of its kind's blocks for one open board, which takes the
   * board's keys first while it holds something (the tables plugin's cells, ADR-0389). The page
   * takes the first composed plugin's; the editor takes no key or press while its plugin is off.
   */
  readonly boardEditor?: BoardEditorPart;
  /**
   * The rows the plugin adds to the main menu's View, after its panels, in the shape of Edit's.
   */
  readonly mainMenuView?: readonly EditMenuEntry[];
  /**
   * The popovers the plugin draws for the context toolbar's rows.
   */
  readonly toolbarPanels?: ToolbarPanels;
  /**
   * The rows the plugin adds to the people bar's menus.
   */
  readonly peopleMenu?: readonly PeopleMenuEntry[];
  /**
   * The layers drawn on the board's surface over the cards and under the board's toolbar and
   * chrome while the plugin is on, such as the comments plugin's pins and cards (#208).
   */
  readonly boardLayers?: readonly ComponentType<Record<string, never>>[];
  /**
   * The dialogs a plugin's commands open over the board while the plugin is on, drawn where the
   * board's own dialogs are, so they open with the board's controls hidden too: the templates
   * plugin's Save as template and Templates (#228, ADR-0380).
   */
  readonly boardDialogs?: readonly ComponentType<Record<string, never>>[];
  /**
   * The panels docked at the edge of the board while the plugin is on, drawn where the board's
   * own docked panels are, each in a boundary of its own (the Layers panel, ADR-0377, then the
   * Comments panel, #209). Each is given `BoardPanelProps`.
   */
  readonly boardPanels?: readonly ComponentType<BoardPanelProps>[];
  /**
   * What the plugin draws beside the people on the board while it is on, after them in their
   * card (the Comments button, #209).
   */
  readonly presenceTrailing?: readonly ComponentType<PresenceViewProps>[];
  /**
   * The views the plugin draws in the board's side panel.
   */
  readonly sidePanelViews?: SidePanelViews;
  /**
   * The layers drawn above every screen with a vault while the plugin is on, each in a region
   * boundary of its own and outside the screen's, so a layer survives a change of screen and a
   * layer that throws never takes a screen down (the agent chat's one tree, chat section 15).
   */
  readonly windowLayers?: readonly ComponentType<WindowLayerProps>[];
  /**
   * The buttons the plugin draws in the title bar before Search while it is on, each in a region
   * boundary of its own (the agent chat's button, chat section 5.1).
   */
  readonly titleBarItems?: readonly ComponentType<Record<string, never>>[];
  /**
   * The views drawn in place of the board's chrome and the title bar while the board store says
   * the board is presented, each in a boundary of its own (the presentations plugin's layer,
   * ADR-0396).
   */
  readonly presentingViews?: readonly ComponentType<PresentingViewProps>[];
  /**
   * What the plugin adds to notes while it is on: the colors of a note at rest and, loaded with
   * the note's editor, its lines' colors, each line's end and the editor's own extensions (the
   * Solve plugin, `notePart.ts`).
   */
  readonly note?: NotePart;
  /**
   * The plugin's model part (ADR-0368): the definitions of the kinds it owns and its own
   * migration steps, joined into the page's model before its block kinds, so each kind's view
   * finds the definition it names. The page's entry has joined it already as the page loaded;
   * joining it again changes nothing.
   */
  readonly model?: ModelPart;
  /**
   * The Settings sections the plugin draws (ADR-0383).
   */
  readonly settingsViews?: SettingsViews;
  /**
   * The rows the plugin adds to the navigation panel's foot, above Settings (ADR-0383, ADR-0565).
   */
  readonly vaultSidebarRows?: readonly VaultSidebarRow[];
  /**
   * The line's editing view (ADR-0397): its toolbar and menu rows, the label editor, the dropped
   * line's picker and joining blocks brought close. The page reads the first composed plugin's,
   * and only while that plugin is on.
   */
  readonly lines?: LinesPart;
  /**
   * The plugin's words part (ADR-0401), made by `pluginWords` and typed by the slice its package's
   * `./words` entry writes. The page brings the slice in from the second script while the plugin
   * is on, and never while it is off.
   */
  readonly words?: PluginWordsPart;
}
