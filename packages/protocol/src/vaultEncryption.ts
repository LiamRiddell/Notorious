/**
 * @module
 * An encrypted vault as the page is shown it and as the person's commands take it (#1484,
 * ADR-0340): whether the open vault's files are plain, being sealed or all sealed and how far
 * sealing has got, the key a locked vault is unlocked with, and what the key a person copies is.
 * The 32-byte key is the vault's sync key (the same slot in Windows Credential Manager, ADR-0339),
 * written as 43 base64url characters. It travels one way from the core to the person's own window
 * in `app.vault.key.show`, and one way back in `app.vault.unlock`; the snapshot never holds it.
 *
 * ```mermaid
 * flowchart LR
 *   NEW["New vault, Encrypt it"] -->|"app.vault.create, encrypted"| CORE["Core"]
 *   EXISTING["Settings, Encrypt this vault"] -->|"app.vault.encrypt"| CORE
 *   LOCKED["A locked vault's row"] -->|"app.vault.unlock, the pasted key"| CORE
 *   COPY["Show the key, Copy"] -->|"app.vault.key.show"| CORE
 *   CORE -->|"the key, made or kept"| MANAGER[("Credential Manager: Notorious/vault/id")]
 *   CORE -->|"sealing under way: encryption in app.snapshot, no key"| PAGE["Settings and the vault's status"]
 * ```
 */
import { boolean, type InferReadonly, number, object, oneOf, text } from "@notorious/validation";
import { SYNC_KEY_PATTERN } from "./storageBackend.ts";

/**
 * Where a vault's files stand: all plain, some sealed and some not, or all sealed.
 */
export const ENCRYPTION_STATES = ["plain", "converting", "encrypted"] as const;

/**
 * The open vault's encryption as the snapshot shows it: its state, how many of its files have been
 * looked at of how many (while converting), whether sealing is running now, and whether it stopped
 * because something failed and waits to be carried on. It holds no key.
 */
export const ENCRYPTION_VIEW = object({
  state: oneOf(ENCRYPTION_STATES),
  done: number({ min: 0, max: 100_000_000, whole: true }),
  total: number({ min: 0, max: 100_000_000, whole: true }),
  running: boolean(),
  failed: boolean(),
});

/**
 * The open vault's encryption as the snapshot shows it.
 */
export type EncryptionView = InferReadonly<typeof ENCRYPTION_VIEW>;

/**
 * A vault key as the person copies it between devices and pastes it to unlock a vault: the same
 * 43 base64url characters as a sync key.
 */
export const VAULT_KEY_PATTERN = SYNC_KEY_PATTERN;

/**
 * The text of a vault key, checked by shape before the core is asked to use it.
 */
export const VAULT_KEY = text({
  min: 43,
  max: 43,
  pattern: VAULT_KEY_PATTERN,
  description: "The vault's key, copied from a device that opens it: 43 letters, digits, - and _",
});

/**
 * What `app.vault.key.show` answers: the open vault's key, for the person to copy to another
 * device. It is the one secret ever sent back, to the person's own window alone, and no agent is
 * offered it.
 */
export const VAULT_KEY_ANSWER = object({ key: VAULT_KEY });

/**
 * How many files the core asks the vault worker to seal in one step.
 */
export const ENCRYPT_STEP_FILES = 50;
