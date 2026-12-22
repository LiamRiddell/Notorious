/**
 * @module
 * `vault.content.add` (#1673, #1668, ADR-0404 §5): a block made with a new content document and
 * that document's first content, as one command and one undo step across both documents. The
 * core makes the document, writes the edits into it first, then adds the block pointing at it,
 * under one group. For the person that group is one undo step, so Undo takes back the block and
 * the content together and Redo makes both again. An agent's add is written as the agent on a
 * connection the core holds for the call (ADR-0505), so it is no step of the agent's own undo
 * history, and the person takes it back by author. A new table made with its dataset is the first
 * such command.
 *
 * ```mermaid
 * flowchart LR
 *   CALL["vault_content_add: board, block, type, edits"] --> MAKE["The vault makes the document"]
 *   MAKE --> CONTENT["The edits, kept on disk"]
 *   CONTENT --> INDEX["The block added and pointed, one group"]
 *   INDEX --> UNDO["One undo takes back both"]
 * ```
 */
import { BOARD_ID_PATTERN } from "@notorious/protocol";
import { NEW_BLOCK } from "./boardCommandInputs.ts";
import type { VaultCommand } from "./registry.ts";
import { anything, type Infer, list, object, optional, text } from "./schema.ts";

/**
 * The most edits one `vault.content.add` carries; each content type holds its own edits to its
 * own, lower limit, which the content worker checks.
 */
export const MAX_FIRST_EDITS = 10_000;

/**
 * The input of `vault.content.add`.
 */
export const CONTENT_ADD_INPUT = object({
  board: text({ max: 26, pattern: BOARD_ID_PATTERN, description: "The board's document id" }),
  block: NEW_BLOCK,
  type: text({
    min: 1,
    max: 72,
    pattern: /^[a-z][A-Za-z0-9./+-]{0,71}$/,
    description: "The content type, as its plugin names it",
  }),
  edits: list(anything("One edit of the generic edit set: a set, a text or a move"), {
    min: 1,
    max: MAX_FIRST_EDITS,
  }),
  note: optional(text({ max: 200, description: "Why, kept with the change" })),
});

/**
 * The input of `vault.content.add`, typed from `CONTENT_ADD_INPUT`.
 */
export type ContentAddInput = Infer<typeof CONTENT_ADD_INPUT>;

/**
 * `vault.content.add`: names one board, so an agent scoped to that board is offered it.
 */
export const VAULT_CONTENT_ADD: VaultCommand<ContentAddInput> = {
  kind: "vault",
  name: "vault.content.add",
  title: "Add a block with its content",
  description: "Adds a block pointing at a new content document of `type` (a table's " +
    "dataset, for one), with the document's first content, as one change made under your name. " +
    "It is not one of your own undo steps: your own undo does not take it back and would undo " +
    "your change before it instead. To take it back, remove the block, or ask the person to " +
    "undo your changes (the undo by author takes the block back with its first content). " +
    "`edits` are the generic edit set: " +
    '{ "operation": "set", "root", "key", "value" }, { "operation": "text", "root", ' +
    '"changes" } and { "operation": "move", "root", "key", "index" }, each checked against ' +
    "the type's schema. Refused with not_allowed for a type no plugin that is on owns, and " +
    "invalid for an edit the type refuses; either way the board is left as it was.",
  effect: "write",
  input: CONTENT_ADD_INPUT,
  boardScoped: true,
};
