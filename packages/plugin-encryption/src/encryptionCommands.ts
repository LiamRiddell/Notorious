/**
 * @module
 * The encryption plugin's command (#1484, ADR-0340, ADR-0398): sealing the open vault's plain files
 * in place. It is an app command, the person's alone: it chooses where the vault's key goes, so it
 * is not an MCP tool and no agent is offered it. It is data only, read by the core, its MCP gateway
 * and the page alike; the core answers it (`AppCore.encryptVault`), and the key store, the sealing
 * and every read and write of an encrypted vault stay the core's. Showing the key and unlocking a
 * locked vault are the core's commands, so an encrypted vault opens with no plugin package.
 */
import { type AppCommand, type CommandPlugin, object } from "@notorious/commands";

/**
 * The encryption plugin's commands, in the order the tool list shows them.
 */
export const ENCRYPTION_APP_COMMANDS: readonly AppCommand[] = Object.freeze([
  {
    kind: "app",
    name: "app.vault.encrypt",
    title: "Encrypt the vault",
    description: "Seals every file of the open vault in place (#1484, ADR-0340): each is written " +
      "sealed beside the plain one, read back and checked, and only then the plain one is " +
      "removed, so the vault is never unreadable and a quit or a crash midway is picked up " +
      "again when the vault opens. The vault's key is the one kept here already (its sync " +
      "key), or a new one made and kept before anything is sealed; if the key cannot be kept, " +
      "nothing is changed. Answers when the work has started; progress is the app's " +
      "`encryption`. It chooses where the key goes, so it is the person's alone and is not an " +
      "MCP tool.",
    effect: "write",
    input: object({}),
  },
]);

/**
 * What the encryption plugin hands the command registry of every process (ADR-0364).
 */
export const ENCRYPTION_COMMANDS: CommandPlugin = Object.freeze({
  plugin: "encryption",
  commands: ENCRYPTION_APP_COMMANDS,
});
