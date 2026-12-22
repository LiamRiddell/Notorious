/**
 * @module
 * @notorious/plugin-templates/commands: the templates plugin's commands, data only, for the
 * processes that keep a command registry and draw nothing: the core and its MCP gateway. The page
 * takes them with the rest of the plugin from the main entry. See README.md (ADR-0364, ADR-0380).
 */
export {
  PRESET_INPUT,
  SAVE_TEMPLATE_OPEN_INPUT,
  TEMPLATE_PLACE_INPUT,
  TEMPLATE_VAULT_COMMANDS,
  TEMPLATE_VIEW_COMMANDS,
  TEMPLATES_COMMANDS,
} from "./src/templateCommands.ts";
