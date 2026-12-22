/// <reference lib="dom" />
/**
 * @module
 * Solve's Help on a selected note's toolbar: the shipped page has no documentation address yet, so
 * the bar shows no Help; once `solve.help.open` is registered (a stand-in here, as the plugin
 * registers it when the address is supplied) the bar ends with the quiet question mark button,
 * named Solve help, before More.
 */
import { joinPluginCommands, object } from "@notorious/commands";
import { PAGE_PLUGINS } from "../../packages/app/src/pagePlugins.ts";
import { PAGE_REGISTRY } from "../../packages/app/src/pageCommands/pageCommands.ts";
import { expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { selectAndSeeToolbar, toolbarControl, toolbarControls } from "./toolbarPlays.ts";

/**
 * The note of the single-block board.
 */
const NOTE = "kind-note";

/**
 * The Help control's id on the bar: its section's and its own.
 */
const HELP = "solve-help.solve-help";

/**
 * Registers a stand-in `solve.help.open`, as the Solve plugin does once its address is supplied;
 * answers how to take it away.
 */
function registerHelp(): () => void {
  return joinPluginCommands(PAGE_PLUGINS, PAGE_REGISTRY, [{
    plugin: "solve",
    commands: [{
      kind: "view",
      name: "solve.help.open",
      title: "Solve help",
      description: "Opens the Solve documentation (a story's stand-in).",
      effect: "read",
      input: object({}),
    }],
  }]);
}

/**
 * With no documentation address the note's bar offers no Help.
 */
export async function noHelpWithoutAnAddress(): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, NOTE);
  expectTrue(!toolbarControls().includes(HELP), "no Help that links to nothing");
}

/**
 * With the command registered the note's bar ends with Solve help, a named icon button.
 */
export async function helpOnTheNoteBar(): Promise<void> {
  const withdraw = registerHelp();
  try {
    const state = await settledHarness();
    await selectAndSeeToolbar(state, NOTE);
    expectTrue(toolbarControls().includes(HELP), "the bar offers Solve help");
    const button = toolbarControl(HELP);
    expectEqual(button.getAttribute("aria-label"), "Solve help", "named Solve help");
  } finally {
    withdraw();
  }
}
