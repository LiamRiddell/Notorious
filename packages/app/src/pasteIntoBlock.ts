/**
 * @module
 * Text pasted onto a block that waits for its text (#3921): a sticky just placed is selected and
 * empty, and typing a key on it opens its edit with that key as its text. A paste of text is the
 * same wish, so it goes into the block's edit as typing does, read by the field as any paste into
 * a field is (HTML with its marks, lines, limits), as one step of its undo, instead of making a
 * separate note beside it. Only an ordinary paste of text goes in: copies of blocks, pictures,
 * cells and addresses, block links and diagram source keep what they make on the board.
 *
 * ```mermaid
 * flowchart LR
 *   PASTE["Paste of text from another app"] --> ONE{"One empty block selected,\nwhich types, not locked?"}
 *   ONE -->|"yes"| EDIT["Its edit opens with the paste kept"]
 *   EDIT -->|"caret in place"| FIELD["The field pastes it: one undo step"]
 *   ONE -->|"no"| NOTE["A new note, as before"]
 * ```
 */
import { singleUrl } from "@notorious/commands";
import { pastedMermaid } from "@notorious/model/blocks";
import { readBlockLink } from "@notorious/protocol";
import type { PastedClipboard } from "./editing/pendingKeys.ts";

/**
 * Opens the edit of the one block selected with a paste kept for it, when that block is empty,
 * unlocked and takes typed text; false, changing nothing, when it is not.
 */
export type PasteIntoSelected = (clipboard: PastedClipboard) => boolean;

/**
 * Whether a paste of `plain` text is only text for a note: not a lone address (a link card), a
 * block link or Mermaid source (a diagram), each of which the paste makes a block of.
 */
export function isPlainTextPaste(plain: string): boolean {
  if (plain.trim() === "" || singleUrl(plain) !== null) return false;
  return readBlockLink(plain) === undefined && pastedMermaid(plain) === undefined;
}

/**
 * Pastes `clipboard` into the block waiting selected, through `into` (the board's port, which
 * may be left out); false when the paste is to be made as a note.
 */
export function pasteIntoWaitingBlock(
  into: PasteIntoSelected | undefined,
  clipboard: PastedClipboard,
): boolean {
  return into !== undefined && isPlainTextPaste(clipboard.plain) && into(clipboard);
}
