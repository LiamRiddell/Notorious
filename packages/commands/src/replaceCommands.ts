/**
 * @module
 * The replace command (#1252): `board.text.replace`, find and replace across the whole board.
 * It is one registered command, so the find bar's Replace and Replace all, the command palette
 * and an agent's `board_text_replace` tool all run the same plan (`replacePlans.ts`).
 */
import type { Board } from "@notorious/model";
import { type BoardOperation, ITEM_ID_PATTERN, MAX_LOCK_BLOCKS } from "@notorious/protocol";
import { type EditCommand, type PlanPlace } from "./registry.ts";
import { MAX_REPLACE_FIND, MAX_REPLACEMENT } from "./replaceMatches.ts";
import { planReplace, REPLACE_FILTERS, type ReplaceInput } from "./replacePlans.ts";
import { boolean, list, object, oneOf, optional, text } from "./schema.ts";

/**
 * The input of `board.text.replace`.
 */
export const REPLACE_INPUT = object({
  find: text({
    min: 1,
    max: MAX_REPLACE_FIND,
    description: "The words to find, read as plain text and matched letter for letter: `*`, " +
      "`.` and `(a|b)` mean themselves. Accents are never ignored; case is, unless matchCase",
  }),
  replace: text({
    max: MAX_REPLACEMENT,
    description: "What to put in their place, as typed (`$1` stays `$1`); empty deletes the " +
      "words. A line break is allowed; a hidden character (a direction override, a " +
      "zero-width space) is refused",
  }),
  matchCase: optional(boolean()),
  wholeWord: optional(boolean()),
  types: optional(
    list(oneOf(REPLACE_FILTERS, "A family of content to change"), {
      min: 1,
      max: REPLACE_FILTERS.length,
      unique: true,
      description: "Change only these families; all of them unless given",
    }),
  ),
  ids: optional(
    list(text({ max: 64, pattern: ITEM_ID_PATTERN, description: "A block or connector id" }), {
      min: 1,
      max: MAX_LOCK_BLOCKS,
      unique: true,
      description: "Change only these blocks and connectors; the whole board unless given",
    }),
  ),
  first: optional(boolean()),
});

/**
 * `board.text.replace`.
 */
export const REPLACE_COMMAND: EditCommand<ReplaceInput> & { readonly name: "board.text.replace" } =
  {
    kind: "edit",
    name: "board.text.replace",
    title: "Find and replace",
    description:
      "Finds `find` and puts `replace` in its place across the whole board (#1252), as " +
      "one change and one undo step. It changes the words in notes (their headings and text), " +
      "stickies, text blocks, shapes, frames' names, connectors' labels and tables (their " +
      "titles, column names and the cells of their text and person columns). `types` narrows it " +
      "to notes, stickies, frames, shapes, tables or connectors, and `ids` to the blocks and " +
      "connectors named. The words are plain text matched letter for letter, not the near " +
      "spellings and word starts that board.find finds: without `matchCase` a letter matches in " +
      "either case, with `wholeWord` the match may not touch a letter, a digit or an underscore, " +
      "and accents are never ignored. `replace` goes in as typed and may be empty. `first` " +
      "changes only the first occurrence, in reading order or, with `ids`, in the order named. " +
      "A block locked in place or on a locked layer, a connector locked in place and a block " +
      "another writer holds are left as they are, and so is a block the replacement would make " +
      "longer than it can hold; the answer names each in `skipped` with its reason and who holds " +
      "it, and the rest still changes. The answer also gives `replaced`: how many times, in how " +
      "many blocks and connectors, and how many were skipped. Refused with too_large past 30,000 " +
      "edits, when `types` or `ids` narrows it.",
    effect: "write",
    input: REPLACE_INPUT,
    plan: (input: ReplaceInput, board: Board, at: PlanPlace): readonly BoardOperation[] =>
      planReplace(input, board, at),
  };

/**
 * The replace commands.
 */
export const REPLACE_COMMANDS = [REPLACE_COMMAND] as const satisfies readonly EditCommand[];
