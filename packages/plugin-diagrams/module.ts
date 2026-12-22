/**
 * @module
 * @notorious/plugin-diagrams: the diagrams plugin (#1263, #1412, ADR-0334), a Mermaid diagram on
 * the board, drawn from its source and edited where it sits beside its drawing. Its drawing, its
 * view, its card, its editor (loaded on the first edit, with CodeMirror's second script) and its
 * agent export live here and reach the page only through the interfaces the layers own
 * (`@notorious/canvas/plugin`, `@notorious/app/plugin`, `@notorious/app/fieldEditor`,
 * `@notorious/commands`); the app's composition hands `DIAGRAMS_PAGE` to the page (ADR-0364 and its
 * addendum, ADR-0391). Its model, the diagram's definition and its writers, is the `./model` entry
 * (ADR-0368), and its commands for the processes that draw nothing are the `./commands` entry. The
 * diagram interface and its Mermaid adapter, the board's drawings and the exports stay the core's.
 * See README.md.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/plugin-diagrams";

export { DIAGRAMS_PAGE, MERMAID_KIND } from "./src/diagramsPage.ts";
export { DIAGRAMS_COMMANDS } from "./src/diagramsCommands.ts";
