/**
 * @module
 * @notorious/plugins: the plugin host and the manifests of the first-party plugins, one for each
 * feature a person can switch, the host that turns them on and off at run time and the reading of
 * the two places a plugin's switch is set besides its default, and the features held back inside
 * a plugin that ships (ADR-0421). See README.md for its job and what it may depend on (ADR-0357).
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/plugins";

export {
  defaultPlugins,
  isPluginId,
  isUnreleased,
  PLUGIN_AVAILABILITIES,
  PLUGIN_GROUPS,
  PLUGIN_IDS,
  type PluginAvailability,
  type PluginGroup,
  type PluginId,
  type PluginManifest,
  pluginOf,
  pluginOfPackage,
  PLUGINS,
} from "./src/pluginTable.ts";
export {
  FEATURE_CHOICE_KINDS,
  FEATURE_ID_PATTERN,
  type FeatureChoiceKind,
  type FeatureManifest,
  featureOf,
  featureOfChoice,
  featureOfCommand,
  FEATURES,
  isFeatureUnreleased,
  MAX_FEATURE_ID,
} from "./src/featureTable.ts";
export {
  COMMAND_SURFACES,
  commandsOf,
  declarationOf,
  declarationProblem,
  installedDataVersions,
  joinPluginDeclaration,
  kindsOf,
  type LastRan,
  MAX_DECLARED,
  type PluginCommands,
  pluginCommands,
  type PluginDeclaration,
  pluginOfCommand,
  pluginOfContentType,
  pluginOfKind,
  pluginRelease,
  pluginVersion,
  releaseBefore,
  releaseParts,
} from "./src/pluginDeclarations.ts";
export { type PluginPart, PluginParts } from "./src/pluginParts.ts";
export {
  ASSET_REF,
  type AssetRef,
  type BucketsRoot,
  CONTENT_CAPS,
  CONTENT_NAME_PATTERN,
  CONTENT_ROOT_KINDS,
  type ContentEdit,
  type ContentLimits,
  type ContentPlan,
  ContentPlanRefusal,
  type ContentRoot,
  type ContentRoots,
  type ContentStep,
  type ContentTypePart,
  type ContentWriters,
  type ListRoot,
  type MapRoot,
  type PlanDocument,
  type PlanEntry,
  type PointerRoot,
  RESERVED_ROOT_NAMES,
  type SearchEntry,
  type TextChange,
  type TextRoot,
  type TreeRoot,
} from "./src/contentTypes.ts";
export {
  CONTENT_FILTER_OPERATORS,
  CONTENT_QUERY_REFUSALS,
  CONTENT_WINDOW_CAPS,
  CONTENT_WINDOW_MESSAGE,
  CONTENT_WINDOW_REQUEST,
  type ContentFilter,
  type ContentHost,
  type ContentHostState,
  type ContentQueryChoice,
  type ContentQueryColumn,
  type ContentQueryPart,
  type ContentQueryRefusal,
  type ContentQueryTouch,
  type ContentQueryValue,
  type ContentSort,
  type ContentWindow,
  type ContentWindowMessage,
  type ContentWindowRequest,
  type ContentWindowRow,
} from "./src/contentQuery.ts";
export {
  type ClosableContentHost,
  CONTENT_OVERSCAN_ROWS,
  CONTENT_WINDOW_ROWS,
  type ContentScrollerOptions,
  type ContentScrollerView,
  type ContentWindowOpen,
  ContentWindowScroller,
  createContentHost,
  foldWindowMessage,
} from "./src/contentWindows.ts";
export {
  type PluginChange,
  type PluginContribution,
  PluginHost,
  type PluginHostOptions,
  type PluginListener,
  type PluginSnapshot,
} from "./src/pluginHost.ts";
export {
  MAX_PLUGIN_FIELDS,
  MAX_PLUGIN_TEXT,
  type PluginOverrides,
  readEnvironmentOverrides,
  type ReadOverrides,
  readStoredOverrides,
  writeStoredOverrides,
} from "./src/pluginOverrides.ts";
export {
  type FloorAcknowledgment,
  type FloorLedger,
  type FloorRecord,
  floorWindow,
  type LedgerDevice,
  mustUpdate,
  type VaultFloor,
  vaultFloor,
} from "./src/pluginFloors.ts";
