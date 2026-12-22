/**
 * @module
 * The vault I/O worker as the app starts it (#1590, ADR-0368): one vault's tree and the chunks of
 * its open boards, fenced to that vault's folder. It joins the plugin packages' model parts first
 * (`composedModel.ts`), so every kind a plugin owns is known before a block is read, then runs
 * the package's own worker module. The core starts it from here (`workerEntries.ts` in
 * `@notorious/core`) under the package module's fence: only the code it loads differs, never
 * what it may reach.
 */
import "./composedModel.ts";
import "@notorious/vault/worker";
