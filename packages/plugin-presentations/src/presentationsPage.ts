/**
 * @module
 * Everything the presentations plugin hands the page (ADR-0364, ADR-0396): its commands, their
 * handlers, the part each open board keeps (the presentation, its keys and the links it follows)
 * the layer drawn in place of the board's chrome while the frames are presented and the Present
 * button beside the people on the board (ADR-0462).
 */
import type { PagePlugin } from "@notorious/app/plugin";
import { presentBoardPart } from "./presentBoardPart.ts";
import { PRESENTATIONS_COMMANDS } from "./presentCommands.ts";
import { PRESENT_HANDLERS } from "./presentHandlers.ts";
import { PresentPresence } from "./presentButton.tsx";
import { PresentLayer } from "./presentLayer.tsx";
import { PRESENTATIONS_WORDS_PART } from "./presentationsWords.ts";

/**
 * The presentations plugin's page parts.
 */
export const PRESENTATIONS_PAGE: PagePlugin = Object.freeze({
  plugin: "presentations",
  commands: PRESENTATIONS_COMMANDS,
  handlers: PRESENT_HANDLERS,
  boardPart: presentBoardPart,
  presentingViews: Object.freeze([PresentLayer]),
  presenceTrailing: Object.freeze([PresentPresence]),
  words: PRESENTATIONS_WORDS_PART,
});
