/**
 * @module
 *
 * The shapes of the page commands: the board port they run on and the handlers they register.
 */
import type { BoardMessage } from "../boardMessage.ts";
import { type Point, type Tool } from "@notorious/canvas";
import type { StartView } from "@notorious/protocol";
import type { FindOptions } from "../boardFind.ts";
import { type PluginId } from "@notorious/plugins";
import type { DuplicateDirection } from "@notorious/model/fragment";
import { type BlockKind, type ConnectorSide } from "@notorious/model/blocks";
import {
  type ColorMark,
  type FindFilter,
  type MarkdownFormat,
  type SelectionSource,
  type ToggledMark,
} from "@notorious/commands";
import type { LinkActions } from "../boardLinkActions.ts";
import type { NavActions } from "../navigation.ts";
import type { SettingsNavigation } from "../settingsNavigation.ts";
import { type CommandCall } from "../edits.ts";
import type { BoardPart } from "../plugins/pagePlugin.ts";
import type { LinkPort } from "../portLinks.ts";
import type { DrawnBlocks } from "../plugins/drawnBlocks.ts";
import type { SelectionEdits } from "../plugins/selectionEdits.ts";
import type { CollapseMode } from "../collapseSelection.ts";
import type { RailLayoutActions } from "../railLayoutActions.ts";
import type { KeyPress } from "../keyboard/keyPress.ts";

/**
 * What a zoom step keeps still: the pointer over the board (else the middle), the middle of the
 * view, or a screen point in pixels.
 */
export type ZoomAnchor = "pointer" | "center" | { readonly x: number; readonly y: number };

/**
 * A picture the export dialog opens on (#236): the blocks it shows, or null for the selection.
 */
export interface PictureRequest {
  readonly blocks: readonly string[] | null;
  /**
   * The format the dialog opens on: a PNG picture unless a Mermaid diagram's SVG or source is
   * asked for (#1263), the Markdown files or CSV tables of the blocks (#2612) or the board's JSON
   * Canvas file.
   */
  readonly format?: "png" | "svg" | "mmd" | "markdown" | "csv" | "canvas";
}

/**
 * The find bar's steps (#210), as the find commands run them.
 */
export interface FindActions {
  /**
   * Whether the bar is open.
   */
  readonly isOpen: boolean;
  /**
   * Opens the bar, or takes the keyboard to it again, with `query` or the last one in the field,
   * and the replace row shown when `replacing` says so.
   */
  open(query?: string, replacing?: boolean): void;
  /**
   * Sets the query and the filter, and lists the matches; `options` sets what a replace reads.
   */
  set(query: string, filter: FindFilter, options?: FindOptions): void;
  /**
   * Replaces the first occurrence in the current match, or every occurrence on the board with
   * `all` (#1252).
   */
  replace(all: boolean): Promise<void>;
  next(): void;
  previous(): void;
  /**
   * Selects every match and closes the bar.
   */
  selectAll(): void;
  /**
   * Closes the bar, the current match becoming the selection; false when it was not open.
   */
  close(): boolean;
}

/**
 * What the page does for one image (ADR-0124).
 */
export interface ImageActions {
  /**
   * Enters crop mode on `block`.
   */
  crop(block: string): void;
  /**
   * Opens Windows' Open dialog for the picture that takes `block`'s place.
   */
  replace(block: string): void;
  /**
   * Replaces the one selected image's picture with the clipboard's, or says there is none.
   */
  replaceFromClipboard(): void;
  /**
   * Saves `block`'s picture where the Save dialog says; none is the selected image.
   */
  save(block: string | undefined): void;
  /**
   * Puts `block`'s picture on the clipboard as a PNG; none is the selected image.
   */
  copyPicture(block: string | undefined): void;
  /**
   * Opens `block`'s alt text field under the toolbar; none is the selected image.
   */
  altText(block: string | undefined): void;
}

/**
 * The board's screen, as the view commands change it.
 */
export interface BoardPort extends LinkPort {
  readonly selection: readonly string[];
  /**
   * An edit is open or opening: the keys are the editor's.
   */
  readonly editing: boolean;
  /**
   * A drag, resize, marquee, pan or connector is under way.
   */
  readonly busy: boolean;
  /**
   * A held arrow nudge is showing, waiting for its key to come up (#1398).
   */
  readonly nudging: boolean;
  readonly tool: Tool;
  /**
   * Whether the tool in use is locked: a one-time tool that stays after each placement (#175).
   */
  readonly toolLocked: boolean;
  /**
   * Picks a tool, with the choice of its flyout when one is given (a shape's outline, #63), locked
   * when `locked` is true and the tool is one-time (#175).
   */
  setTool(tool: Tool, variant?: string, locked?: boolean): void;
  /**
   * Locks or unlocks the tool in use, keeping its flyout as it is (Q, #175).
   */
  lockTool(locked: boolean): void;
  /**
   * Closes an open menu or flyout; true when one was open.
   */
  closeOverlay(): boolean;
  /**
   * Stops a gesture under way without keeping it; true when one was stopped.
   */
  cancelGesture(): boolean;
  /**
   * Closes the peek of a collapsed card; true when one was showing (#771).
   */
  closePeek(): boolean;
  select(ids: readonly string[]): void;
  /**
   * The selected connectors (#44).
   */
  readonly connectorSelection: readonly string[];
  selectConnectors(ids: readonly string[]): void;
  /**
   * The board on screen as the selection commands read it (ADR-0101).
   */
  selectionSource(): SelectionSource;
  /**
   * The blocks as drawn, which a plugin's handler reads before it edits the selection (ADR-0392).
   */
  readonly drawn: DrawnBlocks;
  /**
   * Shows a message in the board's status line.
   */
  say(message: BoardMessage): void;
  removeSelection(): void;
  /**
   * Removes the selected frames and keeps what they hold, selected (#142).
   */
  unwrapSelection(): void;
  /**
   * Duplicates the selection the way `direction` says, or to the first free side with none, and
   * selects the copies; `repeat` for a held key's repeat, which runs at most every 150 ms.
   */
  duplicate(direction: DuplicateDirection | undefined, repeat: boolean): void;
  /**
   * The edits a plugin's handler makes to the selection (ADR-0376): the arranging plugin's
   * arrange, flip, align and distribute.
   */
  readonly selectionEdits: SelectionEdits;
  /**
   * Locks the selection in place, or unlocks it when every block of it is locked (#136).
   */
  toggleLock(): void;
  /**
   * Sets the selection's type size one size up or down (#217).
   */
  stepFontSize(step: "up" | "down"): void;
  /**
   * Turns a mark on or off (#170): in the text being edited, or over the whole text of the
   * selected blocks.
   */
  formatText(mark: ToggledMark): void;
  /**
   * Sets the text's color or highlight, or takes it away with null (#211): in the text being
   * edited, or over the whole text of the selected blocks. `value` is a stored color, read
   * before it gets here.
   */
  colorText(mark: ColorMark, value: string | null): void;
  /**
   * Opens the link field in the text being edited (Ctrl+K, #170).
   */
  editTextLink(): void;
  /**
   * Pastes the clipboard's plain text into the field being edited, read through the browser's
   * asynchronous clipboard; Ctrl+Shift+V pastes from its own paste event instead (#204).
   */
  pastePlainText(): void;
  /**
   * Follows a web or mail address from a block's text (Ctrl+click, #170) as a block's link is
   * followed (#226): asked about once per site, then opened by the core. False for no address.
   */
  openAddress(href: string): boolean;
  /**
   * Makes the lines of the text block being edited list items, or plain lines again (#170).
   */
  listText(list: "bullet" | "ordered" | "check"): void;
  /**
   * Writes Markdown into the text of the note being edited (#203): a pair of delimiters around
   * the selection, a link, or the lines' heading or list markers.
   */
  markdownText(format: MarkdownFormat): void;
  /**
   * Frames the selection in a new frame, selected with its name open (#74).
   */
  frameSelection(): void;
  /**
   * Selects what the selected frames hold directly, saying so when they hold nothing (#54).
   */
  selectContents(): void;
  /**
   * Folds the selected blocks, unfolds them, or does whichever fits (#771).
   */
  collapseSelection(mode: CollapseMode): void;
  /**
   * Folds every card the selected frames hold directly, saying so when there is none (#771).
   */
  collapseInFrame(): void;
  /**
   * Copies the selection to the system clipboard, or cuts it.
   */
  copy(cut: boolean): void;
  /**
   * Keeps the first selected block's style for Paste style (#127); false with nothing selected.
   */
  copyStyle(): boolean;
  /**
   * Sets the kept style on the selected blocks as one change (#127); false, saying why, when
   * nothing is kept or every selected block is locked.
   */
  pasteStyle(): boolean;
  /**
   * Opens the name field for a preset of the first selected block's style (#223); false with
   * nothing selected.
   */
  savePreset(): boolean;
  /**
   * Sets the style preset `id` on the selected blocks as one change (#223); false, saying why,
   * when it is gone or every selected block is locked.
   */
  applyPreset(id: string): boolean;
  /**
   * Forgets the last style of each selected kind (#200); false with nothing selected.
   */
  resetDefaultStyle(): boolean;
  /**
   * Makes the one selected line's style the one new lines take (#200); false otherwise.
   */
  setDefaultLine(): boolean;
  /**
   * Pastes a copy of blocks from the system clipboard around a board point, or the pointer.
   */
  paste(at: { readonly x: number; readonly y: number } | undefined): void;
  /**
   * Pastes a copy of blocks from the system clipboard where it was copied (#129).
   */
  pasteInPlace(): void;
  /**
   * Adds a block of `kind` with its middle at `at`, or the middle of the view, as its add tool's
   * choice styles it (#534): what a block dragged from the tool rail does when it is dropped.
   */
  addBlock(
    kind: BlockKind,
    at: { readonly x: number; readonly y: number } | undefined,
    variant: string | undefined,
  ): void;
  /**
   * Adds one sticky for each non-empty line of `text` in the sticky tool's color and size, at
   * the middle of the view (#655, Bulk mode).
   */
  bulkStickies(text: string): void;
  /**
   * Copies a PNG of the selection to the system clipboard (#197), painted in the theme on screen
   * or the one named (#130).
   */
  copyImage(theme?: "light" | "dark" | "current"): void;
  /**
   * Copies the selected notes, or note `id`, to the system clipboard as Markdown (#1840).
   */
  copyNoteMarkdown?(id: string | undefined): void;
  /**
   * Stores the selected notes, or note `id`, at the height their content needs, as one change
   * (#3281, ADR-0087).
   */
  fitNoteHeight?(id: string | undefined): void;
  /**
   * Hears a browser clipboard key the dispatcher left to the page, before its event, so the
   * paste Ctrl+Shift+V makes pastes in place (#129).
   */
  clipboardKey(command: string): void;
  /**
   * Moves the selection by a distance in board units, as one change. With `held`, the press of an
   * arrow key or its repeat (#1398): the move shows until that key comes up and lands then, with
   * every other press and repeat of the hold, as one change.
   */
  nudge(dx: number, dy: number, held?: HeldKey): void;
  /**
   * Opens an edit of a block, as Enter does; false when it is refused.
   */
  edit(id: string): boolean;
  /**
   * Renames a block where it sits, as F2 does (§3.5); false when it is refused.
   */
  rename(id: string): boolean;
  /**
   * Opens a label of the one selected line for typing where it sits (#67): a new one with `add`,
   * else its first; false with no line selected alone.
   */
  editLineLabel(add: boolean): boolean;
  /**
   * Moves the keyboard to the selection's context toolbar, on its first usable control; false when
   * none is shown (#64).
   */
  focusToolbar(): boolean;
  /**
   * Moves the keyboard to the next part of the window, or the one before with -1 (#186).
   */
  cycleRegion(direction: 1 | -1): boolean;
  /**
   * Whether a printable key typed now opens an edit of the one selected block.
   */
  canTypeInto(): boolean;
  /**
   * Opens an edit of the one selected block with its text replaced by `text`.
   */
  typeInto(text: string): boolean;
  /**
   * Offers a key pressed on the board to the plugin's board editor first (ADR-0389), as the
   * tables plugin's selected cell takes the keys that move, edit and empty it (#1409): true when
   * it took the key. Left out where no plugin edits the board.
   */
  editorKey?(press: KeyPress): boolean;
  /**
   * Offers a press to the block header's keys (§3.4): Tab from the board into the selected block's
   * header buttons, and Tab, Shift+Tab and Escape on one. True when they took it.
   */
  headerKey?(press: KeyPress, target: EventTarget | null): boolean;
  /**
   * Runs one of the board editor's plugin's view commands on that editor (ADR-0400), as the
   * tables plugin's Attach files and Download run on a row: true when it ran, false while its
   * plugin is off. Left out where no plugin edits the board.
   */
  editorCommand?(command: string, input: unknown): boolean;
  /**
   * Offers a key pressed anywhere on the board's screen first to a plugin's part that holds the
   * whole screen (a presentation, ADR-0396): its answer, or null while none holds it. Left out
   * where no part holds the screen.
   */
  screenKey?(press: KeyPress): "handled" | "ignored" | null;
  /**
   * Moves the view by screen pixels.
   */
  panBy(dx: number, dy: number): void;
  /**
   * Moves the view the least that brings blocks `ids` on screen, as a step between blocks does
   * (#190); blocks already on screen move nothing.
   */
  showBlocks(ids: readonly string[]): void;
  /**
   * Copies a link to the selected blocks (#225), or to blocks `ids` when given, leaving the
   * selection and the view as they are (#1309); false when there is nothing to link or an id is
   * no block on the board.
   */
  copyLink(ids?: readonly string[]): boolean;
  /**
   * Copies the ids of the selected blocks (#227); false when nothing is selected.
   */
  copyId(): boolean;
  /**
   * Goes to blocks a link names (#225): on this board, or another of the vault; false when
   * nothing could be shown. The view left goes on the way back (#1253), with `from`, the block
   * the link was on, to select again.
   */
  goTo(board: string, blocks: readonly string[], from?: string): boolean;
  /**
   * Opens the Link to field on the selected blocks (#226); false when nothing is selected.
   */
  editLink(): boolean;
  /**
   * Starts the eyedropper on the selected blocks for `field` (#220, ADR-0181); false, saying why,
   * when nothing is selected.
   */
  eyedropper(field: "fill" | "border" | "textColor"): boolean;
  /**
   * Follows what block `block` links to (#226); false when it links nowhere.
   */
  followLink(block: string): boolean;
  /**
   * Plays the link card `block` in place (#182); false, saying why, for a card that is not a listed
   * provider's video or a computer that is offline.
   */
  playEmbed(block: string): boolean;
  /**
   * Puts the playing video away; false when none was playing.
   */
  stopEmbed(): boolean;
  /**
   * Glides the view, at its zoom, to put a board point in its middle.
   */
  centerOn(point: { readonly x: number; readonly y: number }): void;
  /**
   * The person moved the view themselves (a view command): the plugins' parts hear it, as the
   * presence plugin stops following and offers the way back (#1254).
   */
  personMoved(): void;
  /**
   * Escape on the plugins' parts of the board (ADR-0364), such as the tags plugin's highlight
   * (#987): false when none ended anything.
   */
  dismissParts(): boolean;
  /**
   * The part a plugin package keeps for this board (ADR-0364), such as the timers plugin's
   * timer keeper, or undefined when no part of that plugin was composed.
   */
  part(plugin: PluginId): BoardPart | undefined;
  /**
   * The view's size in screen pixels.
   */
  viewport(): { readonly width: number; readonly height: number };
  /**
   * Zooms one step along the ladder (#157), eased, about `anchor`.
   */
  zoomStep(direction: "in" | "out", anchor: ZoomAnchor): void;
  /**
   * Glides to a zoom level, 1 being 100%, about a screen point or the middle of the view.
   */
  zoomTo(zoom: number, anchor?: { readonly x: number; readonly y: number }): void;
  fit(selection: boolean): void;
  /**
   * Whether the board has a start view (ADR-0088), which "Go to start view" glides to.
   */
  readonly hasStartView: boolean;
  goToStartView(): void;
  /**
   * The board rectangle on screen now, which "Set start view" saves; null before the board is
   * drawn.
   */
  visibleRect(): StartView | null;
  history(step: "undo" | "redo"): void;
  readonly snapToGrid: boolean;
  setSnapToGrid(on: boolean): void;
  /**
   * Sets the style the connector being drawn is shown in (#515); undefined draws it in the
   * default.
   */
  setConnectorPreviewStyle(style: unknown): void;
  readonly gridVisible: boolean;
  setGridVisible(visible: boolean): void;
  /**
   * Draws the grid as dots or lines, or hides it (#149).
   */
  setGridStyle(style: "dots" | "lines" | "none"): void;
  /**
   * Sets what a mouse wheel does: pans the board or zooms it (#2664).
   */
  setWheelChoice(choice: "pans" | "zooms"): void;
  /**
   * Whether the minimap is on screen now.
   */
  readonly minimapVisible: boolean;
  /**
   * Shows or hides the minimap: the device's preference in a wide window, only for now in a
   * narrow one (#133).
   */
  setMinimapVisible(visible: boolean): void;
  /**
   * Whether comment pins are shown on the board (#209, ADR-0188), which picking the Comment tool
   * turns on.
   */
  readonly commentsShown: boolean;
  /**
   * Shows or hides the comment pins for this person only.
   */
  setCommentsShown(shown: boolean): void;
  /**
   * Whether the Layers panel is open (#140).
   */
  readonly layersOpen: boolean;
  /**
   * Opens or closes the Layers panel docked at the right of the board (#140).
   */
  setLayersOpen(open: boolean): void;
  /**
   * Whether the Frames panel is open (#104).
   */
  readonly framesOpen: boolean;
  /**
   * Opens or closes the Frames panel at the right of the board (#104).
   */
  setFramesOpen(open: boolean): void;
  /**
   * Shows the Frames panel's frames as a list or as thumbnails (#104).
   */
  setFramesView(view: "list" | "thumbnails"): void;
  /**
   * Selects frame `id` and fits the view to it; false when it is no frame on the board (#104).
   */
  showFrame(id: string): boolean;
  /**
   * Goes to the next frame in the Frames panel's order, or the one before with -1 (#104).
   */
  stepFrame(step: 1 | -1): void;
  /**
   * Adds a frame after frame `id`: its size and format, 80 units to its right (#104).
   */
  addFrameAfter(id: string): void;
  /**
   * The rail's layout and the More tools panel (#207).
   */
  readonly railLayout: RailLayoutActions;
  /**
   * Whether all chrome is hidden for a clean view (#207).
   */
  readonly chromeHidden: boolean;
  setChromeHidden(hidden: boolean): void;
  /**
   * Which view the board's side panel shows now (#453): Activity, History, or null when
   * closed.
   */
  readonly sidePanel: "activity" | "history" | null;
  /**
   * Shows a view in the side panel, or closes the panel with null (#453).
   */
  setSidePanel(view: "activity" | "history" | null): void;
  /**
   * The point of the board's history on screen read-only now, or null while it shows now (#453).
   */
  readonly pastIndex: number | null;
  /**
   * Shows the board as it was after change `index` (-1 before the first), read only, with the
   * History panel open; null returns to now (#453).
   */
  viewPast(index: number | null): void;
  /**
   * Makes the layer named `name` the one new blocks go on (#140, ADR-0134); says so when no
   * layer has the name.
   */
  setActiveLayer(name: string): void;
  /**
   * Puts the selected blocks on the layer named `name`, adding it when none has the name (#140).
   */
  moveToLayer(name: string): void;
  /**
   * Opens the keyboard shortcuts sheet docked at the bottom of the board (#185).
   */
  openShortcuts(): void;
  /**
   * Opens the keyboard shortcuts sheet, or closes it when it is open.
   */
  toggleShortcuts(): void;
  openMenu(): void;
  /**
   * Find on the board (#210): the bar, its matches and its steps.
   */
  readonly find: FindActions;
  /**
   * Opens the command palette over whatever is showing (#493).
   */
  openCommandBar(): void;
  /**
   * The navigation commands (ADR-0278): go to a level of the path, switch vault, project or board,
   * open the Go to panel, make a board or a project.
   */
  readonly nav: NavActions;
  /**
   * Settings opened at a section or a setting, and searched by words (`app.settings.open`,
   * `app.settings.find`, #1733).
   */
  readonly settings: SettingsNavigation;
  /**
   * Opens the export dialog; with `picture`, on a PNG of its blocks, or of the selection when it
   * names none (#236).
   */
  exportBoard(picture?: PictureRequest): void;
  /**
   * Opens the system's Open dialog for files to import onto the board.
   */
  importFiles(folder?: boolean): void;
  /**
   * Opens the system's Open dialog for pictures, added centered on `at` or the middle of the view
   * (ADR-0117).
   */
  addImages(at: Point | null): void;
  /**
   * An image's own actions (ADR-0124): replacing its picture from a file or the clipboard, and
   * opening its alt text field.
   */
  readonly images: ImageActions;
  /**
   * A board link opened the board shown, so Back has somewhere to go.
   */
  readonly canGoBack: boolean;
  /**
   * Goes back to the board the link was on (wayBack.ts).
   */
  back(): void;
  /**
   * The board link cards' commands: open, make, pick, restore and name (ADR-0072).
   */
  readonly links: LinkActions;
  /**
   * Runs edit commands on the board as one change.
   */
  run(calls: readonly CommandCall[]): void;
  /**
   * Adds the next block beside `block` on `side` as a press on its connection dot does, the new
   * block selected (#1726); a port without it runs the plain edit.
   */
  quickCreate?(block: string, side: ConnectorSide): void;
}

/**
 * How a command was asked for: by a key the system repeats while it is held, or not, and the key
 * that asked for it, named as `heldKeyName` names it, when the board will hear it come up.
 */
export interface RunOptions {
  readonly repeat?: boolean;
  readonly key?: string;
}

/**
 * The arrow key behind a held nudge (#1398): its name, as `heldKeyName` gives it, and whether this
 * press is the system repeating it.
 */
export interface HeldKey {
  readonly key: string;
  readonly repeat: boolean;
}

/**
 * What a view command does on the board's screen, and when it can run. A plugin package hands in
 * its own for the commands it declares (`PagePlugin.handlers`, ADR-0364).
 */
export interface ViewHandler {
  run(input: unknown, port: BoardPort, options: RunOptions): void;
  available?(input: unknown, port: BoardPort): boolean;
}
