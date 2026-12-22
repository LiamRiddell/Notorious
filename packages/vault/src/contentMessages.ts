/**
 * @module
 * The vault worker's messages about content documents, kept apart from `vaultMessages.ts` so that
 * file stays within its size. They are read field by field by the same `variant` as every other
 * message, then handed to `contentRequest` (`contentPort.ts`), and answered the same way.
 *
 * | Message | Fields | Answer |
 * | --- | --- | --- |
 * | `vault.content.load` | `document` | the document's whole state, and its changes arrive on the port sent with it (ADR-0436) |
 * | `vault.content.read` | `document` | the document's state, kept by nothing (#1676) |
 * | `vault.content.versions` | `documents` | each document's saved version name (#1675) |
 * | `vault.content.create` | `contentType`, `version`, `name`, `addedBy`, `project` | the new content document's id, its asset registered |
 * | `vault.content.copy` | `source`, `name`, `addedBy`, `project` | a new content document holding a copy by value of the source's plain value, its asset registered, and its type |
 * | `vault.content.carry` | `source` | the source's plain value as JSON text, with its type, data version and entries, within `MAX_CARRIED_ENTRIES` (#1674) |
 * | `vault.content.accept` | `contentType`, `version`, `json`, `name`, `addedBy`, `project` | a new content document made from a value another vault carried, its asset registered, and its type |
 */
import { list, literal, nullable, number, object, refine, text } from "@notorious/validation";
import { MAX_CARRIED_TEXT } from "./contentFiles.ts";
import { MAX_CONTENT_VERSIONS } from "./contentPort.ts";
import { ID_PATTERN } from "./ids.ts";

/**
 * A request id: a whole number from 0 to 2^53 - 1, chosen by the core.
 */
const REQUEST_ID = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * A content document's id: the vault's 26-character ids.
 */
const DOCUMENT_ID = refine(
  text({ max: 26 }),
  (id) => ID_PATTERN.test(id),
  "must be a 26-character id",
);

/**
 * A project's id in the vault's tree: Loro's counter and peer, `12@345`.
 */
const PROJECT_ID = refine(
  text({ max: 32 }),
  (id) => /^\d{1,10}@\d{1,20}$/.test(id),
  "must be a tree entry id",
);

/**
 * A content type's name, as a plugin declares it.
 */
const CONTENT_TYPE = text({ min: 1, max: 32, pattern: /^[a-z][A-Za-z0-9]{0,31}$/ });

/**
 * What names a new document's asset: its name, the device's word for the writer, its project.
 */
const MAKER = {
  name: text({ max: 1_000 }),
  addedBy: text({ min: 1, max: 128 }),
  project: nullable(PROJECT_ID),
};

/**
 * The schemas of the content messages, for the worker's `variant` to spread in.
 */
export const CONTENT_MESSAGES = [
  // A content document, loaded for its content actor with the port its changes arrive on
  // (ADR-0436): read once and let go, never kept as a copy.
  object({ type: literal("vault.content.load"), id: REQUEST_ID, document: DOCUMENT_ID }),
  // Read-only: a document's state kept by nothing (#1676), and saved version names (#1675).
  object({ type: literal("vault.content.read"), id: REQUEST_ID, document: DOCUMENT_ID }),
  object({
    type: literal("vault.content.versions"),
    id: REQUEST_ID,
    documents: list(DOCUMENT_ID, { max: MAX_CONTENT_VERSIONS }),
  }),
  object({
    type: literal("vault.content.create"),
    id: REQUEST_ID,
    contentType: CONTENT_TYPE,
    version: number({ min: 1, max: 1_000_000, whole: true }),
    ...MAKER,
  }),
  // A copy by value of a content document (#1674): made in the worker from the source's own files,
  // so its value never crosses a thread.
  object({ type: literal("vault.content.copy"), id: REQUEST_ID, source: DOCUMENT_ID, ...MAKER }),
  // A copy across vaults (#1674): the source vault carries its value out as text, within limits,
  // and the destination vault reads it as the type's own value before it writes anything.
  object({ type: literal("vault.content.carry"), id: REQUEST_ID, source: DOCUMENT_ID }),
  object({
    type: literal("vault.content.accept"),
    id: REQUEST_ID,
    contentType: CONTENT_TYPE,
    version: number({ min: 1, max: 1_000_000, whole: true }),
    json: text({ max: MAX_CARRIED_TEXT }),
    ...MAKER,
  }),
] as const;

/**
 * The message types of the content messages.
 */
export const CONTENT_MESSAGE_TYPES: readonly string[] = Object.freeze([
  "vault.content.load",
  "vault.content.read",
  "vault.content.versions",
  "vault.content.create",
  "vault.content.copy",
  "vault.content.carry",
  "vault.content.accept",
]);

/**
 * Whether `message` is one of the content messages, `contentRequest` taking it as it is.
 */
export function isContentMessage<Message extends { readonly type: string }>(
  message: Message,
): message is Extract<Message, { readonly type: `vault.content.${string}` }> {
  return message.type.startsWith("vault.content.");
}
