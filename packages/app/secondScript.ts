/**
 * @module
 * @notorious/app/secondScript: what the app's second script entry calls (ADR-0167, ADR-0401). The
 * entry is the app's composition (`apps/desktop/plugins/secondScript.ts`), which hands over the
 * words of the plugin packages it composes. Only that entry imports it; the page's first script
 * never does.
 */
export { handOffSecondScript } from "./src/codemirror/secondScript.ts";
