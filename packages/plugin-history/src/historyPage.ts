/**
 * @module
 * Everything the history plugin hands the page (ADR-0364, ADR-0378): its commands, how its three
 * view commands run on the board's screen, the part of an open board that tells the core a person
 * is at it (ADR-0719), and the History view of the board's side panel. The
 * handlers reach only the board's side panel and its past moment (`PluginPort`); the board store
 * keeps both, since Activity shares the panel and the board draws the moment itself. The main
 * menu's History row stays in the shared View menu, shown only while `app.history.toggle` is.
 */
import type { PagePlugin, PluginHandler, PluginPort } from "@notorious/app/plugin";
import { SHOWN_INPUT } from "@notorious/commands";
import { HISTORY_COMMANDS, HISTORY_VIEW_INPUT } from "./historyCommands.ts";
import { historyBoardPart } from "./lookKeeper.ts";
import { HistoryView } from "./historyPanel.tsx";
import { HISTORY_WORDS_PART } from "./historyWords.ts";

/**
 * `app.history.toggle`: opens the side panel on History, or closes it when History shows; a
 * panel on another view stays as it is when asked to hide History.
 */
function toggle(input: unknown, port: PluginPort): void {
  const shown = SHOWN_INPUT.read(input, "input").visible ?? port.sidePanel !== "history";
  port.setSidePanel(shown ? "history" : port.sidePanel === "history" ? null : port.sidePanel);
}

/**
 * The history plugin's view command handlers, by name.
 */
export const HISTORY_HANDLERS: Readonly<Record<string, PluginHandler>> = Object.freeze({
  "app.history.toggle": { run: toggle },
  "app.history.view": {
    run: (input: unknown, port: PluginPort) =>
      port.viewPast(HISTORY_VIEW_INPUT.read(input, "input").index),
  },
  "app.history.back": {
    run: (_: unknown, port: PluginPort) => port.viewPast(null),
    available: (_: unknown, port: PluginPort) => port.pastIndex !== null,
  },
});

/**
 * The history plugin's page parts.
 */
export const HISTORY_PAGE: PagePlugin = Object.freeze({
  plugin: "history",
  commands: HISTORY_COMMANDS,
  handlers: HISTORY_HANDLERS,
  boardPart: historyBoardPart,
  sidePanelViews: Object.freeze({ history: HistoryView }),
  words: HISTORY_WORDS_PART,
});
