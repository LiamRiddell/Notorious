/**
 * @module
 * What the page's second script hands back (ADR-0167): CodeMirror's view and commands, handed to
 * the first script through the slot the loader opened (secondScriptLoader.ts). The script's entry
 * is the app's composition (`apps/desktop/plugins/secondScript.ts`), which calls
 * `handOffSecondScript` with the words of the plugin packages it composes (ADR-0401), since this
 * package never imports a plugin. `deno task bundle` builds it with `@codemirror/state` left out,
 * supplied by the first script instead. The slot takes the libraries once: a script delivered or
 * run a second time finds the result set, or the slot closed, and does nothing. The script also
 * carries the English messages of the screens that are rarely open (ADR-0275), the editor parts
 * built on the libraries (`editorParts.ts`, #1174) and the screens that are rarely shown
 * (`screenParts.ts`, #1282), handed back with the libraries. The screens draw with the first
 * script's React and kit, which the slot hands over.
 */
import * as commands from "@codemirror/commands";
import * as view from "@codemirror/view";
import { LAZY_MESSAGES } from "../messages/lazy.ts";
import type { PluginWordsSlice } from "../language.ts";
import { HANDOFF_KEY, isHandoff } from "./handoff.ts";
import { EDITOR_PARTS } from "./editorParts.ts";
import { SCREEN_PARTS } from "./screenParts.ts";

/**
 * Hands the libraries, the parts, the core's slices and `pluginWords` (each plugin's English, by
 * plugin) to the slot the first script opened; does nothing when no slot is open or it is taken.
 */
export function handOffSecondScript(pluginWords: readonly PluginWordsSlice[]): void {
  const slot: unknown = Reflect.get(globalThis, HANDOFF_KEY);
  if (!isHandoff(slot) || slot.result !== undefined) return;
  slot.result = {
    view,
    commands,
    parts: EDITOR_PARTS,
    screens: SCREEN_PARTS,
    messages: LAZY_MESSAGES,
    pluginWords: Object.fromEntries(pluginWords.map((slice) => [slice.plugin, slice.english])),
  };
}
