/**
 * @module
 * What the encryption plugin draws on the app's own screens (ADR-0398): Encryption in Settings,
 * Vault, with its actions made from the app's command port. It is drawn only while the plugin is
 * on, which it always is while an encrypted vault is open (ADR-0362). The vault's encryption
 * reaches it in the app snapshot (`encryption`), which never holds a key; the key comes back only
 * on the person's own press of Show the key, and is never kept in the page.
 *
 * ```mermaid
 * flowchart LR
 *   APP["App snapshot: encryption, storage"] --> SETTINGS["EncryptionSettings: VaultEncryption"]
 *   PORT["AppCommandPort"] -->|"encryptionActions"| SETTINGS
 * ```
 */
import type { ReactNode } from "react";
import { VAULT_KEY_ANSWER } from "@notorious/protocol";
import type { AppCommandPort, SettingsViewProps } from "@notorious/app/plugin";
import { type EncryptionActions, VaultEncryption } from "./vaultEncryption.tsx";

/**
 * Settings, Vault, Encryption's actions, each a registered command run through the app's port:
 * Encrypt and Carry on run the plugin's `app.vault.encrypt`, and the key comes back only on Show
 * the key (`app.vault.key.show`, the core's).
 */
export function encryptionActions(commands: AppCommandPort): EncryptionActions {
  return {
    encrypt: () => commands.run("app.vault.encrypt", {}),
    showKey: async () => (await commands.ask("app.vault.key.show", {}, VAULT_KEY_ANSWER)).key,
  };
}

/**
 * Encryption in Settings, Vault, for the open vault, with its actions where the app can run them.
 * Settings draws it only with a vault open.
 */
export function EncryptionSettings(props: SettingsViewProps): ReactNode {
  const commands = props.commands;
  return (
    <VaultEncryption
      encryption={props.app.encryption}
      vault={props.app.vault?.name ?? ""}
      syncs={(props.app.storage?.backends.length ?? 0) > 0}
      {...(commands === undefined ? {} : { actions: encryptionActions(commands) })}
    />
  );
}
