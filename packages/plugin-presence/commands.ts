/**
 * @module
 * @notorious/plugin-presence/commands: the presence plugin's commands, data only, for the
 * processes that keep a command registry and draw nothing: the core and its MCP gateway. The page
 * takes them with the rest of the plugin from the main entry. See README.md (ADR-0364).
 */
export {
  FLOAT_EMOJI_INPUT,
  FOLLOW_INPUT,
  PRESENCE_COMMANDS,
  PRESENCE_VIEW_COMMANDS,
  SAY_INPUT,
  SUMMON_INPUT,
} from "./src/presenceCommands.ts";
