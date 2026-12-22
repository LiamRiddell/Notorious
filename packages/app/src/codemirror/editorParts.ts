/**
 * @module
 * The editor parts the second script carries with CodeMirror's view and commands (ADR-0167,
 * #1174): extensions that are nothing but CodeMirror, used only once a field is open, so the page's
 * first script need not hold them. Each part imports CodeMirror's view for its values directly,
 * which is why only this file may import a part, and only the second script's entry
 * (`secondScript.ts`) and the direct source (`source.ts`, in tests and Storybook) may import this
 * file. An editor reaches a part through the facade `blocks/shared/codemirrorParts.ts`, and
 * `deno task bundle:size` names the import chain if a part reaches the first script again.
 *
 * A part belongs here when it imports nothing from the app but CodeMirror and its own pure
 * helpers: a part that imported shared app code (the translator, a store) would carry a second
 * copy of that code into the second script.
 */
import { hiddenCharacterMarkers } from "../editing/hiddenCharacters.ts";
import { noteSuggestions } from "../blocks/note/suggestList.ts";
import type { EditorParts } from "./hostShape.ts";

/**
 * The parts, frozen, as the second script hands them back.
 */
export const EDITOR_PARTS: EditorParts = Object.freeze({ hiddenCharacterMarkers, noteSuggestions });
