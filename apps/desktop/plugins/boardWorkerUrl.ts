/**
 * @module
 * Where the app's board worker is (`workers/boardWorker.ts`, ADR-0364): the collaboration
 * server's worker composed with the plugin packages' commands. Kept apart so the core worker and
 * the build name it without loading it. The fence lets a worker read the folder above its module
 * (`threads.ts`), here `apps/desktop/plugins/`: the composition and nothing else of the app.
 */

/**
 * The app's board worker module.
 */
export const BOARD_WORKER_URL: URL = new URL("./workers/boardWorker.ts", import.meta.url);
