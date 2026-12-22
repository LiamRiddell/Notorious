/**
 * @module
 * Everything the templates plugin hands the page (ADR-0364, ADR-0380): its commands, their
 * handlers, the part each open board keeps and the two dialogs drawn over the board.
 *
 * ```mermaid
 * flowchart LR
 *   PAGE["TEMPLATES_PAGE"] --> CMDS["TEMPLATES_COMMANDS"]
 *   PAGE --> HANDLERS["TEMPLATE_HANDLERS"]
 *   PAGE --> PART["templatesBoardPart"]
 *   PAGE --> DIALOGS["boardDialogs: TemplateBoardDialogs"]
 * ```
 */
import type { PagePlugin } from "@notorious/app/plugin";
import { TemplateBoardDialogs } from "./templateBoardDialogs.tsx";
import { TEMPLATES_COMMANDS } from "./templateCommands.ts";
import { TEMPLATE_HANDLERS } from "./templateHandlers.ts";
import { templatesBoardPart } from "./templatesBoardPart.ts";
import { TEMPLATES_WORDS_PART } from "./templatesWords.ts";

/**
 * The templates plugin's page parts.
 */
export const TEMPLATES_PAGE: PagePlugin = Object.freeze({
  plugin: "templates",
  commands: TEMPLATES_COMMANDS,
  handlers: TEMPLATE_HANDLERS,
  boardPart: templatesBoardPart,
  boardDialogs: Object.freeze([TemplateBoardDialogs]),
  words: TEMPLATES_WORDS_PART,
});
