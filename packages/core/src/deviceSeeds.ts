/**
 * @module
 * This device's key for each vault (ADR-0404 §4): 32 random bytes the vault worker makes an Ed25519
 * key pair from, kept in the OS key store as `Notorious/device/<vault id>` beside the vault's key,
 * and made the first time a vault is opened or created on this device. On a computer with no key
 * store the core cannot reach (a Linux desktop with no keyring, and the tests), the bytes are kept
 * in app state instead, under `device.key.v<vault id>`, inside the app data folder that only this
 * user's account can read: weaker than the key store, and named so in `security.md`. Either way the
 * bytes are handed to the vault worker for the vault's one start and kept nowhere else in the core.
 */
import { decodeBase64, encodeBase64 } from "@std/encoding";
import type { AppState } from "@notorious/vault";
import { ArgumentError, IOError, NotSupportedError } from "@notorious/validation/errors";
import { logFailure } from "@notorious/validation/errorReports";
import type { StorageSecrets } from "./storageSecrets.ts";

/**
 * The bytes a device key is made from.
 */
const SEED_BYTES = 32;

/**
 * A vault id.
 */
const VAULT_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * 32 bytes in base 64.
 */
const SEED_TEXT = /^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/;

/**
 * Where this device's keys for its vaults are kept.
 */
export class DeviceSeeds {
  readonly #secrets: StorageSecrets;
  readonly #settings: AppState;

  constructor(secrets: StorageSecrets, settings: AppState) {
    this.#secrets = secrets;
    this.#settings = settings;
  }

  /**
   * The bytes of this device's key for `vault`, made and kept the first time it is asked for.
   */
  async seedFor(vault: string): Promise<Uint8Array> {
    if (!VAULT_ID.test(vault)) {
      throw new ArgumentError({ code: "vault.bad-id", message: "a vault id is 26 characters" });
    }
    if (this.#secrets.available) {
      const kept = await this.#fromKeyStore(vault);
      if (kept !== null) return kept;
    }
    const setting = `device.key.v${vault}`;
    const stored = await this.#settings.getSetting(setting);
    if (typeof stored === "string" && SEED_TEXT.test(stored)) return decodeBase64(stored);
    const seed = crypto.getRandomValues(new Uint8Array(SEED_BYTES));
    if (this.#secrets.available && await this.#intoKeyStore(vault, seed)) return seed;
    await this.#settings.setSetting(setting, encodeBase64(seed));
    return seed;
  }

  /**
   * The bytes the key store keeps for `vault`, made and kept there when it keeps none, or null when
   * the store failed (logged), so the vault still opens with the app state's.
   */
  async #fromKeyStore(vault: string): Promise<Uint8Array | null> {
    try {
      const kept = await this.#secrets.deviceSeed(vault);
      if (kept !== null && kept.byteLength === SEED_BYTES) return kept;
      return null;
    } catch (error) {
      if (!(error instanceof IOError || error instanceof NotSupportedError)) throw error;
      logFailure(error);
      return null;
    }
  }

  /**
   * Keeps `seed` in the key store; false when the store failed (logged).
   */
  async #intoKeyStore(vault: string, seed: Uint8Array): Promise<boolean> {
    try {
      await this.#secrets.putDeviceSeed(vault, seed);
      return true;
    } catch (error) {
      if (!(error instanceof IOError || error instanceof NotSupportedError)) throw error;
      logFailure(error);
      return false;
    }
  }
}
