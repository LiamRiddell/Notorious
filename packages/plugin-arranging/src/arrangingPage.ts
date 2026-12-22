/**
 * @module
 * Everything the arranging plugin hands the page (ADR-0364): its commands and the handlers of its
 * view commands. The rows that run its commands (the selection toolbar's Align section, the
 * selection menu's Arrange and Flip rows, the Layout menu) are the shared menus', named by
 * command and shown only while the plugin is on (`pluginRows.ts`).
 */
import type { PagePlugin } from "@notorious/app/plugin";
import { ARRANGING_COMMANDS } from "./arrangingCommands.ts";
import { ARRANGING_HANDLERS } from "./arrangingHandlers.ts";
import { ARRANGING_WORDS_PART } from "./arrangingWords.ts";

/**
 * The arranging plugin's page parts.
 */
export const ARRANGING_PAGE: PagePlugin = Object.freeze({
  plugin: "arranging",
  commands: ARRANGING_COMMANDS,
  handlers: ARRANGING_HANDLERS,
  words: ARRANGING_WORDS_PART,
});
