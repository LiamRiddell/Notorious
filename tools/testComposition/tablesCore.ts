/**
 * @module
 * The tables plugin's commands in a test of the core (#1668, ADR-0477): the sticky's core
 * (`#sticky-core`, the sticky joined and the app's board worker) started with the tables plugin's
 * commands too, so a core test that runs a table's command (`board.table.cells.set`, the edit of a
 * person's cell on a pointed table) runs it as the app's core does. Tests import it only from a
 * `tests/` folder, as `#tables-core`, and spread `TABLES_CORE` into `AppCore.start`.
 */
import { STICKY_CORE } from "./stickyCore.ts";
import { TABLES_COMMANDS } from "@notorious/plugin-tables/commands";

/**
 * What a test's core is started with: the stickies and tables plugins' commands and the app's board
 * worker.
 */
export const TABLES_CORE = Object.freeze({
  ...STICKY_CORE,
  pluginCommands: Object.freeze([...STICKY_CORE.pluginCommands, TABLES_COMMANDS]),
});
