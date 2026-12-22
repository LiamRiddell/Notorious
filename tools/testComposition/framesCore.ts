/**
 * @module
 * The frames plugin's commands in a test of the core (#1787): the sticky's core (`#sticky-core`)
 * started with the frames plugin's commands (`board.frame.clip`, `board.frame.fit`), so a core test
 * of what a held feature keeps out, or of a board a frame made, runs them as the app's core does.
 * Tests import it only from a `tests/` folder, as `#frames-core`, and spread `FRAMES_CORE` into
 * `AppCore.start`.
 */
import { STICKY_CORE } from "./stickyCore.ts";
import { FRAMES_COMMANDS } from "@notorious/plugin-frames/commands";

/**
 * What a test's core is started with: the stickies and frames plugins' commands and the app's
 * board worker.
 */
export const FRAMES_CORE = Object.freeze({
  ...STICKY_CORE,
  pluginCommands: Object.freeze([...STICKY_CORE.pluginCommands, FRAMES_COMMANDS]),
});
