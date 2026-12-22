/**
 * @module
 * The secrets of a vault's storage backends (#1424, ADR-0333): each backend's credentials (its
 * user and secret, as one) under `Notorious/storage/<backend id>`, and the vault's sync key, which
 * seals every file before it leaves this computer, under `Notorious/vault/<vault id>`. Both are
 * kept in Windows Credential Manager through the secret port the model keys use (secretPort.ts,
 * ADR-0207), and nowhere else: never in a vault, never in the app data folder, never in app state,
 * a snapshot, a log line or an error.
 *
 * There is no interim file for these. A computer where Credential Manager cannot be reached keeps
 * no backend at all, and says so in one sentence (`STORAGE_UNAVAILABLE`), rather than keep a
 * credential that opens a person's bucket in a file anyone can read. Every failure of the store is
 * one fixed sentence (`STORAGE_SECRETS_FAILED`), told by safe facts alone (keyStoreFailure.ts,
 * #1646): the store's own failure, which a careless adapter could fill with the secret it was
 * handed, is never kept.
 *
 * ```mermaid
 * flowchart LR
 *   BACKENDS["StorageBackends"] -->|"credentials (backend id)"| SECRETS["StorageSecrets"]
 *   BACKENDS -->|"sync key (vault id)"| SECRETS
 *   SECRETS -->|"secretTarget: Notorious/storage/id, Notorious/vault/id"| PORT{{SecretPort}}
 *   PORT --> MANAGER[("Windows Credential Manager")]
 * ```
 */
import {
  type SecretKind,
  secretTarget,
  STORAGE_CREDENTIALS,
  storageCredentials,
  SYNC_KEY_PATTERN,
} from "@notorious/protocol";
import { checkJson } from "@notorious/validation";
import { ArgumentError, IOError, NotSupportedError } from "@notorious/validation/errors";
import { decodeBase64Url, encodeBase64Url } from "@std/encoding";
import { keyStoreFailure, type KeyStoreRequest } from "./keyStoreFailure.ts";
import type { SecretPort } from "./secretPort.ts";

/**
 * What every failure to keep, read or delete a backend's secret says. It names no credential.
 */
export const STORAGE_SECRETS_FAILED = "Notorious could not keep the backend's credentials on " +
  "this device.";

/**
 * What adding a backend says on a computer where Credential Manager cannot be reached.
 */
export const STORAGE_UNAVAILABLE = "Storage backends keep their credentials in Windows " +
  "Credential Manager, which this computer cannot reach.";

/**
 * The bytes of a sync key: 256 bits, as the sync worker seals files with (#1423).
 */
export const SYNC_KEY_BYTES = 32;

/**
 * A backend's credentials: its access key id or user name, and its secret or password.
 */
export interface StorageCredentials {
  readonly user: string;
  readonly secret: string;
}

/**
 * A new sync key: 32 random bytes in base64url, 43 characters.
 */
export function newSyncKey(): string {
  return encodeBase64Url(crypto.getRandomValues(new Uint8Array(SYNC_KEY_BYTES)));
}

/**
 * The name a secret of `kind` for `id` is kept under; an id that is not one is refused before
 * the store is asked.
 */
function nameOf(kind: SecretKind, id: string): string {
  const target = secretTarget(kind, id);
  if (target === null) {
    throw new ArgumentError({ message: STORAGE_SECRETS_FAILED, context: { argument: kind } });
  }
  return target;
}

/**
 * The store's failure for a failure of the port in `request` for a secret of `kind`: the fixed
 * sentence and safe facts, with nothing of the port's own failure kept.
 */
function failed(kind: SecretKind, request: KeyStoreRequest): (error: unknown) => never {
  return (error) => {
    throw keyStoreFailure(error, {
      message: STORAGE_SECRETS_FAILED,
      store: "credentialStore",
      request,
      secret: kind,
    });
  };
}

/**
 * The backends' credentials and the vaults' sync keys, kept in Credential Manager.
 */
export class StorageSecrets {
  readonly #port: SecretPort;

  constructor(port: SecretPort) {
    this.#port = port;
  }

  /**
   * Whether anything can be kept: Credential Manager can be reached from here.
   */
  get available(): boolean {
    return this.#port.available;
  }

  /**
   * Refuses, in one sentence, when Credential Manager cannot be reached.
   */
  #reachable(): void {
    if (!this.#port.available) {
      throw new NotSupportedError({ message: STORAGE_UNAVAILABLE, context: { what: "storage" } });
    }
  }

  /**
   * Keeps a backend's credentials, replacing what was kept for it.
   */
  async putCredentials(backend: string, credentials: StorageCredentials): Promise<void> {
    this.#reachable();
    const target = nameOf("storage", backend);
    await this.#port.put(target, storageCredentials(credentials.user, credentials.secret))
      .catch(failed("storage", "put"));
  }

  /**
   * A backend's credentials, or null when none are kept. What is kept under the name and is not
   * credentials (another program wrote it) is never handed on.
   */
  async credentials(backend: string): Promise<StorageCredentials | null> {
    this.#reachable();
    const kept = await this.#port.get(nameOf("storage", backend)).catch(failed("storage", "get"));
    if (kept === null) return null;
    const read = checkJson(STORAGE_CREDENTIALS, kept);
    if (!read.ok) {
      throw new IOError({
        message: STORAGE_SECRETS_FAILED,
        part: "core",
        context: { kept: "not credentials" },
      });
    }
    return read.value;
  }

  /**
   * Deletes a backend's credentials; a backend with none is not an error.
   */
  async removeCredentials(backend: string): Promise<void> {
    this.#reachable();
    await this.#port.remove(nameOf("storage", backend)).catch(failed("storage", "remove"));
  }

  /**
   * The vault's sync key, or null when none is kept. What is kept and is not a key is never
   * handed on.
   */
  async syncKey(vault: string): Promise<string | null> {
    this.#reachable();
    const kept = await this.#port.get(nameOf("vault", vault)).catch(failed("vault", "get"));
    if (kept !== null && !SYNC_KEY_PATTERN.test(kept)) {
      throw new IOError({
        message: STORAGE_SECRETS_FAILED,
        part: "core",
        context: { kept: "key" },
      });
    }
    return kept;
  }

  /**
   * The vault's key as 32 bytes, or null when none is kept: the key of an encrypted vault is the
   * one key kept for the vault, the same 32 bytes sync derives its own key from (#1483, ADR-0339).
   * It is handed to the vault worker for the vault's one start and kept nowhere else.
   */
  async vaultKey(vault: string): Promise<Uint8Array | null> {
    const kept = await this.syncKey(vault);
    return kept === null ? null : decodeBase64Url(kept);
  }

  /**
   * Deletes the vault's key; a vault with none is not an error. Used when a vault made with a new
   * key was not made after all (#1484).
   */
  async removeSyncKey(vault: string): Promise<void> {
    this.#reachable();
    await this.#port.remove(nameOf("vault", vault)).catch(failed("vault", "remove"));
  }

  /**
   * The 32 bytes this device's key for `vault` is made from, or null when none is kept (ADR-0404
   * section 4). It is handed to the vault worker for the vault's one start and kept nowhere else.
   */
  async deviceSeed(vault: string): Promise<Uint8Array | null> {
    this.#reachable();
    const kept = await this.#port.get(nameOf("device", vault)).catch(failed("device", "get"));
    if (kept === null) return null;
    if (!SYNC_KEY_PATTERN.test(kept)) {
      throw new IOError({
        message: STORAGE_SECRETS_FAILED,
        part: "core",
        context: { kept: "key" },
      });
    }
    return decodeBase64Url(kept);
  }

  /**
   * Keeps the 32 bytes this device's key for `vault` is made from.
   */
  async putDeviceSeed(vault: string, seed: Uint8Array): Promise<void> {
    this.#reachable();
    if (seed.byteLength !== SYNC_KEY_BYTES) {
      throw new ArgumentError({ message: STORAGE_SECRETS_FAILED, context: { argument: "seed" } });
    }
    await this.#port.put(nameOf("device", vault), encodeBase64Url(seed))
      .catch(failed("device", "put"));
  }

  /**
   * Keeps the vault's sync key.
   */
  async putSyncKey(vault: string, key: string): Promise<void> {
    this.#reachable();
    if (!SYNC_KEY_PATTERN.test(key)) {
      throw new ArgumentError({ message: STORAGE_SECRETS_FAILED, context: { argument: "key" } });
    }
    await this.#port.put(nameOf("vault", vault), key).catch(failed("vault", "put"));
  }
}
