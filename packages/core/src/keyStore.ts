/**
 * @module
 * The key store (#926, ADR-0207): where the keys of the models a person added are kept, behind a
 * small interface Notorious owns. Everything else in the core asks this interface and never
 * learns where a key lives. On Windows the keys are kept in Credential Manager, on macOS in the
 * Keychain and on Linux in the Secret Service (credentialKeyStore.ts, #1439, #1462), and keys an
 * earlier version left in the interim file (fileKeyStore.ts) are moved there (keyMove.ts). A Linux
 * computer with no running keyring keeps them in an encrypted file the person unlocks with a
 * passphrase (encryptedKeyStore.ts); any other system without a store keeps the interim file.
 *
 * A key is read back only by the code that makes a model call (the provider adapter's caller,
 * in the core). It is never part of app state, a snapshot, a log line, an error message, an
 * export or anything synced.
 *
 * ```mermaid
 * flowchart LR
 *   ADD["app.provider.add"] -->|put| STORE{{KeyStore}}
 *   REMOVE["app.provider.remove"] -->|remove| STORE
 *   CALL["Model call (later)"] -->|get| STORE
 *   STORE --> KEYCHAIN["Credential Manager, Keychain or Secret Service"]
 *   STORE -.->|"Linux, no keyring"| ENCRYPTED["Encrypted file, unlocked with a passphrase"]
 *   STORE -.->|"no store"| FILE["Interim: file in the app data folder"]
 * ```
 */
import { type KeyStoreKind, MAX_MODEL_KEY } from "@notorious/protocol";

/**
 * What a key is kept for: a model (before ADR-0539) or a provider, under its own id. The kind is
 * part of the name the computer's credential store keeps it under, so the two can never meet.
 */
export type KeyOwner = "model" | "provider";

/**
 * What every refusal of a key store says. It names no path, no credential and no key.
 */
export const KEY_STORE_FAILED = "Notorious could not keep the key on this device.";

/**
 * A key as kept: printable ASCII with no space.
 */
export const KEY_PATTERN = /^[\x21-\x7e]+$/;

/**
 * A model id as kept: a ULID.
 */
export const MODEL_ID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * Whether `key` can be kept for `model`: a model's id, and a key of printable ASCII no longer
 * than MAX_MODEL_KEY, which every store reads back as it was written.
 */
export function keepable(model: string, key: string): boolean {
  return MODEL_ID_PATTERN.test(model) && KEY_PATTERN.test(key) && key.length <= MAX_MODEL_KEY;
}

/**
 * A store that stays shut until the person gives a passphrase (#1462, ADR-0352).
 */
export interface Unlocking {
  /**
   * Whether the store is shut: every request is refused until it is opened.
   */
  readonly locked: boolean;
  /**
   * Whether the file exists, so the person is asked for the passphrase it was made with rather
   * than for a new one.
   */
  exists(): Promise<boolean>;
  /**
   * Opens the store with a passphrase, or makes it with that one when it does not exist yet.
   * Rejects, by name, a passphrase that does not open it or cannot make one.
   */
  unlock(passphrase: string): Promise<void>;
}

/**
 * The kind of store a system with a credential store keeps the keys in: Credential Manager on
 * Windows, the Keychain on macOS and the Secret Service on Linux; null for any other system.
 */
export function credentialStoreKindOf(os: string = Deno.build.os): KeyStoreKind | null {
  if (os === "windows") return "credentialManager";
  if (os === "darwin") return "keychain";
  if (os === "linux") return "secretService";
  return null;
}

/**
 * Keys by the id of the provider (or, before ADR-0539, the model) they belong to. Every request
 * takes the owner's kind last; it is a model's when left out. Only the computer's own credential
 * store (and the memory store) uses it: the interim file and the encrypted file key by the id
 * alone and ignore the owner, which is safe because ids are ULIDs and so never meet across kinds.
 */
export interface KeyStore {
  /**
   * What holds the keys: `credentialManager`, `keychain` or `secretService` for the computer's
   * own store, `encryptedFile` for the passphrase's, `interimFile` for the file store that is not
   * encrypted, or `memory`. Settings says so where it is the interim file; it is shown nowhere a
   * key could be.
   */
  readonly kind: KeyStoreKind;
  /**
   * The way to open the store, for one that stays shut until the person gives a passphrase.
   */
  readonly unlocking?: Unlocking | undefined;
  /**
   * Keeps the key of a model, replacing one already kept. Rejects when it cannot, with a message
   * that never holds the key.
   */
  put(model: string, key: string, owner?: KeyOwner): Promise<void>;
  /**
   * The key kept for a model, or null when none is.
   */
  get(model: string, owner?: KeyOwner): Promise<string | null>;
  /**
   * Whether a key is kept for a model, without reading it out.
   */
  has(model: string, owner?: KeyOwner): Promise<boolean>;
  /**
   * Deletes the key of a model; a model with none is not an error.
   */
  remove(model: string, owner?: KeyOwner): Promise<void>;
}

/**
 * A key store in memory, for tests and for a core that keeps nothing on disk. It forgets
 * everything when the process ends.
 */
export class MemoryKeyStore implements KeyStore {
  readonly kind: KeyStoreKind = "memory";
  readonly #keys = new Map<string, string>();

  put(model: string, key: string, owner: KeyOwner = "model"): Promise<void> {
    this.#keys.set(`${owner}/${model}`, key);
    return Promise.resolve();
  }
  get(model: string, owner: KeyOwner = "model"): Promise<string | null> {
    return Promise.resolve(this.#keys.get(`${owner}/${model}`) ?? null);
  }
  has(model: string, owner: KeyOwner = "model"): Promise<boolean> {
    return Promise.resolve(this.#keys.has(`${owner}/${model}`));
  }
  remove(model: string, owner: KeyOwner = "model"): Promise<void> {
    this.#keys.delete(`${owner}/${model}`);
    return Promise.resolve();
  }
}
