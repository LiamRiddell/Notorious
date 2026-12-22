/**
 * @module
 * @notorious/search. See README.md for its job and what it may depend on.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/search";

/**
 * The module the core starts for a `search` thread.
 */
export const SEARCH_WORKER_URL: URL = new URL("./src/worker.ts", import.meta.url);

export {
  allowedTypos,
  type BlockEntries,
  type IndexedBlock,
  MAX_EXPANSIONS,
  MAX_RESULTS,
  type SearchAnswer,
  type SearchHit,
  SearchIndex,
  type SearchOptions,
  TopScores,
} from "./src/searchIndex.ts";
export { type FoundWord, PENDING_LIMIT, TermDictionary } from "./src/termDictionary.ts";
export {
  MAX_INDEXED_TEXT,
  MAX_QUERY_LENGTH,
  MAX_QUERY_WORDS,
  MAX_WORD_LENGTH,
  normalizeWord,
  splitQuery,
  splitWords,
} from "./src/words.ts";
export {
  BOARD_LINK_KIND,
  boardsNamed,
  MAX_NAMED_BOARDS,
  namesOfBoards,
  withNamedLinks,
} from "./src/linkedBoards.ts";
export {
  boardOfState,
  CONNECTOR_KIND,
  LINKED_BOARD_WORD,
  linkedBoardQuery,
  readBoardState,
  searchBlockOf,
  searchBlocksOf,
  searchBlocksOfState,
  searchConnectorsOf,
  tagNamesOf,
  wellFormed,
} from "./src/boardText.ts";
export {
  MAX_PURGE_WAIT_MS,
  SAVE_PAUSE_MS,
  SearchHost,
  type SearchHostOptions,
} from "./src/searchHost.ts";
export {
  type BoardSegment,
  decodeSegment,
  encodeSegment,
  isPlainSegment,
  MAX_SEGMENT_BYTES,
  MAX_SEGMENT_ITEMS,
  SEGMENT_FORMAT,
} from "./src/segment.ts";
export { isSealedRefusal, sealedPathOf, SealedSegmentStore } from "./src/sealedSegmentStore.ts";
export {
  CONTENT_SEGMENT_SUFFIX,
  FolderSegmentStore,
  MemorySegmentStore,
  SEGMENT_SUFFIX,
  type SegmentStore,
} from "./src/segmentStore.ts";
export {
  CONTENT_IDLE_MS,
  type ContentAnswer,
  type ContentFile,
  type ContentFiles,
  type ContentHit,
  ContentSearch,
} from "./src/contentSearch.ts";
export {
  CONTENT_SEGMENT_FORMAT,
  type ContentSegment,
  decodeContentSegment,
  decodeVersions,
  encodeContentSegment,
  encodeVersions,
  ENTRY_KIND,
  isPlainSearchFile,
} from "./src/contentSegment.ts";
export { BOARD_TIMEOUT_MS, SearchClient, type SearchQueryOptions } from "./src/searchClient.ts";
