/**
 * @module
 * The board screen's `BoardPort` (ADR-0051): what the view commands change, from the board's
 * controller (the scene: tool, selection, view, edits) and the board store (the chrome: an open
 * menu or flyout, the grid and the minimap, the export and import dialogs). The page's command
 * runner and the
 * shortcut dispatcher work through it, and nothing else reaches the board from a key.
 */
import { failure } from "./boardMessage.ts";
import { preloadEditors } from "./blocks/registry.ts";
import type { Tool } from "@notorious/canvas";
import { IN_PLACE } from "./boardClipboard.ts";
import { lineWords } from "./boardMirror.ts";
import type { BoardController } from "./boardController.ts";
import { type LinkActions, linkActions } from "./boardLinkActions.ts";
import type { BoardPort } from "./pageCommands/pageCommandTypes.ts";
import { followHref, RecentFollows } from "./blockHrefs.ts";
import { type PlaybackWorld, playEmbed, stopEmbed } from "./embedPlayback.ts";
import { copyAddress, copyBlockIds, copyBlockLink, goToBlocks } from "./blockLinks.ts";
import { copyNoteMarkdown } from "./noteMarkdown.ts";
import { fitNoteHeightsSafely } from "./noteFit.ts";
import { hopOnBoard, minimapShows, openAtBlocks, useBoardStore } from "./store/boardStore.ts";
import { openFromLink, useAppStore } from "./store/appStore.ts";
import { RAIL_SLOTS, type RailSlot, slotOf } from "./toolSlots.ts";
import { LINE_CHOICE_PREFIX } from "./shapesAndLines.ts";
import { storeRailLayout } from "./railLayoutStore.ts";
import { rememberSubBoard, steppedSubBoards, type SubBoardStepHost } from "./subBoardSteps.ts";
import type { PastedSticky } from "@notorious/commands";
import { viewOf } from "./blocks/registry.ts";
import { focusContextToolbar } from "./toolbarFocus.ts";
import { cycleRegion } from "./boardFocus.ts";
import { navActions } from "./navigation.ts";
import { settingsNavigation } from "./settingsNavigation.ts";
import { setWheelPreference } from "./wheelPreference.ts";
import { copyStyle, pasteStyle, type StyleClipboardHost } from "./styleClipboard.ts";
import { applyPreset, namePreset } from "./stylePresets.ts";
import { type DefaultStyleHost, resetDefaultStyle, setDefaultLine } from "./lastStyles.ts";

/**
 * Picks a tool and only arms it, as the reference whiteboard's single keys do (design 4.3.2,
 * #1859): no flyout opens, so a drag that starts at once draws on the board, never on a flyout over
 * it, and one open for another slot closes. A press on the rail's slot opens its flyout itself.
 * With `variant`, one of the slot's choices (a shape's R and O, #63), it keeps that choice. The
 * board hears the choice in use, the slot's last one when none is given, so the next block the tool
 * adds takes it (a shape's outline). With `locked`, a one-time tool stays after each placement
 * (#175); any pick without it ends a lock. `slots` are the rail's, a test's own when given.
 */
export function pickTool(
  controller: Pick<BoardController, "setTool">,
  tool: Tool,
  variant?: string,
  locked = false,
  slots: readonly RailSlot[] = RAIL_SLOTS,
): void {
  const slot = slotOf(slots, tool);
  const store = useBoardStore.getState();
  // A line preset in the merged Shapes and lines slot is kept under its prefixed id (parity_15).
  const choice = slot?.variants.find((entry) =>
    entry.id === variant || entry.id === `${LINE_CHOICE_PREFIX}${variant}`
  );
  // A choice the slot takes though it lists none (a sticky's brand color, #1708) is kept as it is.
  const unlisted = choice === undefined && variant !== undefined &&
    slot?.accepts?.(variant) === true;
  const offered = choice !== undefined || unlisted;
  // A choice with a tool of its own (the eraser, #201) is not the slot's kept choice: P still
  // picks the pen with the line last drawn with.
  if (slot !== undefined && choice !== undefined && choice.tool === undefined) {
    store.chooseVariant(slot.id, choice.id);
  }
  if (slot !== undefined && unlisted && variant !== undefined) {
    store.chooseVariant(slot.id, variant);
  }
  const kept = slot === undefined || !Object.hasOwn(store.railChoices, slot.id)
    ? undefined
    : store.railChoices[slot.id];
  controller.setTool(tool, offered ? variant : kept, locked);
  if (store.flyout !== null) store.openFlyout(null);
}

/**
 * The tool changed (picked, locked or unlocked, or back to Select after one placement): the store
 * follows, and a flyout open for another slot closes.
 */
export function followTool(tool: Tool, locked = false): void {
  // A tool that makes a block loads the editors now, so the block made takes typing at once.
  if (tool !== "select" && tool !== "hand") void preloadEditors();
  const store = useBoardStore.getState();
  store.setTool(tool, locked);
  const open = store.flyout === null
    ? undefined
    : RAIL_SLOTS.find((slot) => slot.id === store.flyout?.slot);
  if (open !== undefined && !open.tools.includes(tool)) store.openFlyout(null);
}

/**
 * What the eyedropper says when nothing is selected to take the color (#220).
 */
export const PICK_FIRST = "Select blocks to color first";

/**
 * What copying and pasting a style reach through the controller (#127).
 */
function styleHost(controller: BoardController): StyleClipboardHost {
  return {
    selection: controller.selection,
    connectorSelection: controller.connectorSelection,
    connector: (id) => controller.connector(id),
    pasteLines: (ids, patch) => {
      // A pasted style is the person's last style for lines too (#200).
      controller.lastStyles.rememberLine(patch);
      void controller.run([{ command: "board.connector.style", input: { ids, patch } }]);
    },
    block: (id) => controller.block(id),
    lockedBy: (id) => controller.lockedBy(id),
    paste: (ids, style) => {
      // A pasted style is the person's last style for each kind it reached (#200).
      controller.lastStyles.rememberBlocks(
        ids.flatMap((id) => controller.block(id)?.kind ?? []),
        style,
      );
      void controller.run([{ command: "board.style.paste", input: { ids, style } }]);
    },
    say: (message) => controller.say(message),
    notify: (message) => useBoardStore.getState().notify(message),
  };
}

/**
 * What Reset default style and Set as default reach through the controller (#200).
 */
function defaultsHost(controller: BoardController): DefaultStyleHost {
  return {
    selection: controller.selection,
    connectorSelection: controller.connectorSelection,
    block: (id) => controller.block(id),
    connector: (id) => controller.connector(id),
    memory: controller.lastStyles,
    notify: (message) => useBoardStore.getState().notify(message),
  };
}

/**
 * Closes an open menu or flyout, answering whether one was open.
 */
function closeOverlay(): boolean {
  const { menu, flyout, openMenu, openFlyout, offer, setOffer, picking, setPicking } = useBoardStore
    .getState();
  // Escape stops the eyedropper before anything else (#220).
  if (picking !== null) {
    setPicking(null);
    return true;
  }
  // Escape takes away a paste's offer first, keeping the paste (#194).
  if (offer !== null && menu === null && flyout === null) {
    setOffer(null);
    return true;
  }
  if (menu === null && flyout === null) return false;
  openMenu(null);
  openFlyout(null);
  return true;
}

/**
 * The board link commands over the board's controller and the app's stores: the vault's tree is
 * the app store's, and a vault command's answer goes back into it.
 */
export function controllerLinks(controller: BoardController): LinkActions {
  const store = () => useBoardStore.getState();
  return linkActions({
    board: controller.board,
    block: (id) => controller.block(id),
    entries: () => useAppStore.getState().app?.entries ?? [],
    removalOf: (document) => controller.removalOf(document),
    addLink: (target, at) => controller.addLink(target, at),
    run: (calls) => controller.run(calls),
    vault: async (command, input) => {
      const change = await controller.vaultCommand(command, input);
      if (change !== null) useAppStore.getState().setEntries(change.entries);
      return change;
    },
    openFromLink,
    reveal: (id) => controller.reveal(id),
    say: (message) => store().say(message),
    remember: (block, document) => rememberSubBoard(controller.board, block, document),
    setNaming: (block) => store().setNaming(block),
    openPicker: (pick) => store().openLinkPicker(pick),
  });
}

/**
 * Copy link and Go to block through the controller (#225): the link written to the clipboard,
 * and the blocks fitted, selected and ringed here or on the vault's board the link names.
 */
function blockLinkActions(
  controller: BoardController,
): Pick<
  BoardPort,
  "copyLink" | "copyAddress" | "copyId" | "goTo" | "copyNoteMarkdown" | "fitNoteHeight"
> {
  const say = (message: string) => controller.say(message);
  return {
    // Copy id writes the selection's ids the same way (#227).
    copyId: () =>
      copyBlockIds({
        selection: controller.selection,
        write: (text, html) => controller.clipboard.writeLink(text, html),
        say,
        notify: (message) => useBoardStore.getState().notify(message),
      }),
    // Copy as Markdown writes the notes as the export writes them (#1840).
    copyNoteMarkdown: (id) =>
      void copyNoteMarkdown({
        selection: controller.selection,
        markdown: (each) => controller.notes.markdown(each),
        write: (text, html) => controller.clipboard.writeLink(text, html),
        say,
      }, id),
    // Fit height to content stores the notes at the height their cards measured (#3281).
    fitNoteHeight: (id) =>
      void fitNoteHeightsSafely({
        selection: controller.selection,
        editing: () => controller.edits.phase !== "idle",
        block: (each) => controller.block(each),
        plan: (ids) => controller.notes.fitPlan(ids),
        run: (changes) => controller.notes.fit(changes),
        say,
      }, id),
    // An address that is no block link (a comment thread's) is written the same way (#1834).
    copyAddress: (address, name) =>
      copyAddress(
        {
          write: (text, html) => controller.clipboard.writeLink(text, html),
          say,
          notify: (message) => useBoardStore.getState().notify(message),
        },
        address,
        name,
      ),
    // Copy link writes through the board's clipboard and says so in the status line.
    copyLink: (ids) =>
      copyBlockLink({
        board: controller.board,
        selection: controller.selection,
        block: (id) => controller.block(id),
        write: (text, html) => controller.clipboard.writeLink(text, html),
        say,
        notify: (message) => useBoardStore.getState().notify(message),
      }, ids),
    // Go to block shows blocks here, or opens the vault's board the link names at them. The view
    // left goes on the way back (#1253), with `from`, the block the link was on, to select again.
    goTo: (board, blocks, from) => {
      // A part may take the link first: a presentation shows the slide it names (#1253).
      if (controller.partsFollow(board, blocks)) return true;
      return goToBlocks(
        {
          board: controller.board,
          has: (id) => controller.block(id) !== undefined,
          show: (ids) => controller.goToBlocks(ids),
          say,
          openAt: (document, linked) => openAtBlocks(document, linked, from ?? null),
          leaving: () => void hopOnBoard(from ?? null),
        },
        board,
        blocks,
      );
    },
  };
}

/**
 * Link to and Open link through the controller (#226): the Link to field opened on the
 * selection, and a block's link followed: to its blocks, or opened by the core after asking about
 * a site not asked about yet this session.
 */
function linkingActions(
  controller: BoardController,
  goTo: BoardPort["goTo"],
): Pick<
  BoardPort,
  "editLink" | "followLink" | "openAddress" | "eyedropper" | "playEmbed" | "stopEmbed"
> {
  const store = () => useBoardStore.getState();
  // The person's own player: held on this window, never sent anywhere (#182).
  const playback: PlaybackWorld = {
    hrefOf: (block) => controller.block(block)?.href,
    online: () => typeof navigator === "undefined" || navigator.onLine !== false,
    playing: () => store().playing,
    play: (block) => store().setPlaying(block),
    say: (message) => controller.say(message),
  };
  // How a link is followed: to its blocks, or opened by the core once its site was asked about.
  const recent = new RecentFollows();
  const follow = (href: string | undefined, from?: string) =>
    followHref({
      goTo: (board, blocks) => goTo(board, blocks, from),
      openThread: (board, thread) =>
        controller.part("comments")?.followThread?.(board, thread) === true,
      trusted: (site) => store().trustedSites.has(site),
      ask: (question) => store().setLinkAsk(question),
      open: (address) => void controller.openLink(address),
      say: (message) => controller.say(message),
      repeated: (address) => recent.repeats(address, performance.now()),
    }, href);
  return {
    // The eyedropper picks for the blocks selected now; with none, it says to select first.
    eyedropper: (field) => {
      const ids = controller.selection;
      if (ids.length === 0) {
        controller.say(failure(PICK_FIRST));
        return false;
      }
      store().setPicking({ ids, field });
      return true;
    },
    editLink: () => {
      const ids = controller.selection;
      const last = ids.at(-1);
      if (last === undefined) return false;
      store().setLinkEditing({ ids, href: controller.block(last)?.href ?? "" });
      return true;
    },
    followLink: (block) => follow(controller.block(block)?.href, block),
    openAddress: (href) => follow(href),
    playEmbed: (block) => playEmbed(playback, block),
    stopEmbed: () => stopEmbed(playback),
  };
}

/**
 * The part of the port that moves the view: panning, zooming and fitting.
 */
function viewPort(
  controller: BoardController,
): Pick<
  BoardPort,
  | "panBy"
  | "showBlocks"
  | "centerOn"
  | "personMoved"
  | "dismissParts"
  | "part"
  | "viewport"
  | "zoomStep"
  | "zoomTo"
  | "fit"
  | "hasStartView"
  | "goToStartView"
  | "visibleRect"
  | "setConnectorPreviewStyle"
> {
  return {
    panBy: (dx, dy) => controller.panBy(dx, dy),
    showBlocks: (ids) => controller.showBlocks(ids),
    centerOn: (point) => controller.centerOn(point),
    personMoved: () => controller.personMoved(),
    dismissParts: () => controller.dismissParts(),
    part: (plugin) => controller.part(plugin),
    viewport: () => controller.viewport(),
    zoomStep: (direction, anchor) => controller.zoomStep(direction, anchor),
    zoomTo: (zoom, anchor) => controller.zoomTo(zoom, anchor),
    fit: (selection) => controller.fit(selection),
    get hasStartView() {
      return controller.startView !== null;
    },
    goToStartView: () => controller.goToStartView(),
    visibleRect: () => controller.visibleRect(),
    setConnectorPreviewStyle: (style) => controller.setConnectorPreviewStyle(style),
  };
}

/**
 * What the port does to the selection, through the controller: remove, unwrap, duplicate,
 * lock, frame, copy, paste and nudge it, and the edits a plugin's handler makes to it.
 */
function selectionActions(
  controller: BoardController,
): Pick<
  BoardPort,
  | "removeSelection"
  | "unwrapSelection"
  | "duplicate"
  | "selectionEdits"
  | "toggleLock"
  | "stepFontSize"
  | "formatText"
  | "colorText"
  | "editTextLink"
  | "pastePlainText"
  | "listText"
  | "markdownText"
  | "frameSelection"
  | "selectContents"
  | "collapseSelection"
  | "collapseInFrame"
  | "copy"
  | "paste"
  | "pasteInPlace"
  | "addBlock"
  | "copyImage"
  | "clipboardKey"
  | "copyStyle"
  | "pasteStyle"
  | "savePreset"
  | "applyPreset"
  | "resetDefaultStyle"
  | "setDefaultLine"
  | "nudge"
> {
  return {
    removeSelection: () => void controller.removeSelection(),
    unwrapSelection: () => void controller.unwrapSelection(),
    duplicate: (direction, repeat) => controller.duplicateSelection(direction, repeat),
    get selectionEdits() {
      return controller.selectionEdits;
    },
    toggleLock: () => void controller.toggleLock(),
    stepFontSize: (step) => void controller.stepFontSize(step),
    formatText: (mark) => void controller.formatText(mark),
    colorText: (mark, value) => void controller.colorText(mark, value),
    editTextLink: () => void controller.editTextLink(),
    pastePlainText: () => void controller.pastePlainText(),
    listText: (list) => void controller.listText(list),
    markdownText: (format) => void controller.markdownText(format),
    frameSelection: () => void controller.frameSelection(),
    selectContents: () => controller.selectContents(),
    collapseSelection: (mode) => void controller.collapseSelection(mode),
    collapseInFrame: () => void controller.collapseInFrame(),
    copy: (cut) => controller.clipboard.request(cut ? "cut" : "copy"),
    copyStyle: () => copyStyle(styleHost(controller)),
    pasteStyle: () => pasteStyle(styleHost(controller)),
    savePreset: () => namePreset(styleHost(controller)),
    applyPreset: (id) => applyPreset(styleHost(controller), controller.presets, id),
    resetDefaultStyle: () => resetDefaultStyle(defaultsHost(controller)),
    setDefaultLine: () => setDefaultLine(defaultsHost(controller)),
    paste: (at) => void controller.clipboard.pasteFromSystem(at),
    pasteInPlace: () => void controller.clipboard.pasteFromSystem(IN_PLACE),
    addBlock: (kind, at, variant) => void controller.addChosen(kind, at, variant),
    copyImage: (theme) => void controller.clipboard.copyImage(theme),
    clipboardKey: (command) => controller.clipboardKey(command),
    nudge: (dx, dy, held) => void controller.nudge(dx, dy, held),
  };
}

/**
 * Picking and locking a tool, stepping back from an overlay or a gesture, and going to the
 * selection's toolbar (#64).
 */
function toolActions(
  controller: BoardController,
): Pick<
  BoardPort,
  | "setTool"
  | "lockTool"
  | "closeOverlay"
  | "cancelGesture"
  | "closePeek"
  | "focusToolbar"
  | "cycleRegion"
> {
  return {
    cycleRegion: (direction) => cycleRegion(direction, document.activeElement),
    // A toolbar kept for the keyboard (#101) shows first, so its first control takes the keys.
    focusToolbar: () => {
      controller.toolbar.summon();
      return focusContextToolbar();
    },
    setTool: (tool, variant, locked) => pickTool(controller, tool, variant, locked),
    lockTool: (locked) => controller.lockTool(locked),
    closeOverlay,
    cancelGesture: () => controller.cancelGesture(),
    closePeek: () => controller.closePeek(),
  };
}

/**
 * The color and size Bulk mode's stickies take (#655): the sticky slot's last choice, else the
 * sticky's own color at S, as the sticky's add tool reads it (`AddTool.pasted`, the stickies
 * plugin's). With the plugin off, nothing, so pasted stickies take the sticky's own.
 */
export function bulkSticky(): PastedSticky {
  const choices = useBoardStore.getState().railChoices;
  const choice = Object.hasOwn(choices, "sticky") ? choices["sticky"] : undefined;
  return viewOf("sticky")?.tool?.pasted?.(choice) ?? {};
}

/**
 * The port's ways to bring things in and out: Export, Import and Image (ADR-0117), and Bulk
 * mode's stickies (#655).
 */
function fileActions(
  controller: BoardController,
): Pick<
  BoardPort,
  | "exportBoard"
  | "importFiles"
  | "addImages"
  | "bulkStickies"
  | "images"
> {
  return {
    exportBoard: (picture) => controller.exportBoard(picture),
    importFiles: (folder) => controller.importFiles(folder),
    addImages: (at) => controller.openPictures(at),
    bulkStickies: (text) => void controller.clipboard.bulkStickies(text),
    images: {
      crop: (block) => controller.openCrop(block),
      replace: (block) => controller.replacePicture(block),
      replaceFromClipboard: () => void controller.pictureActions.replaceFromClipboard(),
      save: (block) => void controller.pictureActions.save(block),
      copyPicture: (block) => void controller.pictureActions.copy(block),
      altText: (block) => controller.openAltText(block),
    },
  };
}

/**
 * The Layers panel's open state, from the board store, and the controller's layer actions (#140).
 */
function layerActions(
  controller: BoardController,
):
  & Pick<
    BoardPort,
    | "layersOpen"
    | "setLayersOpen"
    | "framesOpen"
    | "setFramesOpen"
    | "setFramesView"
    | "showFrame"
    | "stepFrame"
    | "addFrameAfter"
    | "railLayout"
    | "chromeHidden"
    | "setChromeHidden"
    | "sidePanel"
    | "setSidePanel"
    | "pastIndex"
    | "viewPast"
    | "setActiveLayer"
    | "moveToLayer"
  >
  & CommentActions {
  return {
    get layersOpen() {
      return useBoardStore.getState().layersOpen;
    },
    setLayersOpen: (open) => useBoardStore.getState().setLayersOpen(open),
    get framesOpen() {
      return useBoardStore.getState().framesOpen;
    },
    setFramesOpen: (open) => useBoardStore.getState().setFramesOpen(open),
    setFramesView: (view) => useBoardStore.getState().setFramesView(view),
    showFrame: (id) => controller.showFrame(id),
    stepFrame: (step) => controller.stepFrame(step),
    addFrameAfter: (id) => void controller.addFrameAfter(id),
    railLayout: storeRailLayout(),
    get chromeHidden() {
      return useBoardStore.getState().chromeHidden;
    },
    setChromeHidden: (hidden) => useBoardStore.getState().setChromeHidden(hidden),
    get sidePanel() {
      return useBoardStore.getState().sidePanel;
    },
    setSidePanel: (view) => useBoardStore.getState().setSidePanel(view),
    get pastIndex() {
      return useBoardStore.getState().pastIndex;
    },
    viewPast: (index) => {
      const store = useBoardStore.getState();
      if (index !== null) store.setSidePanel("history");
      store.setPastIndex(index);
    },
    setActiveLayer: (name) => controller.setActiveLayer(name),
    moveToLayer: (name) => void controller.moveToLayer(name),
    ...commentActions(),
  };
}

/**
 * The port's comment members: whether the comment pins show, which picking the Comment tool turns
 * on (#209).
 */
type CommentActions = Pick<BoardPort, "commentsShown" | "setCommentsShown">;

/**
 * Whether comment pins show, from the board store (#209).
 */
function commentActions(): CommentActions {
  return {
    get commentsShown() {
      return useBoardStore.getState().commentsShown;
    },
    setCommentsShown: (shown) => useBoardStore.getState().setCommentsShown(shown),
  };
}

/**
 * What the chrome's view settings change: whether and how the grid draws, whether the minimap
 * shows, and what the wheel does (#149, #133, #2664).
 */
function viewActions(): Pick<
  BoardPort,
  "setGridVisible" | "setGridStyle" | "setMinimapVisible" | "setWheelChoice"
> {
  const store = () => useBoardStore.getState();
  return {
    setGridVisible: (visible) => store().setGridVisible(visible),
    setGridStyle: (style) => store().setGridStyle(style),
    setMinimapVisible: (visible) => store().showMinimap(visible),
    setWheelChoice: setWheelPreference,
  };
}

/**
 * What opens a panel or a sheet over the board: the shortcut sheet and the command palette (#493).
 */
function overlayActions(): Pick<
  BoardPort,
  "openShortcuts" | "toggleShortcuts" | "openCommandBar" | "nav" | "settings"
> {
  const store = () => useBoardStore.getState();
  return {
    openShortcuts: () => store().setShortcutsOpen(true),
    toggleShortcuts: () => store().setShortcutsOpen(!store().shortcutsOpen),
    openCommandBar: () => useAppStore.getState().setCommandBar(true),
    nav: navActions,
    settings: settingsNavigation,
  };
}

/**
 * Find on the board (#210). The agent chat is the AI agent plugin's, reached through its part of
 * the board (ADR-0382).
 */
function barActions(controller: BoardController): Pick<BoardPort, "find"> {
  return { find: controller.find };
}

/**
 * Editing a block, a line's label (#67), the block typed into or a table's selected cell (#1409),
 * through the controller.
 */
function editActions(
  controller: BoardController,
): Pick<
  BoardPort,
  | "edit"
  | "rename"
  | "headerKey"
  | "editLineLabel"
  | "canTypeInto"
  | "typeInto"
  | "editorKey"
  | "editorCommand"
  | "screenKey"
> {
  return {
    edit: (id) => controller.edit(id),
    rename: (id) => controller.rename(id),
    headerKey: (press, target) => controller.header.key(press, target),
    editLineLabel: (add) => controller.editLineLabel(add),
    canTypeInto: () => controller.canTypeInto(),
    typeInto: (text) => controller.typeInto(text),
    editorKey: (press) => controller.boardEditor.key(press),
    editorCommand: (command, input) => controller.boardEditor.command?.(command, input) ?? false,
    // A plugin's part that holds the whole screen takes every key first (ADR-0396).
    screenKey: (press) => controller.screenKey(press),
  };
}

/**
 * Selecting blocks and connectors through the controller, what the selection holds, and saying
 * something on the board.
 */
function selecting(
  controller: BoardController,
): Pick<
  BoardPort,
  | "select"
  | "selectConnectors"
  | "selectionSource"
  | "say"
  | "drawn"
  | "quickCreate"
  | "describeLine"
> {
  return {
    get drawn() {
      return controller.drawn;
    },
    select: (ids) => controller.select(ids),
    selectConnectors: (ids) => controller.selectConnectors(ids),
    describeLine: (id) => {
      const line = controller.connector(id);
      return line === undefined ? null : lineWords(line, (block) => controller.block(block));
    },
    selectionSource: () => controller.selectionSource(),
    say: (message) => controller.say(message),
    // The next block beside one, selected as a press on its dot leaves it (#1726).
    quickCreate: (block, side) => controller.quickCreate(block, side),
  };
}

/**
 * What stepping the vault for New sub board reads of the board shown and the vault (#1745).
 */
function subBoardHost(controller: BoardController): SubBoardStepHost {
  return {
    board: controller.board,
    has: (block) => controller.block(block) !== undefined,
    entries: () => useAppStore.getState().app?.entries ?? [],
    blocksOn: (document) => useAppStore.getState().app?.summaries?.[document]?.blocks ?? null,
    vault: async (command, input) => {
      const change = await controller.vaultCommand(command, input);
      if (change !== null) useAppStore.getState().setEntries(change.entries);
      return change;
    },
  };
}

/**
 * The board screen's port over its controller and the board store.
 */
export function boardPort(controller: BoardController): BoardPort {
  const store = () => useBoardStore.getState();
  // An undo or redo that has arrived steps the vault for the sub boards New sub board made.
  controller.afterStep = (step) => void steppedSubBoards(subBoardHost(controller), step);
  return {
    // The scene's state and gestures come from the controller; the chrome's from the store.
    get selection() {
      return controller.selection;
    },
    get busy() {
      return controller.busy;
    },
    get nudging() {
      return controller.nudging;
    },
    get editing() {
      return controller.edits.phase !== "idle";
    },
    get tool() {
      return controller.tool;
    },
    get toolLocked() {
      return controller.toolLocked;
    },
    ...toolActions(controller),
    get connectorSelection() {
      return controller.connectorSelection;
    },
    ...selecting(controller),
    ...selectionActions(controller),
    ...editActions(controller),
    ...viewPort(controller),
    ...allLinkActions(controller),
    history: (step) => void controller.history(step),
    get snapToGrid() {
      return controller.snapToGrid;
    },
    setSnapToGrid: (on) => controller.setSnapToGrid(on),
    get gridVisible() {
      return store().gridVisible;
    },
    get minimapVisible() {
      return minimapShows(store());
    },
    ...viewActions(),
    ...overlayActions(),
    ...layerActions(controller),
    openMenu: () => controller.openMenu(),
    ...barActions(controller),
    ...fileActions(controller),
    get canGoBack() {
      return useAppStore.getState().wayBack.length > 0;
    },
    back: () => void useAppStore.getState().goBack(),
    links: controllerLinks(controller),
    run: (calls) => void controller.run(calls),
  };
}

/**
 * Copy link, Go to block, Link to and Open link through the controller (#225, #226), Open link
 * going to blocks the way Go to block does.
 */
function allLinkActions(
  controller: BoardController,
): Pick<
  BoardPort,
  | "copyLink"
  | "copyId"
  | "goTo"
  | "editLink"
  | "followLink"
  | "openAddress"
  | "eyedropper"
  | "playEmbed"
  | "stopEmbed"
> {
  const blockLinks = blockLinkActions(controller);
  return { ...blockLinks, ...linkingActions(controller, blockLinks.goTo) };
}
