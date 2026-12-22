/**
 * @module
 * @notorious/plugin-encryption: the encryption plugin (#1484, ADR-0340), the command that seals an
 * open vault's plain files in place and Encryption in Settings, Vault, with its confirmation, its
 * progress and Show the key. Its code lives here and reaches the app only through the interfaces
 * the app owns (`@notorious/app/plugin`, `@notorious/commands`); the app's composition hands
 * `ENCRYPTION_PAGE` to the page and `ENCRYPTION_COMMANDS` to the core (ADR-0364, ADR-0398). Every
 * cryptographic primitive, the vault's keys and their store, the sealed read and write path, the
 * conversion and its resumption, unlocking and the lock that keeps this plugin on while an
 * encrypted vault is open stay the core's. See README.md.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/plugin-encryption";

export { ENCRYPTION_PAGE } from "./src/encryptionPage.ts";
export { ENCRYPTION_COMMANDS } from "./src/encryptionCommands.ts";
