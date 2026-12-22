/**
 * @module
 * The export worker as the app starts it (#1590, ADR-0368): it writes one export into the one
 * folder the person chose, and nothing else. It joins the plugin packages' model parts first
 * (`composedModel.ts`), so it knows every kind a plugin owns as the core that made the export
 * does, then runs the package's own worker module. The core starts it from here
 * (`workerEntries.ts` in `@notorious/core`) under the package module's fence: only the code it
 * loads differs, never what it may reach.
 */
import "./composedModel.ts";
import "@notorious/vault/exportWorker";
