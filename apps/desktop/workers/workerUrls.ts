/**
 * @module
 * Where the app's other board-reading workers are (#1590, ADR-0368): the vault I/O, search,
 * export, history and content workers, each its package's own worker module composed with the plugin
 * packages' model parts (this folder). The board worker is `../plugins/boardWorkerUrl.ts`
 * (ADR-0364). Kept apart so the core worker, `deno task page:dev` and the build name them without
 * loading them.
 * The core starts each from here in the fence of its package's module, so what each may reach is
 * exactly what it was; only the code it loads is composed.
 */
import type { WorkerEntries } from "@notorious/core";

/**
 * The app's entry for each board-reading worker other than the board worker, by role.
 */
export const APP_WORKER_ENTRIES: WorkerEntries = Object.freeze({
  "vault-io": new URL("./vaultWorker.ts", import.meta.url),
  "search": new URL("./searchWorker.ts", import.meta.url),
  "export": new URL("./exportWorker.ts", import.meta.url),
  "history": new URL("./historyWorker.ts", import.meta.url),
  "content": new URL("./contentWorker.ts", import.meta.url),
});
