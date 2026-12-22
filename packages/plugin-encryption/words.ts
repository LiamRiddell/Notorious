/**
 * @module
 * The encryption plugin's words (ADR-0401): its English, by id, which the app's second script carries
 * and the page brings in while the plugin is on. Data only: the plugin's code imports it as a type
 * (its words part, `pluginWords`), so none of it is in the page's first script.
 */
import type { PluginWordsSlice } from "@notorious/app/plugin";

/**
 * The encryption plugin's English, by id.
 */
export const ENCRYPTION_WORDS = {
  plugin: "encryption",
  english: {
    "vaultEncryption.failed": "Notorious could not do that. Your work is safe.",
    "vaultEncryption.refused": "Notorious could not do that. {reason}",
    "vaultEncryption.title": "Encryption",
    "vaultEncryption.showKey": "Show the key",
    "vaultEncryption.syncs":
      "This vault syncs to a storage backend, whose files were sealed before the vault was. Remove the backend in Storage first (the files there stay), encrypt the vault, then add the backend again to an empty folder.",
    "vaultEncryption.encrypt": "Encrypt this vault",
    "vaultEncryption.carryOn": "Carry on",
    "vaultEncryption.encrypted": "This vault is encrypted. Every file on this disk is sealed.",
    "vaultEncryption.encryptedHint":
      "To open it on another device, copy its key there. Keep the key somewhere safe: without it nobody can read the vault.",
    "vaultEncryption.plain": "This vault's files are plain on this disk.",
    "vaultEncryption.plainHint":
      "Encrypting seals every file with a key kept in Windows Credential Manager, so a copy of the folder shows nothing. It does not protect what a running Notorious shows.",
    "vaultEncryption.stopped":
      "Encrypting stopped. Your work is safe and the vault still opens. Carry on when you are ready.",
    "vaultEncryption.converting": "Encrypting. Your work is safe, and you can keep working.",
    "vaultEncryption.progressLabel": "Sealing files",
    "vaultEncryption.progress":
      "{done, number} of {total, number} {total, plural, one {file} other {files}}",
    "vaultEncryption.confirmSubmit": "Encrypt",
    "vaultEncryption.cancel": "Cancel",
    "vaultEncryption.confirmTitle": "Encrypt {name}?",
    "vaultEncryption.confirmSafe":
      "Your work is safe. The vault stays readable the whole time, and you can keep working in it.",
    "vaultEncryption.confirmHow":
      "Each file is sealed beside its plain copy and checked, and only then is the plain copy removed. If Notorious closes partway, the vault opens as it is and carries on.",
    "vaultEncryption.confirmLimits":
      "The key is made here and kept in Windows Credential Manager, never in the vault. Without it nobody can read the vault, you included, so copy it somewhere safe once it is done.",
    "vaultEncryption.copy": "Copy",
    "vaultEncryption.close": "Close",
    "vaultEncryption.keyTitle": "Key for {vault}",
    "vaultEncryption.keyDescription":
      "Paste it on another device when that asks for this vault's key. Keep it private: with it, anyone with a copy of the vault's folder can read it.",
    "vaultEncryption.keyLabel": "Vault key",
    "vaultEncryption.copied": "Copied to the clipboard.",
  },
} as const satisfies PluginWordsSlice;
