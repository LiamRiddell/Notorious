/**
 * @module
 *
 * The view handlers of the page commands: zoom, find, images, marks and stepping back.
 */
import { lockableTool } from "@notorious/canvas";
import { toolIsOn } from "../pagePlugins.ts";
import { type BoardLinkCommandName } from "../boardLinkHandlers.ts";
import { type ExportViewCommandName } from "../exportViewHandlers.ts";
import { addFromKeyboard, keyboardAdds } from "../keyboardAdd.ts";
import { enterGroup } from "../groupEntry.ts";
import { runSelection } from "../runSelection.ts";
import { ownField } from "@notorious/validation";
import { isGroupKind, storedMarkValue } from "@notorious/model/blocks";
import {
  ADD_BLOCK_INPUT,
  BLOCK_RELOAD_INPUT,
  CENTER_INPUT,
  type ColorMark,
  type CommandRegistry,
  COPY_LINK_INPUT,
  DUPLICATE_INPUT,
  enteredGroup,
  EYEDROPPER_INPUT,
  FIND_OPEN_INPUT,
  FIND_SET_INPUT,
  FONT_SIZE_STEP_INPUT,
  GO_TO_INPUT,
  GRID_INPUT,
  IMAGE_BLOCK_INPUT,
  IMAGE_PICKED_INPUT,
  IMAGE_PLACE_INPUT,
  LINK_BLOCK_INPUT,
  LINK_FOLLOW_INPUT,
  NAV_GO_INPUT,
  NAV_NEW_WINDOW_INPUT,
  NAV_OPEN_INPUT,
  NAV_PANEL_INPUT,
  NAV_SWITCH_INPUT,
  NUDGE_INPUT,
  PAN_INPUT,
  PASTE_INPUT,
  SETTINGS_FIND_INPUT,
  SETTINGS_OPEN_INPUT,
  SHOWN_INPUT,
  SNAP_INPUT,
  TEXT_COLOR_INPUT,
  TEXT_FORMAT_INPUT,
  TEXT_LIST_INPUT,
  TEXT_MARKDOWN_INPUT,
  TOOL_INPUT,
  TOOL_LOCK_INPUT,
  type ViewCommandName,
  WHEEL_INPUT,
  ZOOM_ANY_INPUT,
  ZOOM_INPUT,
  ZOOM_LIMITS,
  ZOOM_STEP_INPUT,
} from "@notorious/commands";
import { reloadBlock } from "../blocks/blockBoundary.tsx";
import { SHELL_VIEW_HANDLERS } from "../shellViewHandlers.ts";
import type { BoardPort, ViewHandler } from "./pageCommandTypes.ts";
import { PAGE_REGISTRY, PageCommandError } from "./pageCommands.ts";

// The image a command names, or none for the one selected image (#1896).
const pickedImage = (input: unknown) => IMAGE_PICKED_INPUT.read(input, "input").block;

/**
 * Whether anything is selected.
 */
const someSelected = (_: unknown, port: BoardPort) =>
  port.selection.length > 0 || port.connectorSelection.length > 0;

/**
 * Whether the find bar is open, which its steps need.
 */
const findOpen = (_: unknown, port: BoardPort) => port.find.isOpen;

/**
 * The first step back that applies: an open menu, a gesture, a tool other than Select (the
 * selection kept), then the selection, with `board.selection.clear` (#156, the Escape order).
 */
function stepBack(port: BoardPort, registry: CommandRegistry): void {
  // A held arrow nudge drops first, with nothing sent, whatever else is open (#1398).
  if (port.nudging && port.cancelGesture()) return;
  // Hidden controls come back first (#207), then the More tools panel closes.
  if (port.chromeHidden) {
    port.setChromeHidden(false);
    return;
  }
  if (port.railLayout.panelOpen) {
    port.railLayout.setPanelOpen(false);
    return;
  }
  if (
    port.closePeek() || port.closeOverlay() || port.find.close() || port.cancelGesture() ||
    port.dismissParts()
  ) return;
  if (port.tool !== "select") {
    port.setTool("select");
    return;
  }
  // Inside a group, Escape steps out to the group first, one level each time (#189).
  const inside = enteredGroup(port.selectionSource(), port.selection) !== null;
  const step = registry.selection(inside ? "board.selection.parent" : "board.selection.clear");
  if (step !== undefined) runSelection(port, step, {});
}

/**
 * `app.view.zoom`: one step along the ladder, or a level in percent kept within the limits,
 * about the anchor given or the middle; refused unless exactly one of step and to is given.
 */
function zoomAny(input: unknown, port: BoardPort): void {
  const { step, to, anchor } = ZOOM_ANY_INPUT.read(input, "input");
  if ((step === undefined) === (to === undefined)) {
    throw new PageCommandError("app.view.zoom takes exactly one of step and to");
  }
  if (step !== undefined) {
    port.zoomStep(step, anchor ?? "center");
    return;
  }
  const level = Math.min(ZOOM_LIMITS.max, Math.max(ZOOM_LIMITS.min, (to ?? 100) / 100));
  port.zoomTo(level, anchor);
}

/**
 * The handler of a command that moves the view: the person's own move stops following another
 * person's view first (#153), so the next change of theirs does not pull the view back.
 */
function ownMove(handler: ViewHandler): ViewHandler {
  return {
    ...handler,
    run: (input, port, options) => {
      port.personMoved();
      handler.run(input, port, options);
    },
  };
}

/**
 * `app.text.color`'s value as the board stores it (#211): a palette color's name, or `#rrggbb`
 * in lower case, read by the model's one rule; refused by name for anything else, so a prototype
 * name or CSS with more after it never reaches an editor or the board.
 */
function markColor(mark: ColorMark, value: string): string {
  const stored = storedMarkValue(mark, value);
  if (!stored.ok || typeof stored.value !== "string") {
    throw new PageCommandError(
      `app.text.color: ${stored.ok ? "not a color" : stored.message}`,
    );
  }
  return stored.value;
}

// Each handler reads its input through the command's own schema, which has already accepted it.
/**
 * Each view command's handler. Typed over every view command's name, so a view command with no
 * handler fails to compile.
 */
export const VIEW_HANDLERS: Readonly<
  Record<Exclude<ViewCommandName, BoardLinkCommandName | ExportViewCommandName>, ViewHandler>
> = {
  "app.tool.set": {
    // A tool of a plugin that is off is no tool: its key and its palette row do nothing.
    available: (input) => toolIsOn(ownField(input, "tool")),
    run: (input, port) => {
      const read = TOOL_INPUT.read(input, "input");
      // The Comment tool needs the pins it places among, so it shows them if hidden (#209).
      if (read.tool === "comment" && !port.commentsShown) port.setCommentsShown(true);
      port.setTool(read.tool, read.variant, read.locked === true);
    },
  },
  "app.tool.lock": {
    run: (input, port) => {
      // Select and Hand are never one-time: there is nothing to lock.
      if (!lockableTool(port.tool)) return;
      const locked = TOOL_LOCK_INPUT.read(input, "input").locked ?? !port.toolLocked;
      port.lockTool(locked);
    },
  },
  "app.board.escape": { run: (_, port) => stepBack(port, PAGE_REGISTRY) },
  "app.selection.remove": { run: (_, port) => port.removeSelection(), available: someSelected },
  "app.selection.copy": { run: (_, port) => port.copy(false), available: someSelected },
  "app.selection.copy_style": { run: (_, port) => void port.copyStyle(), available: someSelected },
  "app.selection.paste_style": {
    run: (_, port) => void port.pasteStyle(),
    available: someSelected,
  },
  "app.selection.cut": { run: (_, port) => port.copy(true), available: someSelected },
  "app.style.reset_default": {
    run: (_, port) => void port.resetDefaultStyle(),
    available: someSelected,
  },
  "app.block.reload": {
    run: (input) => reloadBlock(BLOCK_RELOAD_INPUT.read(input, "input").block),
  },
  "app.board.paste": { run: (input, port) => port.paste(PASTE_INPUT.read(input, "input").at) },
  "app.board.paste_in_place": { run: (_, port) => port.pasteInPlace() },
  "app.board.add": {
    run: (input, port) => {
      const { kind, at, variant } = ADD_BLOCK_INPUT.read(input, "input");
      port.addBlock(kind, at, variant);
    },
  },
  // Always available, so Ctrl+D never reaches the webview and Alt with Left or Right never goes
  // back or forward; with an edit open the duplicate does nothing. With nothing selected, Alt
  // with Right or Left goes to the next or previous frame instead (#104).
  "app.selection.duplicate": {
    run: (input, port, options) => {
      const direction = DUPLICATE_INPUT.read(input, "input").direction;
      const step = direction === "right" ? 1 : direction === "left" ? -1 : 0;
      if (step !== 0 && port.selection.length === 0 && !port.editing) port.stepFrame(step);
      else port.duplicate(direction, options.repeat === true);
    },
  },
  ...SHELL_VIEW_HANDLERS,
  "app.view.toggle_chrome": {
    run: (input, port) =>
      port.setChromeHidden(!(SHOWN_INPUT.read(input, "input").visible ?? port.chromeHidden)),
  },
  "app.activity.toggle": {
    run: (input, port) => {
      const shown = SHOWN_INPUT.read(input, "input").visible ?? port.sidePanel !== "activity";
      port.setSidePanel(shown ? "activity" : port.sidePanel === "activity" ? null : port.sidePanel);
    },
  },
  "app.selection.lock": {
    run: (_, port) => port.toggleLock(),
    available: someSelected,
  },
  // Always available, so Ctrl+U never opens the webview's page source; with nothing selected and
  // no edit open it does nothing.
  "app.text.format": {
    run: (input, port) => port.formatText(TEXT_FORMAT_INPUT.read(input, "input").mark),
  },
  // A value that is no color (a prototype name, CSS with more after it) is refused by name.
  "app.text.color": {
    run: (input, port) => {
      const { mark, value } = TEXT_COLOR_INPUT.read(input, "input");
      port.colorText(mark, value === null ? null : markColor(mark, value));
    },
  },
  "app.text.link": {
    run: (_, port) => port.editTextLink(),
  },
  // Run from the palette or a menu; its key is the browser's own, read from its paste event.
  "app.text.paste_plain": {
    run: (_, port) => port.pastePlainText(),
    available: (_, port) => port.editing,
  },
  "app.text.list": {
    run: (input, port) => port.listText(TEXT_LIST_INPUT.read(input, "input").list),
  },
  "app.text.markdown": {
    run: (input, port) => port.markdownText(TEXT_MARKDOWN_INPUT.read(input, "input").format),
  },
  "app.selection.font_size": {
    run: (input, port) => port.stepFontSize(FONT_SIZE_STEP_INPUT.read(input, "input").step),
    available: someSelected,
  },
  "app.selection.contents": {
    run: (_, port) => port.selectContents(),
    available: someSelected,
  },
  "app.selection.toggle_collapse": {
    run: (_, port) => port.collapseSelection("toggle"),
    available: someSelected,
  },
  "app.selection.collapse": {
    run: (_, port) => port.collapseSelection("collapse"),
    available: someSelected,
  },
  "app.selection.expand": {
    run: (_, port) => port.collapseSelection("expand"),
    available: someSelected,
  },
  "app.region.next": { run: (_, port) => port.cycleRegion(1) },
  "app.region.previous": { run: (_, port) => port.cycleRegion(-1) },
  "app.toolbar.focus": { run: (_, port) => port.focusToolbar(), available: someSelected },
  "app.selection.edit": {
    run: (_, port) => {
      const [only] = port.selection;
      // Enter on one line alone opens its label (#67).
      if (only === undefined && port.connectorSelection.length === 1) {
        port.editLineLabel(false);
        return;
      }
      // With nothing selected and a kind's add tool armed, Enter makes one (#1891).
      if (only === undefined) return void addFromKeyboard(port);
      // Enter on a group enters it, its first member selected (#1822); any other block edits.
      if (isGroupKind(port.selectionSource().item(only)?.kind)) enterGroup(port, only);
      else port.edit(only);
    },
    available: (_, port) =>
      port.selection.length === 1 ||
      (port.selection.length === 0 && port.connectorSelection.length === 1) ||
      keyboardAdds(port),
  },
  "app.selection.rename": {
    run: (_, port) => {
      const [only] = port.selection;
      if (only !== undefined) port.rename(only);
    },
    available: (_, port) => port.selection.length === 1,
  },
  "app.selection.nudge": {
    // From a key, the nudge is held until the key comes up (#1398); asked for any other way, it
    // lands at once.
    run: (input, port, options) => {
      const { x, y } = NUDGE_INPUT.read(input, "input");
      const { key, repeat } = options;
      port.nudge(x, y, key === undefined ? undefined : { key, repeat: repeat === true });
    },
    available: someSelected,
  },
  "app.view.center_on": ownMove({
    run: (input, port) => port.centerOn(CENTER_INPUT.read(input, "input")),
  }),
  "app.view.pan": ownMove({
    run: (input, port) => {
      const { x, y, unit } = PAN_INPUT.read(input, "input");
      const scale = unit === "viewport" ? port.viewport() : { width: 1, height: 1 };
      port.panBy(x * scale.width, y * scale.height);
    },
  }),
  "app.view.zoom_in": ownMove({
    run: (input, port) =>
      port.zoomStep("in", ZOOM_STEP_INPUT.read(input, "input").anchor ?? "pointer"),
  }),
  "app.view.zoom_out": ownMove({
    run: (input, port) =>
      port.zoomStep("out", ZOOM_STEP_INPUT.read(input, "input").anchor ?? "pointer"),
  }),
  "app.view.zoom": ownMove({ run: (input, port) => zoomAny(input, port) }),
  "app.view.zoom_to": ownMove({
    run: (input, port) => port.zoomTo(ZOOM_INPUT.read(input, "input").zoom),
  }),
  "app.view.fit": ownMove({ run: (_, port) => port.fit(false) }),
  "app.view.fit_selection": ownMove({ run: (_, port) => port.fit(true), available: someSelected }),
  "app.view.home": ownMove({
    run: (_, port) => port.goToStartView(),
    available: (_, port) => port.hasStartView,
  }),
  "app.view.grid": {
    run: (input, port) => {
      // A style wins; else shown or hidden; else G's switch between hidden and the last style.
      const read = GRID_INPUT.read(input, "input");
      if (read.style !== undefined) return port.setGridStyle(read.style);
      port.setGridVisible(read.visible ?? !port.gridVisible);
    },
  },
  "app.view.wheel": {
    run: (input, port) => port.setWheelChoice(WHEEL_INPUT.read(input, "input").choice),
  },
  "app.view.minimap": {
    run: (input, port) =>
      port.setMinimapVisible(SHOWN_INPUT.read(input, "input").visible ?? !port.minimapVisible),
  },
  "app.help.shortcuts": { run: (_, port) => port.openShortcuts() },
  "app.shortcuts.toggle": { run: (_, port) => port.toggleShortcuts() },
  "app.view.snap_to_grid": {
    run: (input, port) => port.setSnapToGrid(SNAP_INPUT.read(input, "input").on),
  },
  "app.menu.open": { run: (_, port) => port.openMenu() },
  "app.find.open": {
    run: (input, port) => port.find.open(FIND_OPEN_INPUT.read(input, "input").query),
  },
  "app.find.replace_open": {
    run: (input, port) => port.find.open(FIND_OPEN_INPUT.read(input, "input").query, true),
  },
  "app.find.set": {
    run: (input, port) => {
      const { query, type, replacement, matchCase, wholeWord, replacing } = FIND_SET_INPUT.read(
        input,
        "input",
      );
      port.find.set(query, type ?? "all", { replacement, matchCase, wholeWord, replacing });
    },
  },
  "app.find.replace": { run: (_, port) => void port.find.replace(false), available: findOpen },
  "app.find.replace_all": { run: (_, port) => void port.find.replace(true), available: findOpen },
  // Always available, so F3 never starts the webview's own find; with the bar closed the steps
  // do nothing.
  "app.find.next": { run: (_, port) => port.find.next() },
  "app.find.previous": { run: (_, port) => port.find.previous() },
  "app.find.select_all": { run: (_, port) => port.find.selectAll(), available: findOpen },
  "app.find.close": { run: (_, port) => void port.find.close(), available: findOpen },
  "app.command_bar.open": { run: (_, port) => port.openCommandBar() },
  "app.nav.go": { run: (input, port) => port.nav.go(NAV_GO_INPUT.read(input, "input").level) },
  "app.nav.switch": {
    run: (input, port) => {
      const { kind, id } = NAV_SWITCH_INPUT.read(input, "input");
      void port.nav.switch(kind, id);
    },
  },
  "app.nav.open": {
    run: (input, port) => {
      const { column, query } = NAV_OPEN_INPUT.read(input, "input");
      port.nav.open(column, query);
    },
  },
  "app.nav.panel": {
    run: (input, port) => port.nav.panel(NAV_PANEL_INPUT.read(input, "input").open),
  },
  "app.settings.open": {
    run: (input, port) => {
      const { section, setting } = SETTINGS_OPEN_INPUT.read(input, "input");
      port.settings.open(section, setting);
    },
  },
  "app.settings.find": {
    run: (input, port) => port.settings.find(SETTINGS_FIND_INPUT.read(input, "input").query),
  },
  "app.nav.new_board": { run: (_, port) => void port.nav.newBoard() },
  "app.nav.new_project": { run: (_, port) => port.nav.newProject() },
  "app.nav.new_vault": { run: (_, port) => port.nav.newVault() },
  "app.nav.open_vault": { run: (_, port) => port.nav.openVault() },
  "app.nav.new_window": {
    run: (input, port) => void port.nav.newWindow(NAV_NEW_WINDOW_INPUT.read(input, "input").vault),
  },
  "app.import.open": { run: (_, port) => port.importFiles() },
  "app.import.folder": { run: (_, port) => port.importFiles(true) },
  "app.image.open": {
    run: (input, port) => port.addImages(IMAGE_PLACE_INPUT.read(input, "input").at ?? null),
  },
  "app.image.crop": {
    run: (input, port) => port.images.crop(IMAGE_BLOCK_INPUT.read(input, "input").block),
  },
  "app.image.replace": {
    run: (input, port) => port.images.replace(IMAGE_BLOCK_INPUT.read(input, "input").block),
  },
  "app.image.replace_from_clipboard": { run: (_, port) => port.images.replaceFromClipboard() },
  "app.image.save": { run: (input, port) => port.images.save(pickedImage(input)) },
  "app.image.copy_picture": { run: (input, port) => port.images.copyPicture(pickedImage(input)) },
  "app.image.alt_text": { run: (input, port) => port.images.altText(pickedImage(input)) },
  "app.board.back": { run: (_, port) => port.back(), available: (_, port) => port.canGoBack },
  "app.selection.copy_link": {
    run: (input, port) => void port.copyLink(COPY_LINK_INPUT.read(input, "input").ids),
    // Named blocks need no selection; the copy itself refuses an id that is no block.
    available: (input, port) =>
      COPY_LINK_INPUT.read(input, "input").ids !== undefined || someSelected(input, port),
  },
  "app.selection.copy_id": { run: (_, port) => void port.copyId(), available: someSelected },
  "app.selection.link_to": { run: (_, port) => void port.editLink(), available: someSelected },
  "app.style.eyedropper": {
    run: (input, port) =>
      void port.eyedropper(EYEDROPPER_INPUT.read(input, "input").field ?? "fill"),
    available: someSelected,
  },
  "app.link.follow": {
    run: (input, port) => {
      // An address given is followed in place of a block's.
      const { block, href } = LINK_FOLLOW_INPUT.read(input, "input");
      if (href !== undefined) port.openAddress(href);
      else port.followLink(block ?? port.selection.at(-1) ?? "");
    },
  },
  "app.embed.activate": {
    run: (input, port) => void port.playEmbed(LINK_BLOCK_INPUT.read(input, "input").block),
  },
  "app.embed.deactivate": { run: (_, port) => void port.stopEmbed() },
  "app.view.go_to": {
    run: (input, port) => {
      const { board, blocks } = GO_TO_INPUT.read(input, "input");
      port.goTo(board, blocks);
    },
  },
};
