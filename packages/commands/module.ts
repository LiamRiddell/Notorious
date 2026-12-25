/**
 * @module
 * @notorious/commands: the command registry, every command in Notorious, and the edits that
 * undo a board edit. See README.md for its job and what it may depend on.
 */
import { withSearchWords } from "./src/searchWords.ts";
import { EDIT_COMMANDS } from "./src/boardCommandTable.ts";
import { PLUGIN_COMMANDS } from "./src/pluginCommands.ts";
import { type Command, CommandRegistry } from "./src/registry.ts";
import type { PluginHost } from "@notorious/plugins";
import { type CommandPlugin, pluginRegistry } from "./src/pluginRegistry.ts";
export {
  type CommandPlugin,
  joinPluginCommands,
  type PluginRefusal,
} from "./src/pluginRegistry.ts";
import { REQUEST_COMMANDS, WINDOW_COMMANDS } from "./src/requestCommands.ts";
import { APP_COMMANDS, VAULT_COMMANDS } from "./src/vaultCommands.ts";
import { HOME_COMMANDS } from "./src/homeCommands.ts";
import { AGENT_APP_COMMANDS, AGENT_KEY_COMMANDS } from "./src/agentKeyCommands.ts";
import { SELECTION_COMMANDS } from "./src/selectionCommands.ts";
export { BRING_AGAIN_MS, PRESENCE_SUMMON_INPUT } from "./src/presenceCommands.ts";
export { namedLayer } from "./src/namedLayers.ts";
import { VIEW_COMMANDS } from "./src/viewCommandTable.ts";
export {
  IMAGE_BLOCK_INPUT,
  IMAGE_PICKED_INPUT,
  IMAGE_PLACE_INPUT,
} from "./src/imageViewCommands.ts";
import { CLEAR_CONTENT_COMMANDS, CLEAR_CONTENT_VIEW_COMMANDS } from "./src/clearContentCommands.ts";
import { GROUP_ENTRY_VIEW_COMMANDS } from "./src/groupEntryCommands.ts";
import { POINT_COMMANDS } from "./src/pointCommands.ts";
import { NOTE_MARKDOWN_VIEW_COMMANDS } from "./src/noteMarkdownCommands.ts";
import { NOTE_FIT_VIEW_COMMANDS } from "./src/noteFitCommands.ts";
import { BOARD_LINK_WINDOW_COMMANDS } from "./src/boardLinkWindowCommand.ts";

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/commands";

/**
 * Every command declared in the shared packages, the optional plugins' and the core's alike. A
 * plugin whose code lives in its own package declares its commands there and hands them in
 * (`CommandPlugin`, ADR-0364).
 */
function allCommands(): Command[] {
  return [
    ...EDIT_COMMANDS.map(withSearchWords),
    ...CLEAR_CONTENT_COMMANDS.map(withSearchWords),
    ...POINT_COMMANDS.map(withSearchWords),
    ...REQUEST_COMMANDS,
    ...VAULT_COMMANDS,
    ...AGENT_KEY_COMMANDS,
    ...AGENT_APP_COMMANDS,
    ...APP_COMMANDS,
    ...HOME_COMMANDS,
    ...PLUGIN_COMMANDS,
    ...WINDOW_COMMANDS,
    ...VIEW_COMMANDS,
    ...CLEAR_CONTENT_VIEW_COMMANDS,
    ...GROUP_ENTRY_VIEW_COMMANDS,
    ...NOTE_MARKDOWN_VIEW_COMMANDS,
    ...NOTE_FIT_VIEW_COMMANDS,
    ...BOARD_LINK_WINDOW_COMMANDS,
    ...SELECTION_COMMANDS,
  ];
}

/**
 * A registry holding every command of the shared packages and of `plugins`, with every plugin on:
 * what tests and tools that list the whole surface read, given the app's composed plugins
 * (`apps/desktop/plugins/core.ts`). The app, the core and the gateway use `createPluginRegistry`.
 */
export function createRegistry(plugins: readonly CommandPlugin[] = []): CommandRegistry {
  return new CommandRegistry().register(
    ...allCommands(),
    ...plugins.flatMap((plugin) => plugin.commands),
  );
}

/**
 * A registry that follows `host` (ADR-0357): the core's commands always, and each optional plugin's
 * while the plugin is on, taken out again, at run time, when it is turned off. `plugins` are the
 * commands of the plugin packages the process composed (ADR-0364).
 */
export function createPluginRegistry(
  host: PluginHost,
  plugins: readonly CommandPlugin[] = [],
): CommandRegistry {
  return pluginRegistry(
    host,
    [...allCommands(), ...plugins.flatMap((plugin) => plugin.commands)],
    plugins.flatMap((plugin) => plugin.refuses === undefined ? [] : [plugin.refuses]),
  );
}

export { EDIT_COMMANDS, type EditCommandName } from "./src/boardCommandTable.ts";
export { FIELDS, MAX_STYLED_BLOCKS, NEW_BLOCK, type NewBlock } from "./src/boardCommandInputs.ts";
export { isBlankText } from "./src/blankText.ts";
export {
  CLEAR_CONTENT_COMMAND,
  CLEAR_SELECTION_COMMAND,
  type ClearContentCommandName,
  clearContentEdits,
} from "./src/clearContentCommands.ts";
export { ENTER_GROUP_INPUT, type GroupEntryCommandName } from "./src/groupEntryCommands.ts";
export { POINT_COMMAND, POINT_COMMANDS, POINT_INPUT, pointEdits } from "./src/pointCommands.ts";
export {
  BOARD_LINK_WINDOW_COMMANDS,
  type BoardLinkWindowCommandName,
  OPEN_LINK_WINDOW_COMMAND,
} from "./src/boardLinkWindowCommand.ts";
export {
  NOTE_MARKDOWN_COMMAND,
  NOTE_MARKDOWN_INPUT,
  NOTE_MARKDOWN_VIEW_COMMANDS,
  type NoteMarkdownCommandName,
} from "./src/noteMarkdownCommands.ts";
export {
  NOTE_FIT_COMMAND,
  NOTE_FIT_INPUT,
  NOTE_FIT_VIEW_COMMANDS,
  type NoteFitCommandName,
} from "./src/noteFitCommands.ts";
export { hiddenKinds, kindsOfPlugins, pluginsBelowFloor } from "./src/hiddenKinds.ts";
export {
  offeredAsCommand,
  offeredCommand,
  offeredWithout,
  unavailableKinds,
} from "./src/blockKindOffer.ts";
export { blockAddDescription } from "./src/blockAddDescription.ts";
export { PLUGIN_COMMANDS, PLUGIN_VALUES } from "./src/pluginCommands.ts";
export { REPLACE_COMMAND, REPLACE_INPUT } from "./src/replaceCommands.ts";
export {
  type MatchOptions,
  MAX_REPLACE_FIND,
  MAX_REPLACEMENT,
  occurrences,
  replaced,
  type Span,
  wordsToFind,
} from "./src/replaceMatches.ts";
export { REPLACE_FILTERS, type ReplaceInput } from "./src/replacePlans.ts";
export {
  clipboardOperations,
  type ClipboardPasteInput,
  type ClipboardPlace,
  type ClipboardPlan,
  PASTE_AS,
  type PasteAs,
  pastedAddress,
  pastedBoard,
  type PastedSticky,
  planClipboardPaste,
} from "./src/clipboardPlans.ts";
export {
  cellSlots,
  type GridSlot,
  lineSlots,
  markdownTable,
  MAX_LINE_COLUMNS,
  MAX_PASTED_CELLS,
  MAX_PASTED_COLUMNS,
  MAX_PASTED_ROWS,
  PASTED_GAP,
  type PastedGrid,
  TOO_MANY_CELLS,
} from "./src/pastedCells.ts";
export {
  htmlToMarkdown,
  MAX_PASTED_HTML,
  MAX_PASTED_TEXT,
  normalizePasted,
  type PastedContent,
  type PastedNote,
  pastedNote,
  singleUrl,
  TOO_MUCH_TEXT,
} from "./src/pastedText.ts";
export {
  MAX_OUTLINE_DEPTH,
  MAX_OUTLINE_NODES,
  MAX_OUTLINE_TEXT,
  MAX_OUTLINE_WORDS,
  mindMapPasteCalls,
  type MindMapPastePlace,
  type OutlineItem,
  parseOutline,
  pastedOutline,
} from "./src/outlineText.ts";
export { inverseOf } from "./src/inverse.ts";
export {
  convertEdits,
  listLinePrefixes,
  MAX_CONVERT_EDITS,
  MAX_CONVERTED_BLOCKS,
  planConvert,
} from "./src/convertPlans.ts";
export { readAnswer } from "./src/linkPlans.ts";
// The add a plugin's edit plans, checked as `board.block.add` checks a block (ADR-0388).
export { planAdd as planBlockAdd } from "./src/linkPlans.ts";
export {
  blockReadRelationships,
  DEFAULT_GRAPH_DEPTH,
  GRAPH_READ_INPUT,
  graphAnswer,
  graphQuery,
  type GraphReadInput,
  MAX_FLOW_DEPTH,
} from "./src/graphPlans.ts";
export {
  MAP_LEVEL_GAP,
  MAP_SIBLING_GAP,
  mapChildren,
  type MapLine,
  mapParent,
  type MapRelation,
  MOST_TYPED_DEPTH,
  MOST_TYPED_NODES,
} from "./src/mindMapPlans.ts";
export {
  boardReconnectSource,
  MAX_RECONNECTED,
  planReconnect,
  type ReconnectSource,
} from "./src/reconnectPlans.ts";
// The connection rules `board.connector.add` holds a line to, which the connectors plugin's
// moved end and check read too (ADR-0393).
export {
  checkMovedEnd,
  checkNewConnection,
  CONNECTION_LIMITS_FIELD,
  CONNECTION_RULE_LIST,
  connectionAnswer,
} from "./src/connectionPlans.ts";
export { planResize, withMembers } from "./src/groupPlans.ts";
export { planResizeKept } from "./src/linkViewPlans.ts";
export {
  boardFitSource,
  type FitBlock,
  type FitSource,
  MAX_LAYOUT_BLOCKS,
  type WrapBlock,
} from "./src/layoutBlocks.ts";
export {
  boardRecognitionSource,
  LINE_END_REACH,
  MAX_SCRIBBLE_REMOVALS,
  planStrokeRecognition,
  type RecognitionBlock,
  type RecognitionSource,
  type RecognizeInput,
  SCRIBBLE_COVER,
} from "./src/strokePlans.ts";
export {
  contentsOf,
  type ContentsRemoval,
  planRemoval,
  planUnwrap,
  type RemovalSource,
  type UnwrapSource,
} from "./src/removalPlans.ts";
export {
  NO_VAULT_BOARDS,
  scopedVaultBoards,
  type VaultBoard,
  type VaultBoards,
  vaultBoardsOf,
} from "@notorious/model/blocks";
export {
  boardFragmentSource,
  boardPlacement,
  copyAnswer,
  type DuplicateInput,
  type PasteInput,
  planDuplicate,
  planPaste,
} from "./src/copyPlans.ts";
export {
  checkedBindingInput,
  type Chord,
  chordId,
  chordLabel,
  CTRL_ALT_KEYS,
  formatShortcut,
  KEY_SCOPES,
  type KeyBinding,
  KeyBindingError,
  keyConflicts,
  type KeyPlatform,
  type KeyScope,
  type KeyWhen,
  NAMED_KEYS,
  type NamedBinding,
  parseChord,
  scopesOf,
  SHIFTED_SYMBOL_KEYS,
  singleCharacter,
  spokenShortcut,
  SYMBOL_KEYS,
  TARGET_STAND_IN,
} from "./src/keyBindings.ts";
export {
  FIND_FILTER_LABELS,
  FIND_FILTERS,
  FIND_INPUT,
  findAnswer,
  type FindFilter,
  findKinds,
  findQuery,
  findSearch,
  type FoundMatch,
  foundMatches,
  hiddenIds,
  isFindFilter,
  matchOrder,
  MAX_FIND_QUERY,
  ROW_TOLERANCE,
} from "./src/findPlans.ts";
export {
  ADD_BLOCK_INPUT,
  ARROW_PAN,
  BLOCK_RELOAD_INPUT,
  CENTER_INPUT,
  COLOR_MARKS,
  type ColorMark,
  COPY_LINK_INPUT,
  DUPLICATE_INPUT,
  EXPORT_OPEN_INPUT,
  EYEDROPPER_INPUT,
  FIND_OPEN_INPUT,
  FIND_SET_INPUT,
  FONT_SIZE_STEP_INPUT,
  FRAMES_VIEWS,
  GO_TO_INPUT,
  GRID_INPUT,
  GRID_STYLE_NAMES,
  LINK_BLOCK_INPUT,
  LINK_FOLLOW_INPUT,
  LINK_NAME_INPUT,
  LINK_PLACE_INPUT,
  MAX_MARK_COLOR,
  MAX_NAV_QUERY,
  NAV_COLUMNS,
  NAV_GO_INPUT,
  NAV_LEVELS,
  NAV_NEW_WINDOW_INPUT,
  NAV_OPEN_INPUT,
  NAV_SWITCH_INPUT,
  NUDGE,
  NUDGE_INPUT,
  PAN_INPUT,
  PASTE_INPUT,
  SHOWN_INPUT,
  SNAP_INPUT,
  TEXT_COLOR_INPUT,
  TEXT_FORMAT_INPUT,
  TOGGLED_MARKS,
  type ToggledMark,
  TOOL_INPUT,
  TOOL_LOCK_INPUT,
  TOOL_NAMES,
  type ToolName,
  WHEEL_INPUT,
  ZOOM_ANY_INPUT,
  ZOOM_INPUT,
  ZOOM_LIMITS,
  ZOOM_STEP_INPUT,
} from "./src/viewCommandInputs.ts";
export {
  MARKDOWN_FORMATS,
  type MarkdownFormat,
  TEXT_LIST_INPUT,
  TEXT_MARKDOWN_INPUT,
} from "./src/textListInputs.ts";
export {
  MAX_RAIL_TOOLS,
  NUMBERED_SLOTS,
  RAIL_REORDER_INPUT,
  RAIL_SLOT_INPUT,
  RAIL_TOOL_ID,
  RAIL_TOOL_INPUT,
} from "./src/railInputs.ts";
export { VIEW_COMMANDS, type ViewCommandName } from "./src/viewCommandTable.ts";
export {
  type AskContext,
  askContext,
  askContextSummary,
  MAX_ASK_CONTEXT,
} from "./src/askAgentContext.ts";
export {
  absentCommand,
  type AppCommand,
  type BoardRequest,
  type Command,
  type CommandBase,
  type CommandEffect,
  CommandError,
  type CommandRefusal,
  CommandRegistry,
  type EditCommand,
  emptyReport,
  type FeatureCheck,
  type FoundHits,
  type HeldCheck,
  inputRefusalCode,
  MAX_COMMAND_KEYS,
  newLineShape,
  type PlanBlock,
  type PlanBoard,
  type PlanConnector,
  type PlanPlace,
  type PlanReport,
  type RenderCommand,
  type RequestAnswer,
  type RequestCommand,
  type SelectionCommand,
  type ToolDescription,
  toolName,
  UNKNOWN_PLACE,
  type VaultCommand,
  type ViewCommand,
  type WindowCommand,
  type WorkedNote,
} from "./src/registry.ts";
export { REQUEST_COMMANDS, WINDOW_COMMANDS } from "./src/requestCommands.ts";
export {
  CHECK_DIAGRAM_INPUT,
  type CheckDiagramInput,
  COPY_IMAGE_BLOCKS_INPUT,
  type CopyImageBlocksInput,
  EXPORT_DIAGRAM_INPUT,
  EXPORT_IMAGE_INPUT,
  EXPORT_PDF_INPUT,
  EXPORT_SVG_INPUT,
  type ExportDiagramInput,
  type ExportImageInput,
  type ExportPdfInput,
  type ExportSvgInput,
  IMAGE_SCALES,
} from "./src/renderCommands.ts";
export {
  BOARD_RESTORE_INPUT,
  CHANGED_LIST_ANSWER,
  CHANGED_LIST_INPUT,
  changedListInput,
  type ChangedListQuestion,
  DEFAULT_CHANGED_PAGE,
  LOOK_CLEAR_INPUT,
  LOOK_INPUT,
  LOOK_RESTORE_INPUT,
  WRITER_UNDO_INPUT,
} from "./src/historyInputs.ts";
export {
  AGENT_RUN_ANSWER_INPUT,
  AGENT_RUN_INPUT,
  AGENT_TURN_INPUT,
  KEYS_UNLOCK_INPUT,
} from "./src/aiAgentInputs.ts";
export {
  MAX_SELECTION_IDS,
  SELECTION_ALL_INPUT,
  SELECTION_AREA_INPUT,
  SELECTION_COMMANDS,
  SELECTION_FILTER_INPUT,
  SELECTION_IDS_INPUT,
  SELECTION_LASSO_INPUT,
  SELECTION_NEAREST_INPUT,
  SELECTION_SIMILAR_INPUT,
  type SelectionCommandName,
} from "./src/selectionCommands.ts";
export {
  blockFill,
  blockVariant,
  defaultTraits,
  NOTHING_TO_MATCH,
  planSimilar,
  SIMILAR_TRAITS,
  type SimilarTrait,
} from "./src/selectionSimilar.ts";
export {
  boardSelectionSource,
  CONNECTOR_KIND,
  CONNECTOR_NOUN,
  countKinds,
  EMPTY_AREA,
  EMPTY_LASSO,
  EMPTY_SCOPE,
  FILTER_KINDS,
  type FilterKind,
  isFraming,
  type KindCount,
  kindCounts,
  LASSO_CHANGES,
  type LassoChange,
  NOTHING_ELSE,
  planAdd,
  planAll,
  planArea,
  planFilter,
  planInvert,
  planLasso,
  planRemove,
  planSet,
  pluralOf,
  selectable,
  type SelectionItem,
  type SelectionPlace,
  type SelectionPlan,
  type SelectionSource,
  standing,
  type VoteRequest,
} from "./src/selectionPlans.ts";
export {
  currentBlock,
  EMPTY_FRAME,
  enteredGroup,
  NO_LINE_BLOCK,
  NO_LINES,
  NOT_ONE_FRAME,
  NOT_ONE_GROUP,
  NOTHING_TO_STEP,
  NOTHING_TO_WALK,
  nothingToward,
  planChildren,
  planEnterGroup,
  planNearest,
  planParent,
  planStep,
  planWalk,
  readingOrder,
  STEP_DIRECTIONS,
  type StepDirection,
  WALK_ALONG,
  WALK_DIRECTIONS,
  type WalkDirection,
  WRONG_WAY,
} from "./src/selectionSteps.ts";
export {
  APP_COMMANDS,
  type AppCommandName,
  PREFERENCE_NAMES,
  TREE_ENTRY,
  VAULT_COMMANDS,
} from "./src/vaultCommands.ts";
export {
  AGENT_APP_COMMANDS,
  AGENT_COMMAND_PREFIX,
  AGENT_CREATE_INPUT,
  AGENT_GROUPS,
  AGENT_INPUT,
  AGENT_KEY_COMMANDS,
  AGENT_MCP_MODE_COMMAND,
  AGENT_MCP_MODE_INPUT,
  AGENT_PERMISSIONS_INPUT,
  AGENT_RENAME_INPUT,
  AGENTS_GROUP,
  commandGroup,
  CORE_GROUP,
  isAgentCommand,
} from "./src/agentKeyCommands.ts";
export {
  DEFAULT_VAULT_SEARCH_LIMIT,
  describeHit,
  HIT_TITLE_LENGTH,
  matchedWords,
  MAX_POINTED_BLOCKS_LISTED,
  MAX_VAULT_SEARCH_BOARDS,
  MAX_VAULT_SEARCH_LIMIT,
  queryWordCount,
  SNIPPET_LENGTH,
  SNIPPET_SCAN,
  snippetOf,
  titleOf,
  unreadHit,
  VAULT_SEARCH,
  VAULT_SEARCH_FOUND,
  VAULT_SEARCH_INPUT,
  VAULT_SEARCH_POINTED,
  VAULT_SEARCH_POINTING_BLOCK,
  type VaultSearchFound,
  type VaultSearchFoundHit,
  type VaultSearchHit,
  type VaultSearchInput,
  type VaultSearchPointed,
} from "./src/vaultSearch.ts";
export {
  BOARD_EXPORT_FILES,
  BOARD_EXPORT_FILES_ANSWER,
  BOARD_EXPORT_FILES_INPUT,
  type BoardExportFilesInput,
  MAX_AGENT_EXPORT_CHARACTERS,
} from "./src/boardExportCommand.ts";
export {
  AGENT_CONTENT_RUN,
  AGENT_CONTENT_RUN_ANSWER,
  AGENT_CONTENT_RUN_INPUT,
  type AgentContentRunAnswer,
  type AgentContentRunInput,
  type ContentCreateRoute,
  type ContentCreation,
  type ContentPlanRoute,
} from "./src/contentRunCommands.ts";
export {
  AGENT_CONTENT_WINDOW,
  AGENT_CONTENT_WINDOW_ANSWER,
  AGENT_CONTENT_WINDOW_INPUT,
  type AgentContentWindowAnswer,
  type AgentContentWindowInput,
  CONTENT_READ_INPUT,
  CONTENT_ROWS_INPUT,
  contentReadCommand,
  type ContentReadInput,
  type ContentRowsInput,
  VAULT_CONTENT_READ,
} from "./src/contentReadCommands.ts";
export {
  CONTENT_ADD_INPUT,
  type ContentAddInput,
  MAX_FIRST_EDITS,
  VAULT_CONTENT_ADD,
} from "./src/contentAddCommand.ts";
export {
  boolean,
  type Fields,
  type Infer,
  InputError,
  type JsonSchema,
  list,
  nullable,
  number,
  object,
  type ObjectOf,
  oneOf,
  type Optional,
  optional,
  type Schema,
  text,
} from "./src/schema.ts";
export {
  type CopiedStyle,
  copiedStyle,
  pastePatch,
  planStylePaste,
  styleAnswer,
} from "./src/stylePlans.ts";
export { countByKind, detailsAnswer, MAX_DETAIL_BLOCKS } from "./src/detailPlans.ts";
export { SHARED_SEARCH_WORDS, withSearchWords } from "./src/searchWords.ts";
export {
  checkCodeModeFields,
  CommandDeclarationError,
  MAX_SEARCH_WORD,
  MAX_SEARCH_WORDS,
} from "./src/codeModeFields.ts";
export { withOutput } from "./src/requestCommands.ts";
export { NAV_PANEL_COMMAND, NAV_PANEL_INPUT } from "./src/navPanelCommand.ts";
export {
  MAX_SETTINGS_INPUT,
  MAX_SETTINGS_QUERY,
  SETTINGS_FIND_COMMAND,
  SETTINGS_FIND_INPUT,
  SETTINGS_OPEN_COMMAND,
  SETTINGS_OPEN_INPUT,
  SETTINGS_SECTION_IDS,
} from "./src/settingsCommands.ts";
export { RECIPE_COMMAND_NAMES, RECIPE_COMMANDS } from "./src/recipeCommands.ts";
