/**
 * @module
 * The editor parts as the editors use them (ADR-0167, #1174): taken from the second script, which
 * carries them with CodeMirror's view (or from the direct import in tests and Storybook). Like
 * `codemirrorView.ts`, the module waits for the load with a top-level await, so only modules the
 * page brings in on first use may import it; the page graph test refuses a start-up module that
 * does.
 */
import { loadCodemirror } from "../../codemirror/host.ts";
import type { EditorParts } from "../../codemirror/hostShape.ts";

const { parts } = await loadCodemirror();

/**
 * The extension that draws every hidden character of a field as a named marker (ADR-0121).
 * Taken from the second script, as `parts.hiddenCharacterMarkers`.
 */
export const hiddenCharacterMarkers: EditorParts["hiddenCharacterMarkers"] =
  parts.hiddenCharacterMarkers;

/**
 * The note's word suggestions as an extension (ADR-0161).
 * Taken from the second script, as `parts.noteSuggestions`.
 */
export const noteSuggestions: EditorParts["noteSuggestions"] = parts.noteSuggestions;
