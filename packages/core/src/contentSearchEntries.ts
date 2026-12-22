/**
 * @module
 * A content worker's notice of a document's search entries (#1675), as the content pool reads it
 * before handing it on to the search index.
 */
import { ASSET_ID_PATTERN } from "@notorious/model";
import { CONTENT_CAPS } from "@notorious/plugins";
import { check, type Infer, list, literal, object, text } from "@notorious/validation";

/**
 * A content worker's notice of a document's search entries (#1675), read before it is handed on:
 * the document by its asset id, the state's name and at most the core's cap of entries.
 */
const SEARCH_ENTRIES_NOTICE = object({
  type: literal("content.searchEntries"),
  document: text({ min: 26, max: 26, pattern: ASSET_ID_PATTERN }),
  version: text({ min: 1, max: 256, pattern: /^[A-Za-z0-9._:-]+$/ }),
  entries: list(
    object({ key: text({ min: 1, max: 64 }), text: text({ max: CONTENT_CAPS.searchText }) }),
    {
      max: CONTENT_CAPS.searchEntries,
    },
  ),
});

/**
 * A document's search entries at a version, as the pool hands them on.
 */
export type ContentSearchEntries = Infer<typeof SEARCH_ENTRIES_NOTICE>;

/**
 * A worker's search entries notice, read through its schema, or null when it does not read.
 */
export function readSearchEntries(data: unknown): ContentSearchEntries | null {
  const read = check(SEARCH_ENTRIES_NOTICE, data, "a search entries notice");
  return read.ok ? read.value : null;
}
