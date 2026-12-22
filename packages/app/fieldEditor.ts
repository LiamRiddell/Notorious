/**
 * @module
 * @notorious/app/fieldEditor: the board's text field (`TextField`), which a plugin's editor draws a
 * block's title or text with (the tables plugin's, the frames plugin's and the shapes plugin's,
 * #1544). The field is a
 * CodeMirror editor, and CodeMirror's view and commands come from the second script with a
 * top-level await (ADR-0161, ADR-0167), so only a module the page brings in on first use may
 * import this entry: a plugin's editor, which its view's `lazyEditing` loads when the block is
 * edited. The page graph test refuses a start-up module that reaches it.
 *
 * A plugin's editor that adds its own extensions to the field (the diagrams plugin's source, with
 * its numbered lines, its colors and its problem's mark, ADR-0391) builds them from CodeMirror's
 * parts here, since only the app imports CodeMirror: the view's from the second script, the
 * state's as the app's fields take them.
 */
export { TextField, type TextFieldProps } from "./src/blocks/shared/textField.tsx";
export {
  Decoration,
  EditorView,
  lineNumbers,
  ViewPlugin,
} from "./src/blocks/shared/codemirrorView.ts";
export {
  type EditorState,
  type Extension,
  RangeSetBuilder,
  StateEffect,
  StateField,
  Text,
} from "@codemirror/state";
export type { DecorationSet, ViewUpdate } from "@codemirror/view";
