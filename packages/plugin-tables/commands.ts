/**
 * @module
 * @notorious/plugin-tables/commands: the tables plugin's commands (`board.table.*`) and their
 * plans, data only, for the processes that keep a command registry and draw nothing: the core, its
 * MCP gateway and the app's board worker, which plans their edits (ADR-0369, ADR-0389), with a
 * row's Attach files and Download view commands (ADR-0400). The page takes them with the rest of
 * the plugin from the main entry. See README.md.
 */
export { cellChanges, TABLE_COMMANDS, TABLES_COMMANDS } from "./src/tableCommands.ts";
export { checkGivenFiles, planFileMove, planRowAttach } from "./src/tableFilePlans.ts";
export {
  TABLE_FILE_INPUT,
  TABLE_FILE_VIEW_COMMANDS,
  TABLE_ROW_INPUT,
} from "./src/tableFileViewCommands.ts";
