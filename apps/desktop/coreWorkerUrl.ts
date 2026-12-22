/**
 * @module
 * Where the core worker's module is: the app's own (`coreWorker.ts`), which composes the core with
 * the plugin packages (ADR-0364), kept apart so the host and the build name it without loading it.
 */

/**
 * The core worker's module.
 */
export const CORE_WORKER_URL: URL = new URL("./coreWorker.ts", import.meta.url);
