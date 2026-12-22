/**
 * @module
 * The connectors plugin's commands in a test of the core (#1544, ADR-0393): the sticky's core
 * (`#sticky-core`, the sticky joined and the app's board worker) started with the connectors
 * plugin's commands too, so a core test that runs one of them on its way (joining a released block,
 * `board.block.connect_near`) runs it as the app's core does. Tests import it only from a `tests/`
 * folder, as `#connectors-core`, and spread `CONNECTORS_CORE` into `AppCore.start`.
 */
import { STICKY_CORE } from "./stickyCore.ts";
import { CONNECTORS_COMMANDS } from "@notorious/plugin-connectors/commands";

/**
 * What a test's core is started with: the stickies and connectors plugins' commands and the app's
 * board worker.
 */
export const CONNECTORS_CORE = Object.freeze({
  ...STICKY_CORE,
  pluginCommands: Object.freeze([...STICKY_CORE.pluginCommands, CONNECTORS_COMMANDS]),
});
