/**
 * @module
 * @notorious/plugin-ai-agent/commands: the AI agent plugin's commands, data only, for the processes
 * that keep a command registry and draw nothing: the core and its MCP gateway. The page takes them
 * with the rest of the plugin from the main entry. See README.md (ADR-0364, ADR-0382).
 */
export { AI_AGENT_APP_COMMANDS, AI_AGENT_COMMANDS } from "./src/aiAgentCommands.ts";
export {
  CHAT_COMMAND_NAMES,
  CHAT_OPEN_INPUT,
  CHAT_RESIZE_INPUT,
  CHAT_VIEW_COMMANDS,
  RESIZE_MAX,
  RESIZE_MIN,
} from "./src/chatCommands.ts";
