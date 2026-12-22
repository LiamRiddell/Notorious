/**
 * @module
 * Fit height to content (#3281, ADR-0087, open question 80): `app.note.fit_height` stores the
 * height a note's content needs, as its card measured it, in one undo step. A note's stored
 * height is a minimum its content can pass, and since the ADR-0417 addendum (rule R1) shows its
 * four corner handles alone, the double click on an edge handle that stored this height is
 * unreachable; the command and the note's menu row are the way back.
 *
 * It is a view command because the content's height is measured by the card the window draws, in
 * the window's fonts, which the core does not have. An agent sizes a note with
 * `board.block.resize`: a note's stored height is a minimum, drawn at the larger of it and the
 * content's, so a height at least as tall as the text gives the same drawn result, but it is not
 * the content-measured height this command stores and it leaves room under shorter text.
 *
 * ```mermaid
 * flowchart LR
 *   ROW["The note's menu: Fit height to content"] --> VIEW["app.note.fit_height"]
 *   VIEW -->|"the card's measured height"| RESIZE["board.block.resize, one change"]
 * ```
 */
import { ITEM_ID_PATTERN } from "@notorious/protocol";
import type { ViewCommand } from "./registry.ts";
import { type Infer, object, optional, text } from "./schema.ts";

/**
 * The input of `app.note.fit_height`: `id`, one note to fit in place of the selection.
 */
export const NOTE_FIT_INPUT = object({
  id: optional(text({
    max: 64,
    pattern: ITEM_ID_PATTERN,
    description: "A note on the board to fit in place of the selected notes",
  })),
});

/**
 * `app.note.fit_height`: the selected notes, or the one named, stored at the height their content
 * needs.
 */
export const NOTE_FIT_COMMAND: ViewCommand<Infer<typeof NOTE_FIT_INPUT>> & {
  readonly name: "app.note.fit_height";
} = {
  kind: "view",
  name: "app.note.fit_height",
  title: "Fit height to content",
  description: "Stores the selected notes, or the note `id` names, at the height their content " +
    "needs as the card measures it, their top, left and width kept, as one change and one undo " +
    "step, so everyone on the board sees the new heights. A note locked in place, held by someone " +
    "else or folded is left as it is, and the screen says so; a selection with no note fits " +
    "nothing and says so. The window runs it for the person; an agent sets a note's height " +
    "with board.block.resize.",
  effect: "write",
  input: NOTE_FIT_INPUT,
};

/**
 * The note's fit command, joined to the view commands.
 */
export const NOTE_FIT_VIEW_COMMANDS = [
  NOTE_FIT_COMMAND,
] as const satisfies readonly ViewCommand[];

/**
 * The names of the note's fit commands, which a menu row may run.
 */
export type NoteFitCommandName = (typeof NOTE_FIT_VIEW_COMMANDS)[number]["name"];
