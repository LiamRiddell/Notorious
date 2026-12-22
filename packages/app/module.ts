/**
 * @module
 * @notorious/app: the desktop UI, its screens and the page's side of the bridge to the core.
 * See README.md for its job and what it may depend on.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/app";

export { Bridge, BridgeError, type PageBindings, type PageEvent } from "./src/bridge.ts";
export {
  addBlock,
  bendConnector,
  type CommandCall,
  connectBlocks,
  frameAt,
  moveBlocks,
  newItemId,
  reconnectEnd,
  removeBlocks,
  renameBlock,
  reshapeBlocks,
  rotateBlocks,
  rotateGroup,
  textEdits,
} from "./src/edits.ts";
export { APP_KEY_MAP } from "./src/keyboard/appKeys.ts";
export { type BoundKey, KeyMap } from "./src/keyboard/keyMap.ts";
export { altGraphHeld, type KeyPress, pressChords, printable } from "./src/keyboard/keyPress.ts";
export { type KeyAction, type KeyContext, resolveKey } from "./src/keyboard/resolveKey.ts";
export { dispatchKey, keyFocus, type ShortcutHost } from "./src/keyboard/shortcutDispatcher.ts";
export { type BoardPort } from "./src/pageCommands/pageCommandTypes.ts";
export { PageCommandError, PageCommands } from "./src/pageCommands/pageCommands.ts";
export { RAIL_SLOTS, type RailSlot, railSlots, slotBindings } from "./src/toolSlots.ts";
export { flyoutSections } from "./src/toolRail.tsx";
export { railFaceIcon, railTools } from "./src/railFace.ts";
export { DEFAULT_PINNED, defaultLayout } from "./src/railLayout.ts";
export { samePresence } from "./src/samePresence.ts";
// The board's own parts a plugin's kind is shown through, for the app's composition tests (the
// tables plugin's toolbar, menu and cells, apps/desktop/plugins/tests/).
export {
  barWidth,
  composeToolbar,
  fitSections,
  toolbarWidthCap,
} from "./src/blocks/selectionToolbar.ts";
export { k4Place } from "./src/blocks/editBarOrder.ts";
export { viewsInOrder } from "./src/blocks/registry.ts";
export { placeToolbar } from "./src/toolbarPlacement.ts";
export { shownSections } from "./src/blocks/pluginRows.ts";
export { selectionMenu } from "./src/blocks/selectionMenu.ts";
export { popoverPopupId } from "./src/toolbarCells.tsx";
export { COLUMN_MENU_POPUP } from "./src/editing/cellContext.ts";
export {
  type BuildDocument,
  type BuildHost,
  BuildWatch,
  documentBuild,
  RELOAD_DELAY_MS,
} from "./src/pageBuild.ts";
export { boardsIn, freshName } from "./src/vaultHome/homeHelpers.ts";
export { joinPath } from "./src/welcome.tsx";
