/**
 * @module
 * Encrypted vaults in the core (#1484, ADR-0340): making a vault's key before its first file,
 * turning an open vault of plain files into an encrypted one while it stays open, carrying that on
 * after a quit or a crash, showing the key to the person on their own press, and unlocking a vault
 * with a key copied from another device.
 *
 * The vault's 32-byte key is its sync key (ADR-0339), kept in Windows Credential Manager under the
 * vault's id (storageSecrets.ts) and nowhere else. It leaves the key store only for the vault
 * worker's start or the one conversion message, and for `app.vault.key.show`, to the person's own
 * window. Sealing is done by the vault worker in short steps; the core only asks for the next step
 * and tells the page how far it has got, so a conversion never holds the core and a quit between
 * two steps loses nothing: the vault opens as a mix of sealed and plain files and goes on.
 *
 * ```mermaid
 * flowchart TD
 *   Encrypt["app.vault.encrypt"] --> Key{{"key kept for the vault?"}}
 *   Key -->|"no: make and keep one first"| Begin["vault.encrypt.begin"]
 *   Key -->|"yes"| Begin
 *   Begin --> Step["vault.encrypt.step, 50 files"]
 *   Step -->|"more"| Step
 *   Step -->|"finished"| Done["encrypted: the manifest names the encryption"]
 *   Step -->|"a failure"| Paused["stopped, files safe: Carry on asks again"]
 *   Open["A vault opens half converted"] -->|"resumable"| Begin
 * ```
 */
import { ENCRYPT_STEP_FILES, type EncryptionView, VAULT_KEY_PATTERN } from "@notorious/protocol";
import {
  ArgumentError,
  InvalidOperationError,
  IOError,
  NotFoundError,
  NotSupportedError,
} from "@notorious/validation/errors";
import { decodeBase64Url } from "@std/encoding";
import { logFailure } from "./failureLog.ts";
import { keyStoreFailure, type KeyStoreRequest } from "./keyStoreFailure.ts";
import { newSyncKey, STORAGE_SECRETS_FAILED, type StorageSecrets } from "./storageSecrets.ts";
import type { EncryptionState, VaultThread } from "./vaultThread.ts";

/**
 * How often, at most, the page is told how far sealing has got: it reads the app again each time.
 */
const TELL_EVERY_MS = 400;

/**
 * Where a vault's conversion stands in this core.
 */
interface Run {
  done: number;
  total: number;
  running: boolean;
  /**
   * True when a step failed and sealing stopped, waiting to be carried on.
   */
  failed: boolean;
  /**
   * True once the vault is being let go, so the loop ends quietly.
   */
  canceled: boolean;
}

/**
 * The refusal of a vault key that cannot be kept or read in `request`, in words that say what was
 * and was not changed. Its cause is the store's failure told by safe facts alone
 * (keyStoreFailure.ts, #1646): nothing of the store's own error is kept, shown or logged.
 */
function keyRefused(
  outcome: string,
  request: KeyStoreRequest,
  caught: unknown,
): InvalidOperationError {
  const reason = caught instanceof NotSupportedError
    ? "cannot reach Windows Credential Manager"
    : "could not keep the vault's key in Windows Credential Manager";
  return new InvalidOperationError({
    code: "core.refused",
    message: `${outcome}, because Notorious ${reason}, where an encrypted vault's key is kept.`,
    cause: keyStoreFailure(caught, {
      message: STORAGE_SECRETS_FAILED,
      store: "credentialStore",
      request,
      secret: "vault",
    }),
  });
}

/**
 * The 32 bytes of a vault key written as 43 base64url characters; anything else is refused by
 * name, whatever it looks like. The text is never in the refusal.
 */
export function vaultKeyBytes(key: string): Uint8Array {
  const refusal = () =>
    new ArgumentError({
      message: "A vault key is 43 letters, digits, - and _, as Show the key copies it.",
      context: { argument: "key" },
    });
  if (!VAULT_KEY_PATTERN.test(key)) throw refusal();
  const bytes = decodeBase64Url(key);
  if (bytes.byteLength !== 32) throw refusal();
  return bytes;
}

/**
 * The encrypted vaults this core keeps: their keys, and the conversions under way.
 */
export class VaultEncryptions {
  readonly #secrets: StorageSecrets;
  readonly #changed: () => void;
  readonly #converted: (vault: string) => void;
  readonly #runs = new Map<string, Run>();
  #toldAt = 0;

  /**
   * `changed` tells the page to read the app again. `converted` is told when a vault's last file is
   * sealed, so what the core keeps beside the vault (the search index's saved files) is kept the
   * sealed way from then on (#1485).
   */
  constructor(secrets: StorageSecrets, changed: () => void, converted: (vault: string) => void) {
    this.#secrets = secrets;
    this.#changed = changed;
    this.#converted = converted;
  }

  /**
   * The vault's encryption as the page is shown it, from where the vault worker says it stands.
   */
  view(vault: string, state: EncryptionState): EncryptionView {
    const run = this.#runs.get(vault);
    return {
      state,
      done: run?.done ?? 0,
      total: run?.total ?? 0,
      running: run?.running ?? false,
      failed: run?.failed ?? false,
    };
  }

  /**
   * Whether a conversion of the vault is running now.
   */
  isRunning(vault: string): boolean {
    return this.#runs.get(vault)?.running === true;
  }

  /**
   * Makes the key of a vault about to be made and keeps it under the vault's id, before the first
   * file is written. If it cannot be kept, no vault is made and the refusal says so.
   */
  async makeKey(vault: string): Promise<Uint8Array> {
    const key = newSyncKey();
    await this.#keep(vault, key, "No vault was made");
    return decodeBase64Url(key);
  }

  /**
   * Takes back a key made for a vault that was not made after all. A failure to delete it is
   * logged; the person is already told no vault was made.
   */
  async discardKey(vault: string): Promise<void> {
    await this.#secrets.removeSyncKey(vault).catch((error) => logFailure(error));
  }

  /**
   * The key to encrypt an existing vault with: the one kept for it already (its sync key, so
   * every device that syncs it seals alike), or a new one made and kept first. If the key cannot be
   * kept or read nothing is changed.
   */
  async keyToEncrypt(vault: string): Promise<Uint8Array> {
    const kept = await this.#read(vault, "Nothing was changed");
    if (kept !== null) return decodeBase64Url(kept);
    const made = newSyncKey();
    await this.#keep(vault, made, "Nothing was changed");
    return decodeBase64Url(made);
  }

  /**
   * Keeps a key the person pasted for a vault that proved to be its key.
   */
  async keepGiven(vault: string, key: string): Promise<void> {
    await this.#keep(vault, key, "The vault was not opened");
  }

  /**
   * The vault's key as text, for the person to copy; refused when none is kept here.
   */
  async show(vault: string): Promise<string> {
    const kept = await this.#read(vault, "The key was not shown");
    if (kept === null) {
      throw new NotFoundError({
        message: "This device holds no key for this vault.",
        context: { what: "vault key" },
      });
    }
    return kept;
  }

  /**
   * The key kept for the vault, or null when none is; a store that cannot be read refuses by name
   * with `outcome` first.
   */
  async #read(vault: string, outcome: string): Promise<string | null> {
    try {
      return await this.#secrets.syncKey(vault);
    } catch (error) {
      if (!(error instanceof IOError || error instanceof NotSupportedError)) throw error;
      throw keyRefused(outcome, "get", error);
    }
  }

  /**
   * Keeps `key` under the vault's id, or refuses by name with `outcome` first.
   */
  async #keep(vault: string, key: string, outcome: string): Promise<void> {
    try {
      await this.#secrets.putSyncKey(vault, key);
    } catch (error) {
      if (!(error instanceof IOError || error instanceof NotSupportedError)) throw error;
      throw keyRefused(outcome, "put", error);
    }
  }

  /**
   * Begins turning the vault encrypted with `key`, or carries a conversion on, and answers once the
   * vault worker has staged it and knows how many files there are. Sealing then goes on in the
   * background, a few files at a time; the page reads how far it has got from `view`.
   */
  async begin(thread: VaultThread, vault: string, key: Uint8Array): Promise<void> {
    if (this.isRunning(vault)) return;
    const first = await thread.beginEncryption(key);
    const run: Run = {
      done: first.done,
      total: first.total,
      running: true,
      failed: false,
      canceled: false,
    };
    this.#runs.set(vault, run);
    this.#tell(true);
    void this.#drive(thread, vault, run);
  }

  /**
   * Stops the loop of a vault that is being let go: it ends at its next step, and what is sealed
   * stays sealed, for the next open to carry on.
   */
  cancel(vault: string): void {
    const run = this.#runs.get(vault);
    if (run !== undefined) run.canceled = true;
    this.#runs.delete(vault);
  }

  /**
   * Asks the vault worker for the next step until the vault is encrypted, a step fails or the vault
   * is let go. A failure is logged and shown as stopped, with the files safe; nothing is thrown.
   */
  async #drive(thread: VaultThread, vault: string, run: Run): Promise<void> {
    try {
      for (let finished = false; !finished && !run.canceled;) {
        const progress = await thread.stepEncryption(ENCRYPT_STEP_FILES);
        run.done = progress.done;
        run.total = progress.total;
        finished = progress.finished;
        this.#tell(finished);
      }
    } catch (error) {
      // A vault let go mid-step closes its channel; any other failure is shown as stopped.
      logFailure(error);
      if (!run.canceled) run.failed = true;
    } finally {
      run.running = false;
      if (!run.canceled) {
        if (thread.encryption === "encrypted") {
          this.#runs.delete(vault);
          this.#converted(vault);
        }
        this.#tell(true);
      }
    }
  }

  /**
   * Tells the page to read the app again, at most every `TELL_EVERY_MS` unless `force`.
   */
  #tell(force: boolean): void {
    const now = Date.now();
    if (!force && now - this.#toldAt < TELL_EVERY_MS) return;
    this.#toldAt = now;
    this.#changed();
  }
}
