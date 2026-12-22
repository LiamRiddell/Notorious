/**
 * @module
 * Everything the encryption plugin hands the page (ADR-0364, ADR-0398): its command and Encryption
 * in Settings, Vault. It has no board parts: sealing works on the vault's files, never on an open
 * board, and every read and write of an encrypted vault is the core's.
 *
 * ```mermaid
 * flowchart LR
 *   PAGE["ENCRYPTION_PAGE"] --> CMDS["ENCRYPTION_COMMANDS"]
 *   PAGE --> SETTINGS["settingsViews.encryption: EncryptionSettings"]
 * ```
 */
import type { PagePlugin } from "@notorious/app/plugin";
import { ENCRYPTION_COMMANDS } from "./encryptionCommands.ts";
import { EncryptionSettings } from "./encryptionViews.tsx";
import { ENCRYPTION_WORDS_PART } from "./encryptionWords.ts";

/**
 * The encryption plugin's page parts.
 */
export const ENCRYPTION_PAGE: PagePlugin = Object.freeze({
  plugin: "encryption",
  commands: ENCRYPTION_COMMANDS,
  settingsViews: Object.freeze({ encryption: EncryptionSettings }),
  words: ENCRYPTION_WORDS_PART,
});
