/**
 * @module
 * @notorious/plugin-ai-agent: the AI agent plugin (ADR-0382): the built-in agent a person asks from
 * the Ask an agent bar, its Thread view in the board's side panel (#107, #1441, #1442, ADR-0213,
 * ADR-0337), and the models section of Settings, Agents, where the person adds, tests, chooses and
 * renames the models it asks with their own keys (#926, #1440, ADR-0207). Its code lives here and
 * reaches the app only through the interfaces the app owns (`@notorious/app/plugin`,
 * `@notorious/commands`); the app's composition hands `AI_AGENT_PAGE` to the page and
 * `AI_AGENT_COMMANDS` to the core (ADR-0364). The model keys and the key store, the model worker,
 * the AI provider interface and its adapters, the agent run and the core's answer to each command
 * are the core's, and so are outside agents over MCP (the `agents` plugin). See README.md.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/plugin-ai-agent";

export { AI_AGENT_PAGE } from "./src/aiAgentPage.ts";
export { AI_AGENT_COMMANDS } from "./src/aiAgentCommands.ts";
