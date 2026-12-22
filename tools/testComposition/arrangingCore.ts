/**
 * @module
 * The arranging and templates plugins' commands in a test of the core (#1787): the sticky's core
 * (`#sticky-core`) started with the arranging plugin's commands (`board.block.layout`,
 * `board.block.flip`) and the templates plugin's too. A core test of what a held feature keeps
 * out, or of a board a layout and a flip made, runs them as the app's core does. Tests import it
 * only from a `tests/` folder, as `#arranging-core`, and spread `ARRANGING_CORE` into
 * `AppCore.start`.
 */
import { STICKY_CORE } from "./stickyCore.ts";
import { ARRANGING_COMMANDS } from "@notorious/plugin-arranging/commands";
import { TEMPLATES_COMMANDS } from "@notorious/plugin-templates/commands";

/**
 * What a test's core is started with: the stickies, arranging and templates plugins' commands and
 * the app's board worker.
 */
export const ARRANGING_CORE = Object.freeze({
  ...STICKY_CORE,
  pluginCommands: Object.freeze([
    ...STICKY_CORE.pluginCommands,
    ARRANGING_COMMANDS,
    TEMPLATES_COMMANDS,
  ]),
});
