/**
 * @module
 * @notorious/plugin-templates: the templates plugin (#228, #223, ADR-0242), a vault's templates,
 * style presets and brand colors as commands a person and an agent run, and Save as template, the
 * Templates dialog and placing one on the board. Its code lives here and reaches the app only
 * through the interfaces the app owns (`@notorious/app/plugin`, `@notorious/commands`); the app's
 * composition hands `TEMPLATES_PAGE` to the page and `TEMPLATES_COMMANDS` to the core (ADR-0364,
 * ADR-0380). What the vault keeps, the core's answers, the starting points and New board's From a
 * template stay the core's. See README.md.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/plugin-templates";

export { TEMPLATES_PAGE } from "./src/templatesPage.ts";
export { TEMPLATES_COMMANDS } from "./src/templateCommands.ts";
