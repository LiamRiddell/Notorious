/**
 * @module
 * CodeMirror's editing commands as the editors use them (ADR-0167), taken as `codemirrorView.ts` takes the
 * view: from the second script, awaited at the top of the module, so only modules the page
 * brings in on first use may import it.
 */
import type * as Commands from "@codemirror/commands";
import { loadCodemirror } from "../../codemirror/host.ts";

const { commands } = await loadCodemirror();

/**
 * CodeMirror's default key bindings (arrows, selection, deleting), behind the edit's own keys.
 */
export const defaultKeymap: typeof Commands.defaultKeymap = commands.defaultKeymap;
/**
 * The history extension: the undo steps of one field.
 */
export const history: typeof Commands.history = commands.history;
