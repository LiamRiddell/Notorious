/**
 * @module
 * @notorious/search/index: the search index alone (`SearchIndex`, its words and its ranking), for
 * a package that ranks its own entries without the search worker, its host or the files it saves,
 * such as Code Mode's API catalog (ADR-0413).
 */
export {
  allowedTypos,
  type IndexedBlock,
  MAX_EXPANSIONS,
  MAX_RESULTS,
  type SearchAnswer,
  type SearchHit,
  SearchIndex,
  type SearchOptions,
} from "./src/searchIndex.ts";
