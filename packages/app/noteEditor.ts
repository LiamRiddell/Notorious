/**
 * @module
 * @notorious/app/noteEditor: what a plugin's part of a note's editor draws with (`NoteEditorPart`
 * in `@notorious/app/plugin`, the Solve plugin's, #1544): CodeMirror's decorations and widgets as
 * the note's editor holds them, a line's look, the lines on screen, and the list of words offered
 * as a word is typed, a part of the second script (ADR-0161, ADR-0167). CodeMirror's view comes
 * from the second script with a top-level await, so only a module the page brings in on first use
 * may import this entry: a plugin's editor part, which its `NotePart.editor` loads with the note's
 * editor. The page graph test refuses a start-up module that reaches it. A kind that edits its
 * text where it sits (the sticky's and the shape's editors, which their views load on the first
 * edit, #1544) reads CodeMirror's view and a body field's behavior here too (`EditorView`,
 * `bodyField`), and its fields from `@notorious/app/fieldEditor`.
 */
export { Decoration, EditorView, WidgetType } from "./src/blocks/shared/codemirrorView.ts";
export type { BlockEditorProps, FieldBehavior } from "./src/blocks/shared/editingContract.ts";
export { bodyField } from "./src/blocks/shared/fieldBehaviors.ts";
export { noteSuggestions } from "./src/blocks/shared/codemirrorParts.ts";
export { type LineLook, lineLook, type ScreenLine } from "./src/blocks/note/noteDecorations.ts";
export type { AskWords, Suggestion, Suggestions } from "./src/blocks/note/suggestWords.ts";
