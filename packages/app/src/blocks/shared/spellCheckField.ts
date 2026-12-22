/**
 * @module
 * A field's spell check as CodeMirror takes it (#212, ADR-0177): the `spellcheck`, `autocorrect`
 * and `autocapitalize` attributes of its editable element for the "Check spelling" setting
 * (spellCheck.ts). It takes CodeMirror's view from the editors' second script, so only the
 * editors load it (ADR-0167).
 */
import type { Extension } from "@codemirror/state";
import { EditorView } from "./codemirrorView.ts";
import { spellCheckAttributes } from "./spellCheck.ts";

/**
 * The field's spell check as a CodeMirror extension, placed in a compartment by the field so a
 * change to the setting reaches an edit already open.
 */
export function spellCheckExtension(on: boolean): Extension {
  return EditorView.contentAttributes.of(spellCheckAttributes(on));
}
