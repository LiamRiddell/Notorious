/**
 * @module
 * @notorious/model. See README.md for its job and what it may depend on.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/model";

export {
  type BlobMeta,
  type ChangeReach,
  type CrdtChange,
  CrdtDocument,
  CrdtError,
  type CrdtMark,
  type CrdtProblem,
  type CrdtSlice,
  type CrdtVersion,
  type ImportResult,
  MAX_BLOB_BYTES,
} from "./src/crdt.ts";
export { headsOfVersion } from "./src/versionHeads.ts";
export { copyOf } from "./src/documentCopy.ts";
export { type ChunkTouches, chunkTouches } from "./src/chunkTouches.ts";
export { forgeRegistryFlood, type RegistryFlood } from "./src/assets/registryFlood.ts";
export {
  MAX_REGISTRY_CHANGE_OPERATIONS,
  MAX_REGISTRY_CHUNK_OPERATIONS,
  MAX_REGISTRY_TEXT,
  REGISTRY_ENTRY_KEYS,
  registryViolations,
} from "./src/assets/registryAdmission.ts";
export {
  holdsFrontiers,
  type IncomingChange,
  incomingChanges,
  MAX_INCOMING_CHANGES,
  type UpdateSpan,
  updateSpans,
} from "./src/incomingChanges.ts";
export {
  isPeerOf,
  peerTag,
  WRITER_SESSION_BITS,
  WRITER_TAG_BITS,
  writerPeer,
  writerTag,
  writerTagText,
} from "./src/writers.ts";
export {
  type BoardChanges,
  boardChangesSince,
  boardVersion,
  MAX_CHANGED_PLACES,
} from "./src/boardChanges.ts";
export {
  changesSincePoint,
  type ItemPresence,
  type PlacedChange,
  type PlacedOperation,
  type SincePoint,
} from "./src/changesSincePoint.ts";
export {
  type RelationshipBoard,
  RelationshipKeeper,
  type RelationshipOrigin,
  versionNumber,
} from "./src/relationships/relationshipKeeper.ts";
export {
  type ChangedItems,
  type ConnectorState,
  directionOf,
  type IndexedBlock,
  type IndexedConnector,
  MAX_REMOVED_ENTRIES,
  RelationshipIndex,
  type RelationshipIndexState,
  type RelationshipSource,
  type RemovedEntry,
} from "./src/relationships/relationshipIndex.ts";
export { CHARACTERS_PER_TOKEN, readRelationships } from "./src/relationships/relationshipRead.ts";
export {
  decodeRelationships,
  encodeRelationships,
  fnvHash,
  MAX_RELATIONSHIP_FILE_BYTES,
  RELATIONSHIP_FORMAT,
} from "./src/relationships/relationshipFile.ts";
export {
  type LinkDirection,
  MAX_LABEL_CHARACTERS,
  mermaidText,
  nextAlias,
  oneLine,
  type RelationshipDetail,
} from "./src/relationships/relationshipText.ts";
export * from "./blocks.ts";
export * from "./fragment.ts";
export { type PlaceRect, rectsOverlap } from "./src/blockPlaces.ts";
export {
  layerLockRefusal,
  type LayerLookup,
  lockedConnector,
  lockedTarget,
  type LockLookup,
  type LockRefusal,
  lockRefusal,
  type LockWriter,
} from "./src/lockRule.ts";
export {
  commentsToJson,
  looseThreadsMarkdown,
  plainMarkdown,
  quotedThread,
  quotedThreads,
} from "./src/commentExport.ts";
export {
  byThreadOrder,
  type CommentGeometry,
  COMMENTS_ROOT,
  CommentStore,
  readThread,
} from "./src/boardComments.ts";
export {
  type LayeredBlock,
  layerIn,
  layerRanks,
  LAYERS_ROOT,
  layersOfBlocks,
  storedLayerOf,
} from "./src/boardLayers.ts";
export {
  BLOCK_FIELDS,
  type BlockField,
  type BlockLock,
  BoardError,
  type BoardProblem,
  type Connector,
  type ConnectorAnchors,
  type FrameOptions,
  MAX_UNSYNCED_MESSAGES,
  START_VIEW_KEY,
} from "./src/boardTypes.ts";
export { Board } from "./src/board.ts";
export { cutWhole } from "./src/textCut.ts";
export { ITEM_ID, MAX_COORDINATE, MAX_SIZE, MAX_TEXT, MAX_TITLE } from "./src/limits.ts";
export { settleParents } from "./src/parentSettling.ts";
export { BACKGROUND_KEY } from "./src/boardTypes.ts";
export {
  LINE_SHAPE_KEY,
  OLD_BOARD_LINE_SHAPE,
  storedLineShape,
  writeLineShape,
} from "./src/boardLineShape.ts";
export {
  FOREIGN_CARRIER,
  foreignBlock,
  foreignBlocks,
  foreignKindOf,
  isForeignKind,
} from "./src/foreignBlocks.ts";
export {
  checkConnectorStyle,
  checkConnectorStylePatch,
  CONNECTOR_STYLE_KEYS,
  ConnectorStyleError,
  isLineColor,
  isPlainStyle,
  plainConnectorStyle,
  readConnectorStyle,
} from "./src/blocks/connectorStyle.ts";
export { textLimitOf } from "./src/textLimit.ts";
export { type FittedBoard, groupFits, groupsAround, membersBounds } from "./src/blocks/groupFit.ts";
export {
  BOARD_MIGRATIONS,
  BOARD_SCHEMA,
  type LiveSchema,
  liveSchema,
  migrateBoard,
  type Migration,
  MIGRATION_MESSAGE,
  migrationPlan,
  type MigrationRoot,
  readSchema,
  SchemaError,
  type SchemaProblem,
} from "./src/schema.ts";
export {
  DocumentView,
  ItemView,
  type PlainValue,
  type ShapeRule,
  StepError,
} from "./src/migrations/documentView.ts";
export { defineStep, STEP_ID, type StepDeclaration } from "./src/migrations/step.ts";
export { chainProblems } from "./src/migrations/chain.ts";
export { REGISTERED_STEPS } from "./src/migrations/registry.ts";
export {
  type DocumentFamily,
  FAMILY_NAMES,
  type FamilyName,
  migrateDocument,
} from "./src/migrations/family.ts";
export {
  FAMILIES,
  type FamilyEntry,
  familyEntry,
  type FamilyLiveSchema,
  liveSchemaOf,
  migrateFamily,
} from "./src/migrations/families.ts";
export { REGISTERED_TREE_STEPS, TREE_MIGRATIONS } from "./src/migrations/treeRegistry.ts";
export {
  REGISTERED_THREAD_INDEX_STEPS,
  THREAD_INDEX_MIGRATIONS,
} from "./src/migrations/threadIndexRegistry.ts";
export {
  REGISTERED_THREAD_MESSAGES_STEPS,
  THREAD_MESSAGES_MIGRATIONS,
} from "./src/migrations/threadMessagesRegistry.ts";
export {
  BOARD_DOCUMENT_SHAPE,
  checkGolden,
  expectedAt,
  type FixtureOrigin,
  type GoldenFixture,
  type GoldenRules,
  markCurrent,
  originProblem,
  readGoldenFixture,
  stepRepeatProblem,
} from "./src/migrations/golden.ts";
export {
  documentFromRoots,
  GoldenError,
  type GoldenJson,
  type GoldenRoots,
  rootsOfDocument,
} from "./src/migrations/goldenDocument.ts";
export {
  cleanName,
  ENTRY_ICON,
  ENTRY_TONE,
  MAX_NAME,
  migrateTree,
  readLook,
  readName,
  readTreeSchema,
  TREE_SCHEMA,
  type TreeEntry,
  TreeError,
  type TreeKind,
  type TreeProblem,
  VaultTree,
} from "./src/tree.ts";
export {
  BRAND_COLORS_ROOT,
  type BrandPlacement,
  byBrandOrder,
  placeBrandColor,
  readBrandColor,
  readBrandColors,
  type StoredBrandColor,
} from "./src/brandColors.ts";
export { readTemplates, type StoredTemplate, TEMPLATES_ROOT } from "./src/templates.ts";
export { readRecipes, RECIPES_ROOT, REMOVED_RECIPES_ROOT } from "./src/recipes.ts";
export {
  readPresetStyle,
  readStylePreset,
  readStylePresets,
  STYLE_PRESETS_ROOT,
} from "./src/stylePresets.ts";
export {
  MAX_THREAD_BOARDS,
  MAX_THREAD_LISTING,
  migrateThreadIndex,
  readThreadIndexSchema,
  THREAD_INDEX_SCHEMA,
  type ThreadDecision,
  ThreadIndex,
  ThreadIndexError,
  type ThreadIndexProblem,
  type ThreadRecord,
  type ThreadState,
  type ThreadSummary,
} from "./src/threadIndex.ts";
export {
  migrateThreadMessages,
  readThreadMessagesSchema,
  THREAD_MESSAGES_SCHEMA,
  ThreadMessages,
  ThreadMessagesError,
  type ThreadMessagesProblem,
} from "./src/threadMessages.ts";
export {
  parseReactionKey,
  REACTION_KEY_PREFIX,
  reactionKey,
  readReactions,
  storedReactionsOf,
  withReactions,
} from "./src/blockReactions.ts";
export { generateBoard, type GenerateOptions, seededRandom } from "./src/generate.ts";
export {
  BoardHistoryReader,
  type HistoryBlock,
  type HistoryChange,
  type HistoryConnector,
  type HistorySpan,
  historySpans,
} from "./src/boardHistory.ts";
export {
  type ArchivedBlockFields,
  readArchivedBlock,
  readArchivedFormat,
} from "./src/boardHistoryArchive.ts";
export {
  headingText,
  MAX_EXPORTED_NODES,
  MIND_MAPS_FILE,
  mindMapsBody,
} from "./src/mindMapExport.ts";
export { anchorSide, boardToJsonCanvas } from "./src/exportJsonCanvas.ts";
export {
  boardToCsv,
  reactionCounts,
  reactionLine,
  REACTIONS_COLUMN,
  tagLine,
  TAGS_COLUMN,
  tagsOf,
} from "./src/exportCsv.ts";
export { boardToMarkdown } from "./src/exportMarkdown.ts";
export {
  BRAND_COLORS_FILE,
  brandColorsJson,
  EXPORT_PATH_SEPARATOR,
  exportBoard,
  type ExportBoardAt,
  exportCollection,
  exportLinks,
  type ExportTemplate,
  STYLE_PRESETS_FILE,
  stylePresetsJson,
  TEMPLATE_FILE_FORMAT,
  templateJson,
  TEMPLATES_FOLDER,
} from "./src/exportCollection.ts";
export { csvCell, csvTable } from "./src/blocks/csvText.ts";
export { EXPORT_FORMATS, type ExportFormat } from "@notorious/protocol";
export {
  type ExportBoard,
  type ExportFile,
  type ExportRename,
  MAX_FILE_STEM,
  MAX_RENAMED_FROM,
  picturesOf,
  rowFilesOf,
  safeFileName,
  shownName,
} from "./src/exportFiles.ts";
export { type ExportLineResult, textWithResults } from "./src/blocks/exportParts.ts";
export { CONTENT_TOP_NAMES, contentLinkLine } from "./src/exportContentLinks.ts";
export { blocksOffBoard, selectedForExport } from "./src/exportSelection.ts";
export {
  type BoardFiles,
  boardFiles,
  type BoardFilesAsked,
  notesToWorkOut,
  type NoteText,
} from "./src/boardFiles.ts";
export {
  EXPORT_EXTENSIONS,
  exportedAssetName,
  exportExtension,
  INTERNET_ZONE,
  sortedJson,
  UNKNOWN_EXTENSION,
} from "./src/assetExport.ts";
export {
  type ContentExport,
  type ExportAsset,
  exportAssetOf,
  exportContent,
  type ExportedFile,
  type ExportPointer,
  type ExportVault,
  linkKey,
  type ListedAsset,
  readAssetList,
} from "./src/contentExport.ts";
export {
  type BoardImport,
  cardFromMarkdown,
  type ImportedBlock,
  type ImportedComment,
  type ImportedConnector,
  type ImportedPin,
  type ImportedPoint,
  importedText,
  type ImportFile,
  importJsonCanvas,
  importMarkdown,
  MAX_IMPORT_BLOCKS,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_TEXT,
  MAX_IMPORTED_MESSAGES,
  MAX_IMPORTED_THREADS,
  styleFromFrontMatter,
} from "./src/import.ts";
export {
  headingOf,
  headingTime,
  importedMessage,
  readImportedComments,
  readPin,
  withoutMentions,
} from "./src/commentImport.ts";
export {
  migratePlugins,
  type PluginLeft,
  type PluginMigrationOptions,
  type PluginMigrationResult,
  type PluginStep,
  pluginVersionKey,
  pluginVersionOf,
} from "./src/migrations/pluginSteps.ts";
export { pluginSteps } from "./src/migrations/pluginStepTable.ts";
export {
  ANY_WITNESS,
  type BelievedVersions,
  believedVersions,
  type VersionWitness,
} from "./src/versionKeys.ts";
export {
  ASSET_REF,
  type AssetRef,
  CONTENT_CAPS,
  CONTENT_NAME_PATTERN,
  type ContentEdit,
  type ContentPlan,
  ContentPlanRefusal,
  type ContentQueryPart,
  type ContentQueryRefusal,
  type ContentQueryTouch,
  type ContentRoot,
  type ContentRoots,
  type ContentStep,
  type ContentTypePart,
  type ContentWindowMessage,
  type ContentWindowRequest,
  type PlanDocument,
  type PlanEntry,
  RESERVED_ROOT_NAMES,
  type SearchEntry,
  type TextChange,
} from "@notorious/plugins";
export {
  applyContentEdits,
  CONTENT_ENVELOPE_SCHEMA,
  contentEnvelope,
  contentPlainValue,
  contentVersion,
  contentVersionKey,
  contentVersions,
  createContentDocument,
  markContentVersion,
  planDocumentOf,
} from "./src/content/contentDocument.ts";
export {
  applyContentValue,
  applyContentValueBetween,
  contentValueEdits,
  contentValueEntries,
  MAX_COPIED_ENTRIES,
} from "./src/content/contentCopy.ts";
export {
  contracted,
  contractKey,
  MAX_STEP_EDITS,
  REAL_SLICE_CLOCK,
  runContentSteps,
  runStepInSlices,
  SLICE_MS,
  type SliceClock,
  type StepRun,
} from "./src/content/contentSteps.ts";
export { type ConflictCopy, type Rebased, rebaseHeld } from "./src/content/contentRebase.ts";
export { type HeldView, heldViewOf } from "./src/content/heldView.ts";
export {
  type BoardConflict,
  type BoardRebased,
  MAX_REBASED_CONTAINERS,
  rebaseBoardEdits,
} from "./src/boardRebase.ts";
export {
  checkContentEdits,
  ContentEditError,
  contentEditProblem,
  type ContentRefusalReason,
  isPlainValue,
  MAX_VALUE_DEPTH,
} from "./src/content/contentEdits.ts";
export {
  contentExport,
  type ContentFormat,
  type ContentReadContext,
  type ContentReadState,
  contentReadState,
  contentSearchEntries,
  contentSearchText,
  contentSummary,
  DOCUMENT_ENTRY_KEY,
} from "./src/content/contentReaders.ts";
export {
  type ContentQueryAnswer,
  ContentQueryEngine,
  type ContentQueryOptions,
  declaredRootOf,
  INDEX_SLICE_MS,
  MAX_KEPT_ORDERS,
  type ReadRequest,
} from "./src/content/contentQuery.ts";
export {
  compareKeys,
  MAX_QUERY_TEXT,
  passesFilter,
  queryValue,
} from "./src/content/contentQueryOrder.ts";
export {
  type ContentIndexCache,
  decodeIndex,
  encodeIndex,
  indexCacheKey,
  MAX_CACHED_INDEX_BYTES,
  versionHash,
} from "./src/content/contentQueryCache.ts";
export { pluginOfKind } from "@notorious/plugins";
export {
  contentTypeOf,
  contentTypeProblem,
  contentTypes,
  joinContentType,
  type JoinedContentType,
} from "./src/content/contentTypeTable.ts";
export {
  ASSET_ID_PATTERN,
  ASSET_KINDS,
  ASSET_REGISTRY_SCHEMA,
  type AssetEntry,
  type AssetKind,
  assetMap,
  AssetRegistry,
  AssetRegistryError,
  type AssetRegistryProblem,
  BLOB_HASH_PATTERN,
  FILE_TYPE_PATTERN,
  MAX_ADDED_BY,
  MAX_ASSET_BYTES,
  MAX_ASSETS,
  type NewAsset,
  readAssetEntry,
  registryIdOf,
} from "./src/assets/assetRegistry.ts";
export {
  ASSET_GROUPS,
  type AssetGroup,
  assetGroupOf,
  type AssetTotalsView,
  type GroupTotal,
} from "./src/assets/assetTotals.ts";
export {
  type AssetLabel,
  AssetLabelError,
  cleanLabel,
  decodeLabel,
  encodeLabel,
  LABEL_FORMAT,
  LABELS_FOLDER,
  MAX_LABEL_BYTES,
  MAX_LABEL_NAME,
} from "./src/assets/assetLabels.ts";
export {
  type AssetPlace,
  AssetReferences,
  type BlockPointers,
  MAX_BLOCK_POINTERS,
  pointersOfBlock,
} from "./src/assets/assetReferences.ts";
export {
  checkFile,
  cleanFileName,
  type FileCheck,
  type FileProblem,
  jsonDepth,
  MAX_FILE_BYTES,
  MAX_JSON_BYTES,
  MAX_JSON_DEPTH,
} from "./src/blocks/fileChecks.ts";
export { type Freeable, freeInTurn, MAX_WAITING_FREES, waitingFrees } from "./src/freeing.ts";
export {
  acceptedContent,
  checkContentPointer,
  CONTENT_KEY,
  readContentPointer,
} from "./src/blocks/contentPointer.ts";
export {
  BOXES_ROOT,
  boxesInView,
  type BoxPlace,
  type BoxSize,
  readBoxes,
  type StoredBox,
} from "./src/blockBoxes.ts";
export { type FirstPaint, firstPaintOf, type PaintTile, type PaintView } from "./src/firstPaint.ts";
