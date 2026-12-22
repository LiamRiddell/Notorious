/**
 * @module
 * Everything the timers plugin hands the page (ADR-0364): its commands, their handlers, the part
 * each open board keeps, the card drawn over the board and the board menu's Timer submenu.
 */
import type { PagePlugin } from "@notorious/app/plugin";
import { BoardTimer } from "./boardTimerCard.tsx";
import { timerBoardPart } from "./timerBoardPart.ts";
import { TIMERS_COMMANDS } from "./timerCommands.ts";
import { TIMER_HANDLERS } from "./timerHandlers.ts";
import { TIMER_MENU } from "./timerMenu.ts";
import { TIMER_WORDS } from "./timerWords.ts";

/**
 * The timers plugin's page parts.
 */
export const TIMERS_PAGE: PagePlugin = Object.freeze({
  plugin: "timers",
  commands: TIMERS_COMMANDS,
  handlers: TIMER_HANDLERS,
  boardPart: timerBoardPart,
  boardViews: Object.freeze([BoardTimer]),
  viewMenu: Object.freeze([TIMER_MENU]),
  words: TIMER_WORDS,
});
