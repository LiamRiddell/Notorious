/**
 * @module
 * Solve's Help on a selected note's toolbar: one quiet icon button, a question mark labeled Solve
 * help, at the bar's end and the first into More when space is short. It runs the Solve plugin's
 * `solve.help.open` (`@notorious/plugin-solve`), which opens the Solve documentation in the
 * browser through the core. The section shows only while that command is registered: the plugin
 * registers it only once the documentation's address is supplied and only while Solve is on, so
 * the button never links to nothing.
 */
import { PAGE_REGISTRY } from "../../pageCommands/pageCommands.ts";
import { worded } from "./worded.ts";
import { SECTION_ORDER } from "./sections.ts";
import type { ToolbarControl, ToolbarSection } from "./toolbarItem.ts";

/**
 * The Solve plugin's Help command, by name: the app imports no plugin package.
 */
export const SOLVE_HELP_COMMAND = "solve.help.open";

/**
 * Whether Solve's Help may be offered now: its command is registered on the page.
 */
export function solveHelpIsOffered(): boolean {
  return PAGE_REGISTRY.get(SOLVE_HELP_COMMAND) !== undefined;
}

/**
 * The Help section of a note's toolbar.
 */
export const SOLVE_HELP_SECTION: ToolbarSection = Object.freeze({
  id: "solve-help",
  // After Lock, before the reactions, comments and Ask an agent the bar adds itself.
  order: SECTION_ORDER.solveHelp,
  // The lowest on the bar, so it is the first to move into More.
  priority: 1,
  mode: "block",
  shows: solveHelpIsOffered,
  controls: Object.freeze([
    worded<ToolbarControl>("bar.solveHelp", {
      id: "solve-help",
      kind: "button",
      icon: "circle-help",
      action: Object.freeze({ command: SOLVE_HELP_COMMAND, inputs: () => [{}] }),
      state: () => undefined,
      enabled: () => true,
    }),
  ]),
});
