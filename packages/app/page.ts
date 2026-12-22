/**
 * @module
 * @notorious/app/page: what the app's page entry calls (ADR-0364). `startPage` composes the plugin
 * packages it is given and draws the app; `composePage` composes them alone, for a story or a test
 * that draws part of the page. The entry that lists the plugins is the app's
 * (`apps/desktop/pageEntry.ts`), so this package never imports a plugin package.
 */
export { startPage } from "./src/pageStart.tsx";
export { composePage, type CompositionRefusals } from "./src/plugins/pageComposition.ts";
// The plugins' words for a page with no second script, and the language shown, for the tests and
// Storybook (ADR-0401); the page brings its words in from the second script instead.
export { handInPluginWords, type LanguageRoot, showPageLanguage } from "./src/language.ts";
export { paletteRows } from "./src/commandPalette.ts";
