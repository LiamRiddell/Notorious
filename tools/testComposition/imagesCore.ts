/**
 * @module
 * The images plugin's commands, beside the arranging and templates plugins', in a test of the core
 * (#1787): `#arranging-core` started with the images plugin's commands too
 * (`board.image.match_size`), so a core test of what a held feature keeps out runs them as the
 * app's core does. Tests import it only from a `tests/` folder, as `#images-core`, and spread
 * `IMAGES_CORE` into `AppCore.start`.
 */
import { ARRANGING_CORE } from "./arrangingCore.ts";
import { IMAGES_COMMANDS } from "@notorious/plugin-images/commands";

/**
 * What a test's core is started with: the stickies, arranging, templates and images plugins'
 * commands and the app's board worker.
 */
export const IMAGES_CORE = Object.freeze({
  ...ARRANGING_CORE,
  pluginCommands: Object.freeze([...ARRANGING_CORE.pluginCommands, IMAGES_COMMANDS]),
});
