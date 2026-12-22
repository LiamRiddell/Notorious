/**
 * @module
 * Copy as Markdown (#1840, note.md §7 and §13): the handler of `app.note.copy_markdown`, the
 * note's own row at the top of its right-click menu. It writes the selected notes, or the one the
 * input names, to the system clipboard as the Markdown export writes each (`cardMarkdown`), with
 * the Solve results the board shows, the notes a blank line apart; a selection with no note
 * copies nothing and says so.
 *
 * ```mermaid
 * flowchart LR
 *   ROW["Copy as Markdown"] --> HANDLER["NOTE_MARKDOWN_HANDLER"]
 *   HANDLER -->|"noteMarkdown(id) for each note"| TEXT["One text"]
 *   TEXT -->|"writeLink(text, html)"| CLIP["The system clipboard"]
 * ```
 */
import { type BoardMessage, failure } from "./boardMessage.ts";
import { NOTE_MARKDOWN_INPUT } from "@notorious/commands";
import type { BoardPort, ViewHandler } from "./pageCommands/pageCommandTypes.ts";
import { translate } from "./language.ts";

/**
 * What Copy as Markdown reads and writes through.
 */
export interface NoteMarkdownCopy {
  /**
   * The selected blocks' ids, in the order selected.
   */
  readonly selection: readonly string[];
  /**
   * The note `id`'s Markdown as the export writes it, or null for a block that is no note.
   */
  markdown(id: string): string | null;
  /**
   * Writes `text` to the clipboard as plain text, with `html` beside it; false when refused.
   */
  write(text: string, html: string): Promise<boolean>;
  say(message: BoardMessage): void;
}

/**
 * Text as HTML that shows it as written: each line its own, nothing in it read as markup.
 */
export function plainHtml(text: string): string {
  const escaped = text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
  return `<p>${escaped.replace(/\r?\n/g, "<br>")}</p>`;
}

/**
 * Copies the notes among `id`, or the selection when it names none, as Markdown, one blank line
 * between notes: true when it wrote, false when there was no note or the clipboard refused,
 * each said.
 */
export async function copyNoteMarkdown(copy: NoteMarkdownCopy, id?: string): Promise<boolean> {
  const ids = id === undefined ? copy.selection : [id];
  const parts = ids.flatMap((each) => copy.markdown(each) ?? []);
  if (parts.length === 0) {
    copy.say(failure(translate("ctx.noNoteToCopy")));
    return false;
  }
  const text = parts.map((part) => part.trimEnd()).join("\n\n") + "\n";
  const written = await copy.write(text, plainHtml(text));
  copy.say(written ? translate("ctx.copiedMarkdown") : failure(translate("ctx.copyRefused")));
  return written;
}

/**
 * The handler of `app.note.copy_markdown`: offered while a block is selected or a note is named.
 */
export const NOTE_MARKDOWN_HANDLER: ViewHandler = Object.freeze({
  run: (input: unknown, port: BoardPort) =>
    void port.copyNoteMarkdown?.(NOTE_MARKDOWN_INPUT.read(input, "input").id),
  available: (input: unknown, port: BoardPort) =>
    port.copyNoteMarkdown !== undefined &&
    (NOTE_MARKDOWN_INPUT.read(input, "input").id !== undefined || port.selection.length > 0),
});

/**
 * The page's handlers with Copy as Markdown's joined.
 */
export function withNoteMarkdown(handlers: [string, ViewHandler][]): [string, ViewHandler][] {
  return [...handlers, ["app.note.copy_markdown", NOTE_MARKDOWN_HANDLER]];
}
