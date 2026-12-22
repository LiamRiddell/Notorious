/**
 * @module
 * Everything the AI agent plugin hands the page (ADR-0382, ADR-0525): its commands, how its view
 * commands run (the chat's, through `runChatCommand`), its part of each open board, the models
 * section of Settings, Agents, and the agent chat: its window layer over every screen with a vault,
 * its button in the title bar, its shape commands and its send and stop. The Ask an agent bar and
 * the side panel's Thread view are gone (agent chat step 6, ADR-0536). Whether a model is set up
 * stays in the board store, since the context toolbar, the empty board's prompt box and the chat's
 * composer read it; each of those names its command, which is shown only while the plugin is on.
 */
import type { PagePlugin, PluginHandler } from "@notorious/app/plugin";
import { AI_AGENT_COMMANDS } from "./aiAgentCommands.ts";
import { aiAgentPart } from "./aiAgentPart.ts";
import { ModelsSection } from "./modelsSection.tsx";
import { AI_AGENT_WORDS_PART } from "./aiAgentWords.ts";
import { ChatButton } from "./chatButton.tsx";
import { CHAT_HANDLERS } from "./chatHandlers.ts";
import { ChatLayer } from "./chatLayer.tsx";

/**
 * The AI agent plugin's view command handlers, by name: the chat's own, which every key, button
 * and pill of the chat runs through the one path of `runChatCommand`.
 */
export const AI_AGENT_HANDLERS: Readonly<Record<string, PluginHandler>> = CHAT_HANDLERS;

/**
 * The AI agent plugin's page parts.
 */
export const AI_AGENT_PAGE: PagePlugin = Object.freeze({
  plugin: "aiAgent",
  commands: AI_AGENT_COMMANDS,
  handlers: AI_AGENT_HANDLERS,
  boardPart: aiAgentPart,
  windowLayers: Object.freeze([ChatLayer]),
  titleBarItems: Object.freeze([ChatButton]),
  settingsViews: Object.freeze({ agents: ModelsSection }),
  words: AI_AGENT_WORDS_PART,
});
