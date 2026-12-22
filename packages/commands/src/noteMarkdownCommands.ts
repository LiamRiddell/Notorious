/**
 * @module
 * Copy as Markdown (#1840, note.md §7 and §13): `app.note.copy_markdown` writes the selected notes
 * to the system clipboard as the Markdown export writes each one, its title as a heading and its
 * Solve results after their lines, so what is pasted is what an export would hold. It is the
 * note's own row at the top of its right-click menu.
 *
 * ```mermaid
 * flowchart LR
 *   ROW["The note's menu: Copy as Markdown"] --> VIEW["app.note.copy_markdown"]
 *   VIEW -->|"cardMarkdown with results"| CLIP["The system clipboard"]
 * ```
 */
import { ITEM_ID_PATTERN } from "@notorious/protocol";
import type { ViewCommand } from "./registry.ts";
import { type Infer, object, optional, text } from "./schema.ts";

/**
 * The input of `app.note.copy_markdown`: `id`, one note to copy in place of the selection.
 */
export const NOTE_MARKDOWN_INPUT = object({
  id: optional(text({
    max: 64,
    pattern: ITEM_ID_PATTERN,
    description: "A note on the board to copy in place of the selected notes",
  })),
});

/**
 * `app.note.copy_markdown`: the selected notes, or the one named, as Markdown on the clipboard.
 */
export const NOTE_MARKDOWN_COMMAND: ViewCommand<Infer<typeof NOTE_MARKDOWN_INPUT>> & {
  readonly name: "app.note.copy_markdown";
} = {
  kind: "view",
  name: "app.note.copy_markdown",
  title: "Copy as Markdown",
  description: "Copies the selected notes, or the note `id` names, to the system clipboard as " +
    "Markdown, each as the Markdown export writes it: its title as a heading, its text with its " +
    "marks, and its Solve results after their lines while Solve is on, the notes a blank line " +
    "apart. A selection with no note copies nothing and says so.",
  effect: "write",
  input: NOTE_MARKDOWN_INPUT,
};

/**
 * The note's view commands, joined to the view commands.
 */
export const NOTE_MARKDOWN_VIEW_COMMANDS = [
  NOTE_MARKDOWN_COMMAND,
] as const satisfies readonly ViewCommand[];

/**
 * The note's view commands' names, which a menu row may run.
 */
export type NoteMarkdownCommandName = (typeof NOTE_MARKDOWN_VIEW_COMMANDS)[number]["name"];
