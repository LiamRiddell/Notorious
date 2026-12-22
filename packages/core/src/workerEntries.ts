/**
 * @module
 * The entries the app composes for the board-reading workers other than the board worker (#1590,
 * ADR-0368): the vault I/O, search, export, history and content workers. A worker that reads a board needs
 * the definitions of the kinds plugin packages own, and no core package may import a plugin
 * package, so the app writes one entry for each (`apps/desktop/plugins/workers/`) that joins the
 * plugins' model parts and then runs the package's own worker module. The entries reach the core
 * the way the board worker's does (ADR-0364): in the app's `CoreComposition`, as `workers`, which
 * `startCoreParts` hands here once. A thread of a composed role then starts from its entry;
 * without one (a test, a benchmark) it starts from its package's module, as before. The board
 * worker keeps its own path (`boardWorker`, `startBoardWorker`), composed with the plugins'
 * commands as well.
 *
 * Only the module a worker starts from is composed. Its fence is not: `threadPermissions` still
 * reads the specification's own module (`ThreadSpecification.module`, in the package), so every
 * folder, host, variable and library a worker may reach is exactly what it was, and a worker
 * loads its code through the core, never through its own fence.
 *
 * ```mermaid
 * flowchart LR
 *   APP["CoreComposition.workers"] -->|"startCoreParts, once"| TABLE["The composed entries"]
 *   START["startThread"] --> ENTRY{"An entry for the package module?"}
 *   ENTRY -->|"yes"| COMPOSED["new Worker(composed entry)"]
 *   ENTRY -->|"no"| PACKAGE["new Worker(package module)"]
 *   FENCE["threadPermissions: the package module's folder, the role's access"] --> COMPOSED
 *   FENCE --> PACKAGE
 * ```
 */
import { InvalidOperationError } from "@notorious/validation/errors";
import { SEARCH_WORKER_URL } from "@notorious/search";
import { EXPORT_WORKER_URL, VAULT_IO_WORKER_URL } from "@notorious/vault";
import { CONTENT_WORKER_URL, HISTORY_WORKER_URL } from "@notorious/collaboration-server";

/**
 * The roles, besides the board worker's, whose worker reads a board and so is composed with the
 * plugins' model parts.
 */
export const COMPOSED_ROLES = ["vault-io", "search", "export", "history", "content"] as const;

/**
 * One role whose worker reads a board, besides the board worker.
 */
export type ComposedRole = (typeof COMPOSED_ROLES)[number];

/**
 * An entry for every composed role.
 */
export type WorkerEntries = Readonly<Record<ComposedRole, URL>>;

/**
 * The package module each composed role's worker runs, which its composed entry imports.
 */
const PACKAGE_MODULES: Readonly<Record<ComposedRole, URL>> = Object.freeze({
  "vault-io": VAULT_IO_WORKER_URL,
  "search": SEARCH_WORKER_URL,
  "export": EXPORT_WORKER_URL,
  "history": HISTORY_WORKER_URL,
  "content": CONTENT_WORKER_URL,
});

/**
 * The entries composed in this process, by the package module each stands for; empty until the
 * app composes them.
 */
const ENTRIES = new Map<string, URL>();
/**
 * Whether `value` is a URL the core may start a worker from: a module on this computer (`file:`),
 * as every worker of the app is, never one from the network.
 */
function isLocalModule(value: unknown): value is URL {
  return value instanceof URL && value.protocol === "file:" && value.pathname.endsWith(".ts");
}

/**
 * Hands the core the app's entry for every role that reads a board. Composing the same entries
 * again changes nothing; composing other entries, or an entry that is not a local module, is a
 * bug in the app and refused whole, so no worker ever starts from a module it was not built with.
 */
export function composeWorkerEntries(entries: WorkerEntries): void {
  for (const role of COMPOSED_ROLES) {
    const entry: unknown = Reflect.get(entries, role);
    if (!isLocalModule(entry)) {
      throw new InvalidOperationError({
        message: `the ${role} worker's entry is not a module on this computer`,
        context: { role },
      });
    }
    const held = ENTRIES.get(PACKAGE_MODULES[role].href);
    if (held !== undefined && held.href !== entry.href) {
      throw new InvalidOperationError({
        message: `the ${role} worker's entry was composed already`,
        context: { role },
      });
    }
  }
  for (const role of COMPOSED_ROLES) ENTRIES.set(PACKAGE_MODULES[role].href, entries[role]);
}

/**
 * The module a thread whose specification names `module` starts from: the entry the app composed
 * for that package module, else `module` itself. A specification naming any other module (a
 * test's probe or impostor) starts from it as it is.
 */
export function workerEntryOf(module: URL): URL {
  return ENTRIES.get(module.href) ?? module;
}
