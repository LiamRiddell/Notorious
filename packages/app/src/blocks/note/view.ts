/**
 * @module
 * The note's view: its card is the kit's Note, it is edited where it sits at every zoom, a
 * double click or a click on it selected puts the caret where it was clicked, Enter and adding
 * one open its text with the caret at the end, and typing with it selected opens nothing, since
 * one stray key would replace a whole document.
 */
import { foldedTitle, NOTE } from "@notorious/model/blocks";
import type { SceneBlock } from "../shared/contract.ts";
import type { AddTool, BlockKindView, EditRequest, MenuRow } from "../shared/contract.ts";
import { caretAt } from "../shared/fieldBehaviors.ts";
import { translate, worded } from "../shared/worded.ts";
import { editRow, plainInstance } from "../shared/plainInstance.ts";
import {
  ALIGN_SECTION,
  COLLAPSE_SECTION,
  EDIT_TEXT_SECTION,
  GROUP_SECTION,
  LOCK_SECTION,
  UNLOCK_SECTION,
} from "../shared/sections.ts";
import { SWITCH_TYPE_SECTION } from "../shared/switchType.ts";
import { styleSections } from "../shared/styleSections.ts";
import { MARKDOWN_SECTIONS } from "../shared/textSections.ts";
import { NoteCard } from "./card.tsx";
import { lazyEditing } from "../shared/lazyEditor.tsx";
import { loadNoteEditorParts } from "../shared/noteParts.ts";
import { SOLVE_HELP_SECTION } from "../shared/solveHelpSection.ts";

/**
 * The note's editor, loaded on the first edit or when the board is idle (#95, ADR-0122), its
 * read-only card shown until then, and with it the composed plugins' parts of the editor (the
 * Solve plugin's, `notePart.ts`), so an edit finds them ready.
 */
const EDITOR = lazyEditing(
  "note",
  () =>
    Promise.all([import("./inlineEditor.tsx"), loadNoteEditorParts()]).then(([module]) =>
      module.InlineNote
    ),
  NoteCard,
);

/**
 * The size of a note's text, in board units at 100%: the kit's mono type.
 */
const NOTE_TEXT_SIZE = 14;

/**
 * The note's text with the caret at its end.
 */
const TEXT_AT_END: EditRequest = Object.freeze({ field: "text", entry: "end" });

/**
 * The note's toolbar: Edit, which opens its text as Enter does (#54), its fill, border, text color, typeface, size and alignment, made from its
 * style declaration (#199), folding it to its title row (#179) and Lock, or Unlock alone on a
 * note locked in place (#136), and Solve's Help, shown once the Solve plugin offers it
 * (`solveHelpSection.ts`). It has no Link to of its own, since only stickies and shapes offer one
 * as in the reference whiteboard; the menu's Link to links a note (#226, ADR-0119). While it is edited, its Markdown row
 * takes the bar (#203).
 */
const NOTE_TOOLBAR = Object.freeze([
  EDIT_TEXT_SECTION,
  SWITCH_TYPE_SECTION,
  ...styleSections(NOTE.style),
  ...MARKDOWN_SECTIONS,
  COLLAPSE_SECTION,
  ALIGN_SECTION,
  GROUP_SECTION,
  LOCK_SECTION,
  UNLOCK_SECTION,
  SOLVE_HELP_SECTION,
]);

/**
 * The note's own menu row: Copy as Markdown, the selected notes as the export writes them.
 */
const NOTE_MARKDOWN_ROW: MenuRow = worded<MenuRow>("ctx.copyMarkdown", {
  id: "copy-markdown",
  icon: "copy",
  does: { command: "app.note.copy_markdown", input: {} },
});

/**
 * The note's second own menu row: Fit height to content, which stores the height its card
 * measured, as the double click on an edge handle did before a note showed its corners alone
 * (#3281, ADR-0087). A locked note's row is dimmed "Locked" with every row that would change it.
 */
const NOTE_FIT_ROW: MenuRow = worded<MenuRow>("ctx.fitHeight", {
  id: "fit-height",
  icon: "chevrons-up-down",
  does: { command: "app.note.fit_height", input: {} },
});

/**
 * What a screen reader hears as a note's name (#1888): its own title, else its first heading, else
 * its first line, cut as a collapsed note's header is; empty for a note with none, which the mirror
 * names by its kind.
 */
export function noteAccessibleName(block: SceneBlock): string {
  return foldedTitle(block.title, block.text);
}

/**
 * The lines of a note's text that have something on them, counted without splitting the text so a
 * note of a million characters costs a walk and no copy.
 */
export function noteLineCount(text: string): number {
  let lines = 0;
  let start = 0;
  while (start <= text.length) {
    const end = text.indexOf("\n", start);
    const stop = end === -1 ? text.length : end;
    for (let at = start; at < stop; at++) {
      if (text.charCodeAt(at) > 32) {
        lines++;
        break;
      }
    }
    if (end === -1) break;
    start = end + 1;
  }
  return lines;
}

/**
 * What a screen reader hears after a note's name (#1888): how many lines it has, so the mirror
 * reads "Note, Budget, 12 lines".
 */
export function noteAccessibleSummary(block: SceneBlock): string {
  return translate("note.mirrorLines", { count: noteLineCount(block.text) });
}

/**
 * The note's view.
 */
export const NOTE_VIEW: BlockKindView<"note"> = Object.freeze({
  kind: "note",
  definition: NOTE,
  tool: worded<AddTool>("note.name", {
    key: "D",
    railPlace: 8,
    icon: "notepad-text",
    get description() {
      return translate("note.toolDescription");
    },
  }),
  // Its stored height is a minimum its content can pass (ADR-0087).
  card: Object.freeze({
    Body: NoteCard,
    offsetTop: 0,
    measuresHeight: true,
    heightIsMinimum: true,
  }),
  editing: Object.freeze({
    Editor: EDITOR.Editor,
    preload: EDITOR.preload,
    fields: Object.freeze(["title", "text"] as const),
    onEnter: TEXT_AT_END,
    onPointer: caretAt,
    textSize: () => NOTE_TEXT_SIZE,
  }),
  opens: null,
  makes: Object.freeze([]),
  toolbar: NOTE_TOOLBAR,
  accessibleName: noteAccessibleName,
  accessibleSummary: noteAccessibleSummary,
  // Copy as Markdown, the note's own row at the top of its menu (#1840), and Fit height to content.
  mount: () =>
    plainInstance(
      [editRow({ edit: TEXT_AT_END }), NOTE_MARKDOWN_ROW, NOTE_FIT_ROW],
      NOTE_TOOLBAR,
    ),
});
