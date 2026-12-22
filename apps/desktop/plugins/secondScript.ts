/**
 * @module
 * The entry of the page's second script (ADR-0167): CodeMirror's view and commands, the editor
 * parts, the rarely open screens, the core's lazy English (ADR-0275) and the words of the plugin
 * packages the app composes (ADR-0401), handed to the first script through the slot it opened.
 * `deno task bundle` builds it (`tools/bundlePage.ts`); the first script never imports it, so no
 * plugin's words are in the first script.
 */
import { handOffSecondScript } from "@notorious/app/secondScript";
import { PLUGIN_WORDS } from "./words.ts";

handOffSecondScript(PLUGIN_WORDS);
