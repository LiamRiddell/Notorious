/**
 * @module
 * @notorious/plugin-sync: the sync plugin (#1424, ADR-0333), the commands that add, test, pause
 * and remove the open vault's storage backends and show its sync key, Settings, Storage and the
 * Storage row in the vault's sidebar. Its code lives here and reaches the app only through the
 * interfaces the app owns (`@notorious/app/plugin`, `@notorious/commands`); the app's composition
 * hands `SYNC_PAGE` to the page and `SYNC_COMMANDS` to the core (ADR-0364, ADR-0383). The sync
 * providers, their adapters, the backends this device keeps, their credentials and the sync loop
 * stay the core's. See README.md.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/plugin-sync";

export { SYNC_PAGE } from "./src/syncPage.ts";
export { SYNC_COMMANDS } from "./src/syncCommands.ts";
