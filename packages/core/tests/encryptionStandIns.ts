/**
 * @module
 * A stand-in for the encryption plugin's one command (`app.vault.encrypt`), which its package
 * declares and the app composes (`@notorious/plugin-encryption`, ADR-0398). No package under
 * `packages/` imports a plugin package, so the core's tests hand their registry this; the core's
 * answer is the core's, and the plugin's own command is tested in its package and through the
 * app's composition. Showing the key and unlocking are the core's own commands and need no
 * stand-in.
 */
import { type AppCommand, type CommandPlugin, object } from "@notorious/commands";

/**
 * `app.vault.encrypt`, which takes nothing.
 */
const ENCRYPT: AppCommand = {
  kind: "app",
  name: "app.vault.encrypt",
  title: "app.vault.encrypt",
  description: "app.vault.encrypt",
  effect: "write",
  input: object({}),
};

/**
 * The encryption plugin's command, as the core reads it.
 */
export const ENCRYPTION_STAND_INS: CommandPlugin = Object.freeze({
  plugin: "encryption",
  commands: Object.freeze([ENCRYPT]),
});
