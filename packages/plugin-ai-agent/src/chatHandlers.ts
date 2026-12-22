/**
 * @module
 * The shape commands' handlers (agent chat step 4): what the page does when `app.chat.toggle` and
 * the rest run on a board's screen, for a key, the palette or an agent. Each hands its input to
 * `runChatCommand`, the one path the title bar button, the pills and the keys inside the chat take
 * too, so the chat's state is the window's and not the board's.
 */
import type { PluginHandler } from "@notorious/app/plugin";
import { CHAT_COMMAND_NAMES } from "./chatCommands.ts";
import { runChatCommand } from "./chatRun.ts";

/**
 * The chat's handlers, by command name.
 */
export const CHAT_HANDLERS: Readonly<Record<string, PluginHandler>> = Object.freeze(
  Object.fromEntries(
    CHAT_COMMAND_NAMES.map((name): [string, PluginHandler] => [
      name,
      { run: (input: unknown) => void runChatCommand(name, input) },
    ]),
  ),
);
