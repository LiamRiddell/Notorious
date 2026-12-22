/**
 * @module
 * @notorious/plugin-stickies/commands: the stickies plugin's commands, data only, for the processes
 * that keep a command registry and draw nothing: the core, its MCP gateway and the board worker,
 * which plans their edits. The page takes them with the rest of the plugin from the main entry. See
 * README.md (ADR-0364, ADR-0384).
 */
export { BULK_STICKIES_INPUT, STICKIES_COMMANDS } from "./src/stickyCommands.ts";
export {
  planAddNextSticky,
  planStickyShape,
  planStickySize,
  reshapeSticky,
  stickyOf,
  stickyShapeOf,
} from "./src/stickyPlans.ts";
