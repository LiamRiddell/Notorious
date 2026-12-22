/**
 * @module
 * The board menu's View, Timer row (#993, #1908): one row that opens the timer's setup, in place
 * of the lengths it once listed, with Ctrl+Alt+T beside it. The timers plugin adds it after
 * Present (ADR-0364); the menu draws it only while `app.timer.setup` is shown, so it goes with the
 * plugin, and with presence off the plugin is off and offers nothing.
 */
import type { NuiMenuItem } from "@notorious/ui/kit";
import { type BoardMenuEntry, type PageCall } from "@notorious/app/plugin";
import { chordLabel, parseChord } from "@notorious/commands";
import { translate } from "./timerWords.ts";

/**
 * The value of the Timer row.
 */
const ROW = "view.timer";

/**
 * The Timer row, with its key.
 */
function timerItem(): NuiMenuItem {
  return {
    label: translate("boardMenu.view.timer"),
    value: ROW,
    icon: "timer",
    kbd: chordLabel(parseChord("Ctrl+Alt+T")),
  };
}

/**
 * The Timer row as the timers plugin hands it to the board menu: it opens the setup.
 */
export const TIMER_MENU: BoardMenuEntry = Object.freeze({
  item: timerItem,
  calls: new Map<string, PageCall>([[ROW, { command: "app.timer.setup", input: {} }]]),
});
