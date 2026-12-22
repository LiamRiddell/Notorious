/**
 * @module
 * The sticky in a test of the core (#1544, ADR-0384): the sticky's model part joined in the test
 * process (`#sticky-kind`), the app's board-reading workers started from their app entries, which
 * join every plugin's model part as the app's do, and the options that start a core with the
 * stickies plugin's commands and the app's board worker (`STICKY_CORE`), so a core test that makes,
 * finds or exports a sticky as its example card runs as the app's core does. Tests import it first
 * as `#sticky-core`, only from a `tests/` folder, and spread `STICKY_CORE` into `AppCore.start`.
 */
import "../stickyKind.ts";
import { composeWorkerEntries } from "@notorious/core";
import { allowSlowThreadStart } from "@notorious/core/testing";
import { STICKIES_COMMANDS } from "@notorious/plugin-stickies/commands";
import { BOARD_WORKER_URL } from "../../apps/desktop/plugins/boardWorkerUrl.ts";
import { APP_WORKER_ENTRIES } from "../../apps/desktop/workers/workerUrls.ts";

composeWorkerEntries(APP_WORKER_ENTRIES);
// The first run in a checkout compiles the composed worker entries, which takes longer than the app's
// 30 seconds to a first ping; a built app does not pay it.
allowSlowThreadStart();

/**
 * What a test's core is started with: the stickies plugin's commands and the app's board worker.
 */
export const STICKY_CORE = Object.freeze({
  pluginCommands: Object.freeze([STICKIES_COMMANDS]),
  boardWorker: BOARD_WORKER_URL,
});
