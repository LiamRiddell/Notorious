/**
 * @module
 * @notorious/plugin-solve/commands: the Solve plugin's commands, data only, for the processes that
 * keep a command registry and draw nothing: the core and its MCP gateway. The page takes them with
 * the rest of the plugin from the main entry. See README.md (ADR-0364).
 */
export {
  documentationAddress,
  SOLVE_COMMANDS,
  SOLVE_DOCUMENTATION_URL,
  SOLVE_HELP_COMMAND,
  SOLVE_HELP_VIEW,
  solveCommandsFor,
} from "./src/solveHelp.ts";
