/**
 * @module
 * What the vault worker answers to the two read-only content requests (#1675, #1676, #2079): a
 * document's whole state, and the saved version name of each document asked about. The core reads
 * each through its schema before anything uses it, so a worker that answers something else is a
 * bug caught by name, never a wrong state or a wrong name further on.
 */
import { MAX_CARRIED_TEXT } from "@notorious/vault";
import { bytes, list, number, object, text } from "@notorious/validation";

/**
 * The most bytes of one content document's state a read answers: a vault file's own limit.
 */
const MAX_CONTENT_STATE = 1024 * 1024 * 1024;

/**
 * What `vault.content.read` answers: the document's whole state.
 */
export const CONTENT_STATE_ANSWER = object({ state: bytes({ max: MAX_CONTENT_STATE }) });

/**
 * What `vault.content.carry` answers (#1674): a document's plain value as JSON text, with its
 * type, data version and entries. The text is read again, as the type's own value, by the vault
 * that accepts it.
 */
export const CONTENT_CARRIED_ANSWER = object({
  type: text({ min: 1, max: 32 }),
  version: number({ min: 1, max: 1_000_000, whole: true }),
  entries: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
  json: text({ max: MAX_CARRIED_TEXT }),
});

/**
 * What `vault.content.versions` answers: each document with its saved version's name.
 */
export const CONTENT_VERSIONS_ANSWER = object({
  versions: list(
    object({
      document: text({ min: 26, max: 26, pattern: /^[0-9A-HJKMNP-TV-Z]{26}$/ }),
      version: text({ min: 1, max: 256, pattern: /^[A-Za-z0-9._:-]+$/ }),
    }),
    { max: 1_000 },
  ),
});
