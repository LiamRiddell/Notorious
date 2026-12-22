/**
 * @module
 * @notorious/app/plugin: the page's side of the interface a plugin package builds on (ADR-0364).
 * A plugin package imports the app only from here: the shape of what it hands the page
 * (`PagePlugin`), the port its handlers run on, the board's presence, snapshot, events and insets,
 * the board store it may read, the main menu's rows, the rows and ports the context toolbar hands a
 * plugin's parts, the palette's token names for a swatch and the catalog's words. A plugin that
 * owns a block kind hands it in as a `BlockKindPart` (ADR-0364 addendum) and builds its view from
 * the kind-view contract below: the shape of a view, its card, add tool, toolbar sections and menu
 * rows, and the shared sections and helpers every kind's view uses. A plugin that follows a view
 * reads the board's camera through its host and the camera's shapes and sums below (ADR-0373). A
 * plugin that draws over the board also finds here what the board's own panels are built from:
 * the virtual list, the snapshot read in a transition, the board's focus, the device's storage, the
 * bridge's error, a new item's id and a writer's initials (ADR-0374). A plugin that draws in the
 * board's side panel reads the board's record and the helpers its view shares with Activity below
 * (ADR-0378). A plugin that adds to notes (the Solve plugin) finds the shape of that part
 * (`NotePart`), the kit's colors of a line and a note's rows and results here, and what its part
 * of the note's editor draws with in `@notorious/app/noteEditor`, which only its editor part
 * imports. A panel docked at the board's edge takes `BoardPanelProps`, and the layers plugin reads the
 * name a new layer takes and the selection's layer as the board's own menus do (ADR-0377); the
 * frames plugin's Frames panel reads the board's frames and what their pictures are painted with
 * from it (`BoardFrames`, ADR-0399).
 * A plugin that draws on the app's own screens hands in a Settings section or a navigation panel row,
 * given the app and a port for its app commands (ADR-0383); the AI agent plugin's views read the
 * board agent's thread, the bridge's shape and the models' words (ADR-0382). A plugin that owns a
 * container kind (the frames plugin) builds its view from the same contract, its editor from the
 * lazy editing and the title field's behavior below, and its card from the kit Frame's fill and
 * border style (ADR-0387). The text field itself is a CodeMirror editor that waits for the second
 * script, so it comes from `@notorious/app/fieldEditor`, which only a lazily loaded editor
 * imports. A plugin that holds the whole screen (the presentations plugin) draws in place of the
 * chrome while the board store says the board is presented, reads the board's frames in the order
 * of frames and takes every key first through its board part (ADR-0396). The connectors plugin
 * hands in the line's editing view as a `LinesPart` (ADR-0397), built from the line style's
 * readers and the board's kinds and edits below. Nothing here loads a
 * plugin; the app's
 * composition hands each one to `composePage`
 * (`@notorious/app/page`).
 */
export type {
  BoardMenuEntry,
  BoardPanelProps,
  BoardPart,
  BoardPartBlock,
  BoardPartHost,
  BoardPartLookup,
  BoardPartScene,
  BoardViewProps,
  EditMenuEntry,
  LinkedAt,
  MenuRun,
  PagePlugin,
  PeopleMenuEntry,
  PluginHandler,
  PluginPort,
  PluginPresence,
  PresenceViewProps,
  PresentingViewProps,
  PressTarget,
  SidePanelViewProps,
  SidePanelViews,
  TagsPanelProps,
  ToolbarPanels,
  WindowLayerProps,
} from "./src/plugins/pagePlugin.ts";
export type { WindowDockPort } from "./src/windowDock.ts";
export type { ScreenFrame } from "./src/screenFrame.ts";
export type { BoardRecordPort } from "./src/plugins/boardRecordPort.ts";
export type {
  AppCommandPort,
  SettingsViewProps,
  SettingsViews,
  VaultSidebarRow,
  VaultSidebarRowProps,
} from "./src/plugins/appViews.ts";
// The board agent's thread, its record and the models' words, which the AI agent plugin's views
// read and draw (ADR-0382).
export type { ThreadFeed, ThreadFeedState } from "./src/threadFeed.ts";
export {
  addRefusal,
  modelRowText,
  providerHint,
  providerLabel,
  refusalLine,
} from "./src/modelWords.ts";
export { PopupMenu } from "./src/overlays.tsx";
export { PICKABLE_EMOJI, type PickableEmoji } from "./src/blocks/reactionEmoji.ts";
export { BannerSlot } from "./src/bannerSlot.tsx";
export { LoadingRegion, type LoadingRegionProps } from "./src/loadingRegion.tsx";
export { DockedPanel, type DockedPanelProps, type DockedPanelWidth } from "./src/dockedPanel.tsx";
export { laneMiddle, useCanvasLane } from "./src/bannerLane.ts";
export type { SnapshotSource } from "./src/transitionSnapshot.ts";
// The board's record, which the history plugin's view reads and draws (ADR-0378).
export type {
  ActivityFeed,
  ActivityState,
  HistoryReader,
  HistoryState,
  PastFrame,
} from "./src/boardRecord.ts";
export type { TimelineChange } from "./src/historyTimeline.ts";
export {
  changeText,
  cleanName,
  clockOf,
  dayLabel,
  type ThreadStanding,
  writerOf,
} from "./src/activityView.ts";
export { plainText } from "./src/boardMirror.ts";
export { type RowWindow, useRowWindow } from "./src/rowWindowHook.ts";
export { BANNER_MAX_WIDTH, useBannerLane } from "./src/bannerLane.ts";
export { rowActions, rowButtons } from "./src/buttonRow.tsx";
export type { BlockKindPart } from "./src/plugins/blockKindPart.ts";
export type { SelectionEdits } from "./src/plugins/selectionEdits.ts";
// What the groups plugin's Group and Ungroup read (ADR-0392): the blocks as drawn, and why the board
// would refuse to group a selection, which the shared selection menu reads too.
export type { DrawnBlocks } from "./src/plugins/drawnBlocks.ts";
export { FRAME_GROUP, groupRefusal, LOCKED_GROUP, SPLIT_GROUP } from "./src/groupRefusal.ts";
export type { CommandCall } from "./src/edits.ts";
export { lockedSkipped } from "./src/lockSelection.ts";
export { NOTHING_TO_ARRANGE } from "./src/blocks/shared/arrangeWords.ts";
export type {
  BoardCall,
  NoteEdit,
  NoteEditorPart,
  NoteEditSession,
  NoteLines,
  NotePart,
  OpenNoteLines,
  RestingNotes,
} from "./src/blocks/shared/notePart.ts";
export { type ColorSpan, kitSpans } from "./src/blocks/note/kitColors.ts";
export type { NoteRow } from "./src/blocks/note/noteRows.ts";
export type { LineResult } from "./src/blocks/shared/contract.ts";
export type {
  AddTool,
  BlockContext,
  BlockKindView,
  CardBodyProps,
  ChoiceSubmenu,
  ControlChoice,
  ControlState,
  FlyoutBrandColor,
  KindInstance,
  SelectionView,
  ToolbarControl,
  ToolbarSection,
  ToolVariant,
} from "./src/blocks/shared/contract.ts";
// What a kind that edits its text where it sits builds its view and its card from (the sticky,
// #1544): its fields and the request that opens them, its editor loaded on first use, its style
// and text sections, its card's look, its text fitted with the page's typefaces, its tags' chips
// and its marked text.
export type {
  BlockEditorProps,
  EditRequest,
  FieldBehavior,
} from "./src/blocks/shared/editingContract.ts";
export { bodyField, caretAt, titleField } from "./src/blocks/shared/fieldBehaviors.ts";
export { lazyEditing } from "./src/blocks/shared/lazyEditor.tsx";
export {
  selectionToggle,
  selectionValue,
  selectionValues,
  styleSections,
} from "./src/blocks/shared/styleSections.ts";
export {
  TEXT_LIST_SECTION,
  TEXT_MARK_SECTIONS,
  TEXT_MARKS_SECTION,
  textSections,
} from "./src/blocks/shared/textSections.ts";
export { SWITCH_TYPE_SECTION } from "./src/blocks/shared/switchType.ts";
export {
  type CardStyle,
  cardStyle,
  FRAME_REGION_BORDER,
  frameStyle,
  PARAGRAPH_LOOK,
} from "./src/blocks/shared/cardStyle.ts";
export { fade, pageFonts, useFontsVersion } from "./src/blocks/shared/fittedText.ts";
export { TagChips } from "./src/blocks/shared/tagChips.tsx";
export { MarkedText } from "./src/blocks/shared/markedText.tsx";
export { editRow, keptRows, plainInstance } from "./src/blocks/shared/plainInstance.ts";
export { NAME_BAND_HEIGHT } from "./src/blocks/shared/nameBand.ts";
export { HeaderField, UnderHeader } from "./src/blocks/shared/boardHeader.tsx";
export {
  ALIGN_SECTION,
  EDIT_TEXT_SECTION,
  GROUP_SECTION,
  LINK_SECTION,
  LOCK_SECTION,
  SECTION_GROUP,
  SECTION_ORDER,
  UNLOCK_SECTION,
} from "./src/blocks/shared/sections.ts";
export { type MessageId, worded } from "./src/blocks/shared/worded.ts";
// What the tables plugin's view draws its card, its cells, its title editor and its toolbar with
// (#1544): the shared card and toolbar parts, and the held cell's contract, which the plugin's
// cell editor keeps and its cell layer, the toolbar and the card layer read (ADR-0389).
export type {
  ActionTarget,
  CommandName,
  ControlEnabled,
  KindPopover,
  MenuRow,
  PopoverProps,
  PopoverView,
  SceneBlock,
  TableCovers,
} from "./src/blocks/shared/contract.ts";
export { COLLAPSE_SECTION } from "./src/blocks/shared/sections.ts";
export {
  type CellEditing,
  type CellEntry,
  type CellField,
  type CellSource,
  COLUMN_MENU_POPUP,
  type FieldKey,
  type HeldCell,
  TABLE_CELL_SECTION_ID,
  TableCellsContext,
} from "./src/editing/cellContext.ts";
// A pointed block's lazy content (#1670, ADR-0434): the board's holder, the body that draws the
// skeleton, the rows or the Unreadable card in the stored box, and the rows a load resolves with.
export { PointedContentContext } from "./src/blocks/shared/pointedContext.ts";
// The holder itself, which a story of a pointed block fills with the rows it shows.
export { PointedContent } from "@notorious/canvas";
export {
  type DerivedSummary,
  PointedBody,
  useBlockContent,
} from "./src/blocks/shared/pointedBody.tsx";
// The load a pointed table makes, over a transport, which a story of its scroll fills with rows.
export { type WindowedRows, windowedRowsLoad } from "./src/blocks/shared/windowedRows.ts";
// A plugin's editor on the board, which takes the board's keys first while it holds something
// (ADR-0389), and what the tables plugin's cell editor is built from: the board's edit sessions,
// a text field's changes, the sender that sends typing as it happens and a key as the page reads it.
export type {
  BoardEditor,
  BoardEditorHost,
  BoardEditorLeave,
  BoardEditorPart,
  BoardEditorPatch,
} from "./src/plugins/boardEditor.ts";
// What a board editor's files are (ADR-0400): a drop on one of its places, the Open and Save
// dialogs, a file kept by the core and a picture shown from its bytes at once.
export type {
  BoardDropTarget,
  ChosenFile,
  FileChoice,
  FileSource,
  PrimedPicture,
  RowFileSave,
  SavedFiles,
  SaveDialog,
  SavePlace,
  SaveRequest,
} from "./src/plugins/boardFiles.ts";
export { type EditAction } from "./src/editing/editController/editTypes.ts";
export { type BoardMessage, failure, messageText } from "./src/boardMessage.ts";
export { newSessionId, pressLeaves } from "./src/editing/editController/editController.ts";
export { changeBetween, type TextChanges, textOf } from "./src/editing/fieldSync.ts";
export {
  RETRY_MS,
  type RunOutcome,
  SessionSender,
  UNREACHABLE,
} from "./src/editing/sessionSender.ts";
export { type KeyPress, readPress } from "./src/keyboard/keyPress.ts";
export { KIT_CARD_ZOOM } from "./src/kitCards/kitCardParts.ts";
export { side } from "./src/blocks/shared/cardSide.ts";
// What the drawings plugin's view and Pen flyout read (ADR-0390): the pen's presets, which the
// rail keeps, and the eraser's and the lasso's ids, which the board's controller reads.
export { penStyleFor } from "./src/blocks/shared/penPresets.ts";
export { ERASER, erasesPrecisely, LASSO, PRECISE_ERASER } from "./src/eraserChoices.ts";
export type { TagTarget } from "./src/blocks/selectionToolbar.ts";
export type { StylePorts } from "./src/stylePanel.tsx";
export type {
  ConnectorCommand,
  GroupCommand,
  TableCommand,
  TableFileCommand,
  TagCommand,
} from "./src/blocks/shared/contract.ts";
export { paletteToken } from "@notorious/canvas";
export { PageCommandError } from "./src/pageCommands/pageCommands.ts";
export type { PageEvent } from "./src/bridge.ts";
export type { MenuEntry } from "./src/overlays.tsx";
export { commandKey } from "./src/mainMenu.ts";
export type { PageCall } from "./src/toolSlots.ts";
export type { AppSnapshot, BoardSnapshot, FollowedPeer, PresenceEntry } from "./src/types.ts";
export type { Viewport } from "./src/cameraKeeper.ts";
export {
  boardToScreen,
  type Camera,
  centeredCamera,
  clampZoom,
  cssHex,
  HOME_CAMERA,
  MAX_ZOOM,
  MIN_ZOOM,
  peerTextColor,
  type Point,
  type Rect,
  screenToBoard,
} from "@notorious/canvas";
export { colorText, sessionColor } from "./src/sessionColor.ts";
export { prefersReducedMotion } from "./src/foldMotion.ts";
export { fadeBubble } from "./src/peerCursors.tsx";
export { inSlice } from "./src/inSlice.tsx";
export type { CanvasInsets } from "./src/canvasInsets.ts";
export { useCanvasInset } from "./src/canvasInsetHook.ts";
export { ABOVE_BOTTOM_ISLANDS_CLASS, BELOW_TOP_ISLANDS_CLASS } from "./src/islandClasses.ts";
export { nextLayerName, sharedLayer } from "./src/boardLayers.ts";
export { type BoardState } from "./src/store/boardStoreTypes.ts";
export { useAppStore } from "./src/store/appStore.ts";
export { useBoardStore } from "./src/store/boardStore.ts";
export {
  subscribeWindowScreen,
  windowCommands,
  type WindowScreen,
  windowScreen,
} from "./src/windowScreen.ts";
export { formatsFor, type Translate, translate, useTranslate } from "./src/language.ts";
// A plugin's own words, typed by the slice its `./words` entry writes (ADR-0401).
export {
  type PluginWords,
  pluginWords,
  type PluginWordsPart,
  type PluginWordsSlice,
} from "./src/plugins/pluginWords.ts";
export { VirtualRows } from "./src/virtualRows.tsx";
export { useRowMotion, useRowMotionEnd, useRowMotionStart } from "./src/rowMotionHook.ts";
export { useTransitionSnapshot } from "./src/transitionSnapshot.ts";
export { focusBoard } from "./src/boardFocus.ts";
export { type DeviceStorage, deviceStorage } from "./src/deviceStorage.ts";
export { type Bridge, BridgeError, unlessCoreFailed } from "./src/bridge.ts";
export { newItemId } from "./src/edits.ts";
export { initialsOf } from "./src/picturePins.ts";
export { Dialog } from "./src/overlays.tsx";
export { WithMessages } from "./src/withMessages.tsx";
export { base64ToBytes } from "./src/base64.ts";
export { blocksLine, BUILT_IN_LIST, builtInShown } from "./src/templateList.ts";
// What the images plugin's view builds its card, its make row and its toolbar from (ADR-0388).
export type { CommandCallOf, MakeRow } from "./src/blocks/shared/contract.ts";
export { useArrivalFade } from "./src/blocks/shared/arrivalFade.ts";
export { cssColor } from "./src/blocks/shared/cardStyle.ts";
export {
  imageFailedText,
  imagePlaceholderText,
  imageWaitingText,
} from "./src/blocks/shared/cardWords.ts";
// What the diagrams plugin's view and editor are built from (ADR-0391): the board's drawings of a
// source as the editor asks for them, which the page makes whatever the switch, a drawing's
// problem as the diagram interface names it, the device's spell check, which a source field turns
// off, and the edit link's types; the body field's behavior is above, with the sticky's.
export {
  type DiagramDrawings,
  DiagramDrawingsContext,
  type SourceDrawing,
} from "./src/diagramDrawings.ts";
export type { DiagramProblem } from "@notorious/diagrams";
export type { EditLink, EditSession } from "./src/blocks/shared/editingContract.ts";
export { SpellCheckContext } from "./src/blocks/shared/spellCheck.ts";
// What the presentations plugin's slides are made of (ADR-0396): the board's frames in the order
// of frames, which the core lists for the Frames panel and Duplicate's arrow keys too.
export type { FrameRow } from "./src/framesList.ts";
// What the frames plugin's Frames panel reads, docked at the board's edge (ADR-0399): the board's
// frames and what their pictures are painted with, handed in `BoardPanelProps.frames`.
export type {
  BoardFrames,
  FramePicturePorts,
  FramePictures,
  FramePictureWatcher,
} from "./src/plugins/boardFrames.ts";
// What a card kind's view draws with, as the shapes plugin's card, toolbar and flyout take it
// (#1544), beside the tables plugin's card parts above: the card's ink, its paragraphs'
// direction, its text's marks and fade, the page's typefaces, the shared Link, text and style
// sections, an outline icon's bands, and the caret an editor opens at.
export { cssInk } from "./src/blocks/shared/cardStyle.ts";
export { inkStyle } from "./src/blocks/shared/cardStyle.ts";
export { TEXT_HIGHLIGHT_SECTION } from "./src/blocks/shared/textSections.ts";
export { piece, stroke } from "./src/blocks/shared/iconBands.ts";
export type { MenuLibrary } from "./src/blocks/shared/contract.ts";
// What a kind's author checks its toolbar against, as `@notorious/canvas/plugin` hands a drawing's
// author `rulesOf` and `paintBlock`: the bar its sections compose to for a selection, the rows it
// folds into More and each control's width (the shapes plugin's tests, #1544).
export {
  type ComposedSection,
  composeToolbar,
  controlWidth,
  foldedRows,
  TOOLBAR_METRICS,
} from "./src/blocks/selectionToolbar.ts";
// What the connectors plugin's line view is built from (ADR-0397): the shape of the part and the
// contract the board shares with it (a dropped line, the hosts of its picker and label editor),
// how the selected lines' style is read, which the shared toolbar reads too, the board's kinds as
// the page composed them and the edits a dropped line's picker makes, the band an icon is drawn
// with, and the kept send a label's text goes by until the board takes it.
export type {
  LabelEditHost,
  LabelEditor,
  LabelEdits,
  LabelLeave,
  LineDrop,
  LineDropHost,
  LineDrops,
  LinesPart,
} from "./src/plugins/linesPart.ts";
export type { SceneConnector } from "@notorious/canvas";
export type { StyleItem } from "./src/blocks/shared/contract.ts";
export { capName, connectorValue, lineRows, selectedConnectors } from "./src/blocks/lineStyle.ts";
export { viewOf, viewsInOrder } from "./src/blocks/registry.ts";
export { kindNoun } from "./src/blocks/shared/kindNoun.ts";
export { kindIsShown } from "./src/blocks/pluginRows.ts";
export { addBlock, connectBlocks } from "./src/edits.ts";
export { band, type BandPoint } from "./src/blocks/shared/iconBands.ts";
export { KeptSend, KeptSends, type KeptSendWords } from "./src/editing/keptSend.ts";
// Whether a feature held back inside a released plugin is on (ADR-0421), for a plugin's code that
// hides what the feature draws.
export { pageFeatureIsOn, REACTIONS_FEATURE, usePagePluginVersion } from "./src/pagePlugins.ts";
// Copying text to the system clipboard and saying what came of it, for a plugin's Copy rows.
export { copyText, pageClipboard } from "./src/clipboardText.ts";
// Dragging a template's card out of a dialog onto the board with the rail's ghost (#3431).
export {
  fragmentSize,
  PANEL_DRAG_MARK,
  type PanelDrag,
  type PanelDragOptions,
  startPanelDrag,
} from "./src/panelDrag.ts";
