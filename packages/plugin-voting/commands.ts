/**
 * @module
 * @notorious/plugin-voting/commands: the voting plugin's commands, data only, for the processes
 * that keep a command registry and draw nothing: the core and its MCP gateway. The page takes them
 * with the rest of the plugin from the main entry. See README.md (ADR-0364).
 */
export {
  DEFAULT_DOTS,
  DEFAULT_VOTE_KINDS,
  VOTE_BLOCK_INPUT,
  VOTE_COMMANDS,
  VOTE_START_INPUT,
  voteRequestOf,
  VOTING_COMMANDS,
} from "./src/voteCommands.ts";
