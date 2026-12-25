/**
 * @module
 * @notorious/plugin-history/commands: the history plugin's commands, data only, for the processes
 * that keep a command registry and draw nothing: the core and its MCP gateway. The page takes them
 * with the rest of the plugin from the main entry. See README.md (ADR-0364, ADR-0378).
 */
export {
  HISTORY_COMMANDS,
  HISTORY_LOOK_COMMANDS,
  HISTORY_VAULT_COMMANDS,
  HISTORY_VIEW_COMMANDS,
  HISTORY_VIEW_INPUT,
} from "./src/historyCommands.ts";
