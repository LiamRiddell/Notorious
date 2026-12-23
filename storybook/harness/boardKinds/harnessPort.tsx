/// <reference lib="dom" />
/**
 * @module
 *
 * The port the harness gives the board controller's parts, and the keys it listens to.
 */
import { messageText } from "../../../packages/app/src/boardMessage.ts";
import { type BoardScene, centeredCamera, fitPlanOf, type Tool } from "@notorious/canvas";
import { FRAME, isBlockKind } from "@notorious/model/blocks";
import { inkStyle } from "../../../packages/app/src/inkDrawing.ts";
import { navActions } from "../../../packages/app/src/navigation.ts";
import { settingsNavigation } from "../../../packages/app/src/settingsNavigation.ts";
import { linePresetStyle, lineSnapStep } from "../../../packages/app/src/linePresets.ts";
import { addChosenPictures, harnessImageActions } from "../pictureAddHarness.ts";
import { setWheelPreference } from "../../../packages/app/src/wheelPreference.ts";
import type { EditController } from "../../../packages/app/src/editing/editController/editController.ts";
import {
  activationOf,
  addedRequest,
  enterRequest,
  typedRequest,
} from "../../../packages/app/src/editing/entryRequests.ts";
import { harnessHeader, harnessRoom } from "../headerHarness.ts";
import { addWithoutPoint } from "../keyboardPlace.ts";
import { pickTool } from "../../../packages/app/src/boardPort.ts";
import { copyStyle, pasteStyle } from "../../../packages/app/src/styleClipboard.ts";
import { applyPreset, namePreset } from "../../../packages/app/src/stylePresets.ts";
import { HARNESS_PRESET_PORT } from "../fakePresets.ts";
import { resetDefaultStyle, setDefaultLine } from "../../../packages/app/src/lastStyles.ts";
import { focusContextToolbar } from "../../../packages/app/src/toolbarFocus.ts";
import { cycleRegion } from "../../../packages/app/src/boardFocus.ts";
import { Duplicator } from "../../../packages/app/src/duplicates.ts";
import { moveToLayerCall } from "../../../packages/app/src/boardLayers.ts";
import { sceneStepHost, showStep } from "../../../packages/app/src/historyStep.ts";
import {
  changeableSelection,
  lockedHint,
  toggleSelectionLock,
  unlockedOf,
} from "../../../packages/app/src/lockSelection.ts";
import { stepSelectionFontSize } from "../../../packages/app/src/blocks/shared/fontSizes.ts";
import {
  colorInEdit,
  colorSelection,
  formatInEdit,
  formatSelection,
  listInEdit,
} from "../../../packages/app/src/textFormat.ts";
import {
  type CollapseHost,
  collapseInFrame,
  collapseSelection,
} from "../../../packages/app/src/collapseSelection.ts";
import { selectContents } from "../../../packages/app/src/frameContents.ts";
import { frameSelection } from "../../../packages/app/src/frameSelection.ts";
import { sceneSelectionSource } from "../../../packages/app/src/selectionSource.ts";
import {
  type RemovalHost,
  removeSelection,
  unwrapSelection,
} from "../../../packages/app/src/frameRemoval.ts";
import { CLIPBOARD_REFUSED, IN_PLACE } from "../../../packages/app/src/boardClipboard.ts";
import {
  PLAIN_PASTE_COMMAND,
  readClipboardText,
} from "../../../packages/app/src/editing/pasteEditing.ts";
import { moveBlocks, newItemId, reshapeBlocks } from "../../../packages/app/src/edits.ts";
import { fitNoteHeightsSafely } from "../../../packages/app/src/noteFit.ts";
import { listenToBoardKeys } from "../../../packages/app/src/keyboard/boardKeys.ts";
import type { BoardPort } from "../../../packages/app/src/pageCommands/pageCommandTypes.ts";
import type { PageCommands } from "../../../packages/app/src/pageCommands/pageCommands.ts";
import {
  dismissBoardParts,
  eachBoardPart,
  makeBoardParts,
} from "../../../packages/app/src/plugins/pageComposition.ts";
import { partsFollow, partsScreenKey } from "../../../packages/app/src/plugins/boardPartScreen.ts";
import { harnessPartHost, harnessSnapshot } from "../pluginPartHost.ts";
import { minimapShows, useBoardStore } from "../../../packages/app/src/store/boardStore.ts";
import { useAppStore } from "../../../packages/app/src/store/appStore.ts";
import type { FakeBoard } from "../fakeBoard/fakeBoard.ts";
import { FakeVault } from "../fakeVault.ts";
import { harnessLineLabel } from "./harnessEditing.tsx";
import {
  harnessBlockLinks,
  harnessClipboard,
  harnessDefaultsHost,
  harnessFrames,
  harnessLinking,
  harnessLinks,
  type HarnessPortParts,
  harnessStyleHost,
  NO_FIND,
} from "./harnessMenusAndLinks.tsx";

/**
 * The harness's `BoardPort` over its scene and fake board: what the app's port does over the
 * board controller and the store, so the app's command runner and shortcut dispatcher drive a
 * story exactly as they drive the app.
 */
export function harnessPort(
  scene: BoardScene,
  fake: FakeBoard,
  edits: EditController,
  parts: HarnessPortParts,
): BoardPort {
  const one = () => scene.selection.length === 1 ? scene.selection[0] : undefined;
  const vault = parts.vault ?? new FakeVault(undefined);
  const store = () => useBoardStore.getState();
  // The plugin packages' parts of this board, made as the board controller makes them; with no
  // one to send to, a send does nothing (ADR-0364).
  const plugins = parts.plugins ??
    makeBoardParts(harnessPartHost(scene, (text) => fake.say(text), {
      select: (ids) => fake.select(ids),
    }));
  // Duplicates go through the app's own duplicator, an Alt drag's drop included.
  const duplicates = new Duplicator({
    selection: () => scene.selection,
    block: (id) => scene.block(id),
    editing: () => edits.phase !== "idle",
    lockedBy: (id) => scene.lockedBy(id),
    run: (calls) => Promise.resolve(fake.runForCreated(calls)),
    selectAndShow: (ids) => {
      fake.select(ids);
      scene.revealBlocks(ids);
    },
    say: (message) => fake.say(messageText(message)),
    now: () => performance.now(),
  });
  fake.onDuplicate = (ids, offset) => void duplicates.duplicate({ blocks: ids, offset });
  // The selection's blocks an action may change, as the app's controller reads them (#136).
  const changeable = () =>
    changeableSelection(
      scene.selection,
      (id) => scene.block(id),
      (message) => fake.say(messageText(message)),
    );
  const clipboard = harnessClipboard(
    scene,
    fake,
    edits,
    (board, blocks) => parts.command?.("app.view.go_to", { board, blocks }),
  );
  const blockLinks = harnessBlockLinks(
    scene,
    fake,
    clipboard,
    vault,
    (board, blocks) => partsFollow(plugins, board, blocks),
  );
  parts.clipboard?.(clipboard);
  const removalHost = (): RemovalHost => ({
    selection: () => scene.selection,
    connectorSelection: () => scene.connectorSelection,
    blocks: () => fake.blocks(),
    connectors: () => fake.connectors(),
    changeable,
    select: (ids) => fake.select(ids),
    selectConnectors: (ids) => scene.setConnectorSelection(ids),
    run: (calls) => Promise.resolve(fake.run(calls)),
    say: (message, action) => fake.say(messageText(message), action),
    undo: () => void fake.history("undo"),
  });
  const collapseHost = (): CollapseHost => ({
    selection: scene.selection,
    blocks: () => scene.blocks(),
    block: (id) => scene.block(id),
    run: (calls) => Promise.resolve(fake.run(calls)),
    say: (message) => fake.say(messageText(message)),
    concealed: (id) => scene.concealed(id),
  });
  return {
    get selection() {
      return scene.selection;
    },
    get connectorSelection() {
      return scene.connectorSelection;
    },
    selectConnectors: (ids) => scene.setConnectorSelection(ids),
    // The groups plugin's Group and Ungroup read the fake board's blocks, as the app's (#188).
    drawn: { block: (id) => scene.block(id), blocks: () => fake.blocks() },
    get editing() {
      return edits.phase !== "idle";
    },
    get busy() {
      return scene.busy;
    },
    get nudging() {
      return scene.nudging;
    },
    get tool() {
      return scene.tool;
    },
    // The fake board keeps the tool's flyout choice, as the app's controller does (#63).
    get toolLocked() {
      return scene.toolLocked;
    },
    setTool: (tool: Tool, variant?: string, locked?: boolean) =>
      pickTool(
        {
          setTool: (picked: Tool, choice?: string, lock?: boolean) => {
            fake.chooseTool(picked, choice);
            // The pen's line is drawn in its choice's style, as the app's controller sets it (#167).
            scene.setInkStyle(
              isBlockKind(picked) ? inkStyle(picked, choice) : {},
            );
            // The line tool's preset shows the line being drawn and holds a divider (#73).
            const preset = picked === "connect" ? choice : undefined;
            scene.setPreviewLineStyle(linePresetStyle(preset) ?? {});
            scene.setLineSnap(lineSnapStep(preset));
            scene.setTool(picked, lock);
          },
        },
        tool,
        variant,
        locked,
      ),
    lockTool: (locked: boolean) => scene.setTool(scene.tool, locked),
    focusToolbar: () => {
      parts.summonToolbar?.();
      return focusContextToolbar();
    },
    cycleRegion: (direction: 1 | -1) => cycleRegion(direction, document.activeElement),
    closeOverlay: () => {
      // Escape stops the eyedropper before anything else (#220), as the app's port does.
      if (store().picking !== null) {
        store().setPicking(null);
        return true;
      }
      const flyout = store().flyout !== null;
      if (flyout) store().openFlyout(null);
      return parts.closeMenu() || flyout;
    },
    cancelGesture: () => scene.cancelGesture(),
    closePeek: () => scene.closePeek(),
    select: (ids) => fake.select(ids),
    // The selection commands read the scene as the app's controller does (ADR-0101), so Select
    // all leaves out what is locked and what a frame hides (#128).
    selectionSource: () => sceneSelectionSource(scene),
    say: (message) => fake.say(messageText(message)),
    // Alt+Shift and an arrow make the next block as a press on the dot does (#1726).
    quickCreate: (block, side) => fake.events().quickCreate?.(block, side),
    // Delete and unwrap run the app's own code over the fake board (#142).
    removeSelection: () => void removeSelection(removalHost()),
    unwrapSelection: () => void unwrapSelection(removalHost()),
    duplicate: (direction, repeat) =>
      void duplicates.duplicate(
        direction === undefined ? {} : { direction },
        repeat,
      ),
    toggleLock: () =>
      void toggleSelectionLock({
        selection: () => scene.selection,
        block: (id) => scene.block(id),
        connectorSelection: () => scene.connectorSelection,
        connector: (id) => scene.connector(id),
        run: (calls) => Promise.resolve(fake.run(calls)),
      }),
    stepFontSize: (step) =>
      void stepSelectionFontSize({
        selection: () => scene.selection,
        block: (id) => scene.block(id),
        run: (calls) => Promise.resolve(fake.run(calls)),
      }, step),
    // As the app's controller does: in the field being edited (a note's as Markdown, #203),
    // else over the selection (#170).
    formatText: (mark) => {
      if (formatInEdit(edits, mark)) return;
      void formatSelection({
        selection: () => scene.selection,
        block: (id) => scene.block(id),
        run: (calls) => Promise.resolve(fake.run(calls)),
      }, mark);
    },
    // As the app's controller does: in the field being edited, else over the selection (#211).
    colorText: (mark, value) => {
      if (colorInEdit(edits, mark, value)) return;
      void colorSelection(
        {
          selection: () => scene.selection,
          block: (id) => scene.block(id),
          run: (calls) => Promise.resolve(fake.run(calls)),
        },
        mark,
        value,
      );
    },
    // As the app's controller does: the edited text's link field (#170), or a note's link (#203).
    editTextLink: () => void (edits.links.open() || edits.markdown("link")),
    // As the app's controller does: the clipboard's plain text into the field being edited (#204).
    pastePlainText: () => {
      if (edits.phase !== "editing") return;
      void readClipboardText().then((text) => {
        if (text === null) fake.say(CLIPBOARD_REFUSED);
        else edits.pastePlain(text);
      });
    },
    // The edited text block's lines made list items or plain (#170); a note's markers (#203).
    listText: (list) => void listInEdit(edits, list),
    // Markdown written into the note being edited (#203).
    markdownText: (format) => void edits.markdown(format),
    frameSelection: () =>
      void frameSelection({
        selection: () => scene.selection,
        block: (id) => scene.block(id),
        run: (calls) => Promise.resolve(fake.run(calls)),
        select: (ids) => fake.select(ids),
        editName: (id) => fake.edit(id, addedRequest(FRAME.kind)),
        say: (message) => fake.say(messageText(message)),
      }, newItemId("b")),
    collapseSelection: (mode) => void collapseSelection(collapseHost(), mode),
    collapseInFrame: () => void collapseInFrame(collapseHost()),
    selectContents: () =>
      selectContents({
        selection: scene.selection,
        blocks: () => scene.blocks(),
        block: (id) => scene.block(id),
        select: (ids) => fake.select(ids),
        say: (message) => fake.say(messageText(message)),
        concealed: (id) => scene.concealed(id),
      }),
    // The arranging plugin's arrange, flip, align and distribute (ADR-0376), over the fake board
    // as the app's controller runs them.
    selectionEdits: {
      unlocked: () => unlockedOf(scene.selection, (id) => scene.block(id)),
      changeable,
      write: (calls) => Promise.resolve(fake.runForChange(calls)),
      lockedHint: () => lockedHint(),
    },
    copy: (cut) => clipboard.request(cut ? "cut" : "copy"),
    // Copy style and Paste style (#127), as the app's port runs them.
    copyStyle: () => copyStyle(harnessStyleHost(scene, fake)),
    pasteStyle: () => pasteStyle(harnessStyleHost(scene, fake)),
    // Save style as preset and Apply preset (#223), over the harness vault's presets.
    savePreset: () => namePreset(harnessStyleHost(scene, fake)),
    applyPreset: (id) => applyPreset(harnessStyleHost(scene, fake), HARNESS_PRESET_PORT, id),
    resetDefaultStyle: () => resetDefaultStyle(harnessDefaultsHost(scene, fake)),
    setDefaultLine: () => setDefaultLine(harnessDefaultsHost(scene, fake)),
    paste: (at) => void clipboard.pasteFromSystem(at),
    pasteInPlace: () => void clipboard.pasteFromSystem(IN_PLACE),
    // A block dropped from the rail is added as the fake board's tool adds one (#534).
    addBlock: (kind, at, variant) =>
      at === undefined
        ? addWithoutPoint(scene, fake, parts.insets, kind, variant)
        : fake.addChosen(kind, at, variant),
    bulkStickies: (text) => void clipboard.bulkStickies(text),
    copyImage: (theme) => void clipboard.copyImage(theme),
    // Ctrl+Shift+V: a paste in place on the board, a plain paste while editing (#204).
    clipboardKey: (command) => {
      clipboard.keyPressed(command);
      if (command === PLAIN_PASTE_COMMAND) edits.armPlainPaste();
    },
    nudge: (dx, dy, held) => {
      // An arrow's press or repeat shows until the key comes up, as the controller's (#1398).
      if (held !== undefined) {
        scene.holdNudge(() => scene.moving(changeable()), dx, dy, held.key, held.repeat);
        return;
      }
      scene.endNudge();
      const moves = scene.moving(changeable()).flatMap((id) => {
        const block = scene.block(id);
        return block === undefined ? [] : [{ id, x: block.x + dx, y: block.y + dy }];
      });
      fake.run(moveBlocks(moves, scene.blocks()));
    },
    editLineLabel: (add) => harnessLineLabel(scene, fake, add),
    edit: (id) => {
      // Enter on a board link opens its board, as in the app, in place of an edit.
      const call = activationOf(scene.block(id));
      if (call === null) return edits.enter({ item: "block", id }, enterRequest(scene.block(id)));
      parts.command?.(call.command, call.input);
      return true;
    },
    // F2 and Tab into the header's buttons (§3.4), the app's own over this scene.
    ...harnessHeader(scene, edits, { command: parts.command, openMenu: parts.openMenu }),
    canTypeInto: () => {
      const id = one();
      return id !== undefined && edits.phase === "idle" &&
        typedRequest(scene.block(id), "") !== null;
    },
    typeInto: (text) => {
      const id = one();
      const request = typedRequest(scene.block(id ?? ""), text);
      return id !== undefined && request !== null &&
        edits.enter({ item: "block", id }, request);
    },
    editorKey: (press) => parts.cells?.key(press) ?? false,
    editorCommand: (command, input) => parts.cells?.command(command, input) ?? false,
    // A plugin's part that holds the whole screen takes every key first, as in the app.
    screenKey: (press) => partsScreenKey(plugins, press),
    panBy: (dx, dy) => scene.panBy(dx, dy),
    showBlocks: (ids) => scene.revealBlocks(ids),
    centerOn: (point) => scene.glideTo(centeredCamera(scene.camera, scene.viewport, point)),
    personMoved: () => eachBoardPart(plugins, (part) => part.personMoved?.()),
    dismissParts: () => dismissBoardParts(plugins),
    // A plugin package's part, such as the board timer (#993), runs as the app's does.
    part: (plugin) => {
      // The tags plugin's part reads the fake board's tags as they are now (#987).
      if (plugin === "tags") plugins.get(plugin)?.loaded?.(harnessSnapshot(fake.tags()));
      return plugins.get(plugin);
    },
    viewport: () => ({
      width: parts.canvas()?.clientWidth ?? 0,
      height: parts.canvas()?.clientHeight ?? 0,
    }),
    // A step or a glide tells the zoom card where it is heading, as the board controller does.
    zoomStep: (direction, anchor) => {
      scene.zoomStep(direction, typeof anchor === "object" ? anchor : undefined);
      useBoardStore.getState().setZoomTarget(scene.zoomTarget);
    },
    zoomTo: (zoom, anchor) => {
      scene.zoomTo(zoom, anchor);
      useBoardStore.getState().setZoomTarget(scene.zoomTarget);
    },
    fit: (selection) => scene.fit(selection, harnessRoom(scene, parts.insets)),
    // The harness's boards keep no start view.
    hasStartView: false,
    goToStartView: () => {},
    visibleRect: () => null,
    // A step selects what it changed and says when that is off screen, as the app does (#196).
    history: (step) =>
      void edits.settled().then(() => {
        if (!fake.history(step)) return;
        const host = sceneStepHost(
          scene,
          (ids) => fake.select(ids),
          (text, action) => fake.say(messageText(text), action),
        );
        showStep(host, step, fake.stepped, []);
      }),
    get snapToGrid() {
      return scene.snapToGrid;
    },
    setSnapToGrid: (on) => scene.setSnapToGrid(on),
    setConnectorPreviewStyle: (style) => scene.setPreviewLineStyle(style),
    get gridVisible() {
      return store().gridVisible;
    },
    setGridVisible: (visible) => store().setGridVisible(visible),
    setGridStyle: (style) => store().setGridStyle(style),
    setWheelChoice: setWheelPreference,
    get minimapVisible() {
      return minimapShows(store());
    },
    setMinimapVisible: (visible) => store().showMinimap(visible),
    openShortcuts: () => store().setShortcutsOpen(true),
    toggleShortcuts: () => store().setShortcutsOpen(!store().shortcutsOpen),
    get layersOpen() {
      return store().layersOpen;
    },
    setLayersOpen: (open) => store().setLayersOpen(open),
    get commentsShown() {
      return store().commentsShown;
    },
    setCommentsShown: (shown) => store().setCommentsShown(shown),
    ...harnessFrames(scene, fake),
    get sidePanel() {
      return store().sidePanel;
    },
    setSidePanel: (view) => store().setSidePanel(view),
    get pastIndex() {
      return store().pastIndex;
    },
    viewPast: (index) => {
      if (index !== null) store().setSidePanel("history");
      store().setPastIndex(index);
    },
    setActiveLayer: (name) => fake.setActiveLayer(name),
    moveToLayer: (name) => {
      const blocks = changeable();
      if (blocks.length > 0) fake.run([moveToLayerCall(blocks, name)]);
    },
    openMenu: parts.openMenu,
    find: parts.find ?? NO_FIND,
    openCommandBar: () => useAppStore.getState().setCommandBar(true),
    nav: navActions,
    settings: settingsNavigation,
    exportBoard: (picture) => {
      if (picture === undefined) return fake.say("Export board");
      fake.say(
        `Export picture of ${picture.blocks?.join(" ") ?? "the selection"}`,
      );
    },
    importFiles: () => fake.say("Import"),
    addImages: (at) =>
      void addChosenPictures(
        scene,
        fake,
        parts.vault ?? new FakeVault(undefined),
        at,
      ),
    images: harnessImageActions(scene, fake, vault),
    // The way back is the app's own list (#1253), kept in the app store.
    get canGoBack() {
      return useAppStore.getState().wayBack.length > 0;
    },
    back: () => void useAppStore.getState().goBack(),
    links: harnessLinks(scene, fake, vault),
    ...blockLinks,
    // Fit height to content stores the height the scene's card measured, as the app's port does
    // (#3281), as one change on the fake board.
    fitNoteHeight: (id) =>
      void fitNoteHeightsSafely({
        selection: scene.selection,
        editing: () => edits.phase !== "idle",
        block: (each) => scene.block(each),
        plan: (ids) => fitPlanOf(scene, ids),
        run: (changes) => Promise.resolve(fake.run(reshapeBlocks(changes, fake.blocks()))),
        say: (message) => fake.say(messageText(message)),
      }, id),
    ...harnessLinking(scene, fake, blockLinks.goTo),
    run: (calls) => void fake.run(calls),
  };
}

/**
 * Whether the story's board has its "Single-key shortcuts" preference on: the page's
 * `data-single-keys` attribute, which a play sets to "off" to turn them off.
 */
export function singleKeysOn(): boolean {
  return document.documentElement.dataset["singleKeys"] !== "off";
}

/**
 * Listens to the page's keys through the app's own dispatcher and command runner, as the board
 * screen does. Answers the stop.
 */
export function listenToHarnessKeys(
  port: BoardPort,
  commands: PageCommands,
  fake: FakeBoard,
): () => void {
  return listenToBoardKeys(port, commands, {
    singleKeys: singleKeysOn,
    say: (message) => fake.say(messageText(message)),
  });
}
