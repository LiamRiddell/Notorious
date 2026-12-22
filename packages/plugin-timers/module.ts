/**
 * @module
 * @notorious/plugin-timers: the timers plugin (#993, ADR-0240), a countdown everyone on a board
 * sees, carried in the presence of the person who started it. Its code lives here and reaches the
 * app only through the interfaces the app owns (`@notorious/app/plugin`, `@notorious/commands`,
 * `@notorious/plugins`); the app's composition hands `TIMERS_PAGE` to the page and
 * `TIMERS_COMMANDS` to the core (ADR-0364). See README.md.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/plugin-timers";

export { TIMERS_PAGE } from "./src/timersPage.ts";
export { TIMERS_COMMANDS } from "./src/timerCommands.ts";
