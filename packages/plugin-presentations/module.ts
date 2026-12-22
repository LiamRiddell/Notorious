/**
 * @module
 * @notorious/plugin-presentations: the presentations plugin (#235, ADR-0258, ADR-0396), the board's
 * frames presented as slides. The presentation, its slide order, its layer with the counter, the
 * progress bar and Stop, its keys and its commands (`app.view.present`, `app.present.*`) live here
 * and reach the app only through the interfaces the layers own (`@notorious/app/plugin`,
 * `@notorious/commands`); the app's composition hands `PRESENTATIONS_PAGE` to the page and
 * `PRESENTATIONS_COMMANDS` to the core (ADR-0364). Its manifest depends on frames; the frames in
 * the order of frames it steps through are the core's, read through the board part's host. See
 * README.md.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/plugin-presentations";

export { PRESENTATIONS_PAGE } from "./src/presentationsPage.ts";
export { PRESENTATIONS_COMMANDS } from "./src/presentCommands.ts";
