/**
 * @module
 * The mark on a change someone else made. It lives apart from the editors' CodeMirror setup
 * (editorBase.ts) because the edit link, which the page loads at start, reads it, while the
 * setup is brought in with the second script on first use (ADR-0167). Only CodeMirror's state
 * package is imported here, which the first script carries.
 */
import { Annotation } from "@codemirror/state";

/**
 * Marks a change someone else made, laid into the editor: it is not the person's typing, so it
 * is neither sent back nor undone by the person's undo.
 */
export const REMOTE = Annotation.define<boolean>();
