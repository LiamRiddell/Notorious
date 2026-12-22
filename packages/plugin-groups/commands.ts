/**
 * @module
 * @notorious/plugin-groups/commands: the groups plugin's commands and their plans, data only, for
 * the processes that keep a command registry and draw nothing: the core, its MCP gateway and the
 * board worker, which plans their edits. The page takes them with the rest of the plugin from the
 * main entry. See README.md (ADR-0364, ADR-0392).
 */
export { GROUP_COMMAND_LIST, GROUPS_COMMANDS } from "./src/groupCommands.ts";
export { type GroupInput, planGroup, planUngroup } from "./src/groupPlans.ts";
