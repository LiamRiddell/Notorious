/**
 * @module
 * The English messages of the screens that are rarely open, by slice (ADR-0275). This file is
 * imported for its values only by the second script (`codemirror/secondScript.ts`), which carries
 * them, and by the direct source tests and Storybook use (`lazySource.ts`); the page's first script
 * never reaches it, so a message added to a slice costs the first script nothing but its id where
 * a screen says it.
 *
 * A slice is added here with its owners: the files under `packages/app/src/` that say its ids. A
 * test refuses an id said by a file that is not an owner, and a slice whose screen does not wait
 * for it (`WithMessages`), since an id said before its slice arrived would show as the id.
 */
import { AGENTS_MESSAGES } from "./lazy/agents.ts";
import { BLOCK_VIEWS_MESSAGES } from "./lazy/blockViews.ts";
import { BLOCK_TOOLBARS_MESSAGES } from "./lazy/blockToolbars.ts";
import { BOARD_DETAILS_MESSAGES } from "./lazy/boardDetails.ts";
import { BOARD_PANELS_MESSAGES } from "./lazy/boardPanels.ts";
import { BOARD_PROMPT_MESSAGES } from "./lazy/boardPrompt.ts";
import { EXPORT_DIALOG_MESSAGES } from "./lazy/exportDialog.ts";
import { FIELDS_MESSAGES } from "./lazy/fields.ts";
import { PALETTE_MESSAGES } from "./lazy/palette.ts";
import { SETTINGS_MESSAGES } from "./lazy/settings.ts";
import { SHORTCUTS_MESSAGES } from "./lazy/shortcuts.ts";
import { TEMPLATES_MESSAGES } from "./lazy/templates.ts";
import { VAULT_MESSAGES } from "./lazy/vault.ts";

/**
 * Every slice, by name.
 */
export const LAZY_MESSAGES = {
  agents: AGENTS_MESSAGES,
  blockViews: BLOCK_VIEWS_MESSAGES,
  blockToolbars: BLOCK_TOOLBARS_MESSAGES,
  boardDetails: BOARD_DETAILS_MESSAGES,
  boardPanels: BOARD_PANELS_MESSAGES,
  boardPrompt: BOARD_PROMPT_MESSAGES,
  exportDialog: EXPORT_DIALOG_MESSAGES,
  fields: FIELDS_MESSAGES,
  palette: PALETTE_MESSAGES,
  settings: SETTINGS_MESSAGES,
  shortcuts: SHORTCUTS_MESSAGES,
  templates: TEMPLATES_MESSAGES,
  vault: VAULT_MESSAGES,
} as const;

/**
 * The name of a slice.
 */
export type SliceName = keyof typeof LAZY_MESSAGES;

/**
 * The files that may say the ids of each slice, relative to `packages/app/src/`: a file's name, or
 * a folder's with a trailing slash for every file under it. A slice's screen is wrapped in
 * `WithMessages` in one of them.
 */
export const SLICE_OWNERS: Readonly<Record<SliceName, readonly string[]>> = {
  agents: [
    "agentApproval.tsx",
    "agentKeyForm.tsx",
    "agentKeyShown.tsx",
    "agentKeyWords.ts",
    "agentKeys.tsx",
    "modelWords.ts",
  ],
  blockViews: [
    "boardScreen/boardScreen.tsx",
    // The Pen flyout's presets name their color and width (#2316).
    "penStripEntries.ts",
    "railPenStrip.tsx",
    "boardLinks.ts",
    "blocks/boardLink/card.tsx",
    "blocks/boardLink/rows.ts",
    "blocks/boardLink/view.ts",
    "blocks/detailRows.ts",
    "blocks/fallbackCard.tsx",
    "blocks/shared/cardWords.ts",
    "blocks/foldRows.ts",
    "blocks/kindInstances.ts",
    "blocks/shared/kindNoun.ts",
    "blocks/linkCard/view.ts",
    "blocks/linkCard/card.tsx",
    "blocks/note/inlineEditor.tsx",
    "blocks/note/view.ts",
    "blocks/shared/lazyEditor.tsx",
    "blocks/shared/penPresets.ts",
    "blocks/shared/plainInstance.ts",
    "blocks/shared/pointedBody.tsx",
    "blocks/shared/tagChips.tsx",
    "blocks/similarRows.ts",
    "blocks/text/inlineEditor.tsx",
    "blocks/text/card.tsx",
    "blocks/text/view.ts",
    "blocks/shared/updateBody.tsx",
    "blocks/linkCard/titleEditor.tsx",
  ],
  blockToolbars: [
    "composedToolbar.ts",
    "eyedropper.tsx",
    "lockSelection.ts",
    "mapTypingNotice.ts",
    "collapseSelection.ts",
    "editing/pasteEditing.ts",
    "editing/removalMessage.ts",
    "boardScreen/boardScreen.tsx",
    "toolbarCells.tsx",
    "blocks/boardMenu.ts",
    "blocks/commentSection.ts",
    "blocks/reactionSection.ts",
    "blocks/selectionFilter.ts",
    "blocks/selectionMenu.ts",
    "blocks/selectionToolbar.ts",
    "blocks/lineStyle.ts",
    // The note's own menu row, Copy as Markdown (#1840), worded when the menu reads it, and the
    // word its command says when no note is selected, run only from that menu or its key.
    "blocks/note/view.ts",
    "noteMarkdown.ts",
    "noteFit.ts",
    "blocks/shared/editorBase.ts",
    "blocks/shared/layoutMenu.ts",
    "blocks/shared/sections.ts",
    "blocks/shared/styleSections.ts",
    "blocks/shared/switchType.ts",
    "blocks/shared/solveHelpSection.ts",
    "blocks/shared/textSections.ts",
    // The text block's Auto width toggle and menu row, worded when the bar and menu read them (#1743).
    "blocks/text/widthToggle.ts",
    "editing/editController/editController.ts",
    "editing/altTextEdit.ts",
    "editing/linkFieldPopover.tsx",
    "editing/slashMenuLayer.tsx",
    // A note's Markdown rows, worded when its menu opens, which only an open edit does (#1839).
    "editing/slashMenu.ts",
    "editing/slashFormats.ts",
  ],
  boardDetails: ["boardDetails.tsx"],
  boardPanels: [
    "activityView.ts",
    "boardClipboard.ts",
    "clipboardPicture.ts",
    "boardMirror.ts",
    "boardDrop.ts",
    "dropCard.ts",
    "dropFiles.ts",
    "refusalMessages.ts",
    "boardPanel.tsx",
    "peopleRoster.ts",
    "boardAccess.ts",
    "toolsPanel.tsx",
    "dockedPanel.tsx",
    "findBar.tsx",
    "boardLinkActions.ts",
    "boardScreen/boardScreen.tsx",
    "boardScreen/boardImport.tsx",
    "boardScreen/boardScreenChrome.tsx",
    "boardScreen/boardScreenHooks.tsx",
    "zoomMenu.tsx",
    // The first scroll-wheel choice (#2711), worded when it first shows.
    "wheelChoiceBanner.tsx",
    "peopleBar.tsx",
    "stylePanel.tsx",
    "toolRail.tsx",
    "railLibrary.tsx",
    "railFace.ts",
    "toolSlots.ts",
    "cropMode.tsx",
    "imageCropMode.tsx",
    // Saving and copying an image's picture (#1896), said by the board's own actions.
    "savePicture.ts",
    "copyPicture.ts",
    "pictureActions.ts",
    "linePresets.ts",
    "shapesAndLines.ts",
    "boardChrome.tsx",
    "railBulk.tsx",
    "boardStop.tsx",
    // The screen reader mirror, whose agent chips (#1914) are worded when the board shows.
    "boardReader.tsx",
    "contrastChecks.ts",
    "railSmart.ts",
    "boardMinimap.tsx",
    "boardFind.ts",
    "boardReplace.ts",
    "cropGeometry.ts",
    "embedLayer.tsx",
    "historyStep.ts",
    // The block header's button names the keyboard reads aloud (#1702), worded when a key reaches one.
    "headerKeys.ts",
    // Go to the pasted block, said by the paste offer (#2233), worded when the offer is made.
    "pasteOffers.ts",
    // The import folder picker says why a folder is refused when it is picked.
    "importFolderInput.ts",
    "pictureAdd.ts",
    "smartDrawing.ts",
    "contextToolbar.tsx",
    "fontPicker.ts",
    "boardRecord.ts",
    "toolsOrderList.tsx",
    "toolsOrder.ts",
    "importFolder.ts",
  ],
  boardPrompt: ["boardPrompt.tsx"],
  exportDialog: [
    "exportDialog.tsx",
    "exportDestination.tsx",
    "exportFields.tsx",
    "exportFormat.tsx",
    "exportOptions.ts",
    "exportRun.tsx",
    "drawAreaMode.tsx",
  ],
  fields: [
    "linkPicker.tsx",
    "linkField.tsx",
    "altTextField.tsx",
    "iconChoice.tsx",
    "choiceGrid.tsx",
  ],
  palette: ["commandPaletteView.tsx", "paletteSources.ts", "recipePalette.ts"],
  settings: [
    "settingsScreen.tsx",
    "settingsFind.tsx",
    "settingsAgents.tsx",
    "settingsHistory.tsx",
    "settingsIndex.ts",
    "labsSettings.tsx",
    "labsPlugins.ts",
    "placeholderCard.tsx",
    "pluginLeftBanner.tsx",
    "agentKeyForm.tsx",
    "openSourceNotices.tsx",
    "keyboard/shortcutGroups.ts",
  ],
  shortcuts: ["shortcutsSheet.tsx"],
  templates: ["templateList.ts", "presetDialog.tsx"],
  vault: [
    "app/app.tsx",
    "app/appScreen.tsx",
    "app/appActions.tsx",
    "closeConfirm.tsx",
    "crashDetails.tsx",
    "crashFacts.ts",
    "crashLinkNotice.tsx",
    "crashNotice.tsx",
    "crashReports.tsx",
    "crashScreen.tsx",
    "forgetVaultConfirm.tsx",
    "importBoard.ts",
    "loadingPill.tsx",
    "mainMenu.ts",
    "onboarding.tsx",
    "connectionBanner.tsx",
    "codeModePausedBanner.tsx",
    "heldBoardBanner.tsx",
    "recoveryBanner.tsx",
    "recoveryParts.tsx",
    "sampleProject.ts",
    "startingPoints.ts",
    "vaultHealth.tsx",
    "vaultHome/vaultHome.tsx",
    "vaultHome/nameDialog.tsx",
    "vaultHome/homeEntryMenu.tsx",
    "vaultHome/homeHelpers.ts",
    "homeBoards.tsx",
    "homeStartRow.tsx",
    "homeAnnounce.ts",
    "homeBoardMenu.ts",
    "homeEntryActions.ts",
    "homeEntryDrag.ts",
    "homeToasts.tsx",
    "vaultMessages.tsx",
    "welcome.tsx",
    "whatsNew.tsx",
  ],
};

/**
 * The plugin packages' files that say a slice's ids, relative to `packages/` (ADR-0364). A plugin's
 * own words are its package's (ADR-0401); a file listed here also says a word the core or a second
 * plugin says (`u.close`), which stays the app's. A plugin's board views are drawn inside the board
 * screen, which waits for the slice they read.
 */
export const PLUGIN_SLICE_OWNERS: Readonly<Partial<Record<SliceName, readonly string[]>>> = {
  agents: ["plugin-ai-agent/src/addModelForm.tsx", "plugin-ai-agent/src/agentModels.tsx"],
  boardPanels: [
    "plugin-comments/src/commentLayer.tsx",
    "plugin-comments/src/commentsPanel.tsx",
    "plugin-layers/src/layersPanel.tsx",
    "plugin-tags/src/tagsPanel.tsx",
    "plugin-voting/src/voteLayer.tsx",
    "plugin-presence/src/bringing.ts",
    "plugin-presence/src/summonWatcher.ts",
    "plugin-history/src/historyPanel.tsx",
    "plugin-frames/src/framesPanel.tsx",
  ],
  fields: ["plugin-presence/src/chatBox.tsx"],
  blockToolbars: [
    "plugin-arranging/src/alignSelection.ts",
    "plugin-shapes/src/shapeToolbar.ts",
    "plugin-groups/src/groupView.ts",
    "plugin-tables/src/tableCells.ts",
  ],
};
