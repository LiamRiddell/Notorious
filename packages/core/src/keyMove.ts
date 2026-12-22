/**
 * @module
 * Moving the keys out of the interim file (#1439, ADR-0207 addendum). An earlier version kept the
 * keys of the models in `modelKeys.json` in the app data folder; on Windows they now belong in
 * Credential Manager. On each start the core moves every key still in the file into Credential
 * Manager, reads each back, and removes the file only once every one of them is there, so a
 * failure part way (Windows refusing, the app quitting) loses no key: the file stays, and the move
 * runs again on the next start.
 *
 * Until the file is gone, the key store reads Credential Manager first and the file second, so a
 * key not yet moved is still found, and Credential Manager once more when both say nothing, since
 * the move writes there before it removes the file and so a key that moved between the two reads
 * is found by the third (#2974); a key written now goes to Credential Manager alone, and its
 * copy in the file, if any, is removed. A key already in Credential Manager is never overwritten by
 * the file's, since anything written there is as new as the file or newer. The move and every
 * write take turns, so removing a model while its key moves cannot leave the key behind.
 *
 * A system without a credential store keeps the file as its store, except Linux, which keeps an
 * encrypted file under a passphrase and moves the keys in once it is unlocked (keyStoreFor).
 *
 * ```mermaid
 * flowchart TD
 *   START["Core starts"] --> AVAILABLE{"Credential Manager?"}
 *   AVAILABLE -->|no| FILE["The interim file is the store"]
 *   AVAILABLE -->|yes| MOVING["Credential Manager, then the file"]
 *   MOVING --> EACH["Each key in the file: put unless kept, read back"]
 *   EACH -->|"every key reads back"| REMOVE["Remove modelKeys.json"]
 *   EACH -->|"any fails"| KEEP["Keep the file, try on the next start"]
 * ```
 */
import type { KeyStoreKind } from "@notorious/protocol";
import { IOError } from "@notorious/validation/errors";
import { logError, loggedFallback } from "@notorious/validation/errorReports";
import { dirname, join } from "@std/path";
import { CredentialKeyStore } from "./credentialKeyStore.ts";
import { ENCRYPTED_KEY_FILE, EncryptedFileKeyStore } from "./encryptedKeyStore.ts";
import { logFailure } from "./failureLog.ts";
import { FileKeyStore } from "./fileKeyStore.ts";
import { credentialStoreKindOf, type KeyOwner, type KeyStore, type Unlocking } from "./keyStore.ts";
import type { SecretPort } from "./secretPort.ts";

/**
 * How a move went: the keys now in Credential Manager, the keys left in the file, and whether the
 * file was removed.
 */
export interface KeyMove {
  readonly moved: number;
  readonly left: number;
  readonly removed: boolean;
}

/**
 * The keys in Credential Manager, with the interim file read second until the move removes it.
 */
export class MovingKeyStore implements KeyStore {
  readonly kind: KeyStoreKind;
  readonly #keychain: KeyStore;
  readonly #file: FileKeyStore;
  #turns: Promise<void> = Promise.resolve();

  constructor(keychain: KeyStore, file: FileKeyStore) {
    this.kind = keychain.kind;
    this.#keychain = keychain;
    this.#file = file;
  }

  /**
   * The way to open the store when it is one that stays shut until a passphrase is given: it opens
   * the store, and then moves the keys the interim file kept into it, which could not move while it
   * was shut.
   */
  get unlocking(): Unlocking | undefined {
    const inner = this.#keychain.unlocking;
    if (inner === undefined) return undefined;
    return {
      get locked() {
        return inner.locked;
      },
      exists: () => inner.exists(),
      unlock: async (passphrase) => {
        await inner.unlock(passphrase);
        await this.move();
      },
    };
  }

  put(model: string, key: string, owner: KeyOwner = "model"): Promise<void> {
    return this.#turn(async () => {
      await this.#keychain.put(model, key, owner);
      // The new key is kept; an old copy the file could not drop is never read before it.
      await this.#file.remove(model).catch((error) => loggedFallback(error, undefined, "core"));
    });
  }

  async get(model: string, owner: KeyOwner = "model"): Promise<string | null> {
    let kept: string | null;
    try {
      kept = await this.#keychain.get(model, owner);
    } catch (error) {
      // Credential Manager failing does not hide a key the file still holds.
      const old = await this.#file.get(model);
      if (old === null) throw error;
      logFailure(error);
      return old;
    }
    if (kept !== null) return kept;
    const old = await this.#file.get(model);
    if (old !== null) return old;
    // Neither read found it, yet the move runs beside this read: it puts the key in Credential
    // Manager before it removes the file, so a key that moved between the two reads is there now.
    // Read once more, so a key that exists is never answered as missing (#2974); a store that
    // fails this time fails the call, since "no key" would not be true.
    return await this.#keychain.get(model, owner);
  }

  async has(model: string, owner: KeyOwner = "model"): Promise<boolean> {
    return await this.get(model, owner) !== null;
  }

  remove(model: string, owner: KeyOwner = "model"): Promise<void> {
    return this.#turn(async () => {
      await this.#keychain.remove(model, owner);
      await this.#file.remove(model);
    });
  }

  /**
   * Moves every key in the file into Credential Manager and removes the file once each reads
   * back. It never rejects: what went wrong is logged, and the file is kept.
   */
  move(): Promise<KeyMove> {
    return this.#turn(() => moveKeys(this.#keychain, this.#file)).catch((error) => {
      logFailure(error);
      return { moved: 0, left: 0, removed: false };
    });
  }

  /**
   * Runs `step` after every step before it has settled; its failure is its caller's.
   */
  #turn<Result>(step: () => Promise<Result>): Promise<Result> {
    const run = this.#turns.then(step);
    this.#turns = Promise.allSettled([run]).then(() => {});
    return run;
  }
}

/**
 * Moves each key of `file` into `keychain`: one already kept there stays as it is, and every other
 * is put and read back. The file is removed only when every key reads back.
 */
export async function moveKeys(keychain: KeyStore, file: FileKeyStore): Promise<KeyMove> {
  const entries = await file.entries();
  if (entries === null) {
    // A file that does not read as keys may still be the person's; it is left for them.
    logError(keysLeft("the interim key file does not read as keys", 1));
    return { moved: 0, left: 1, removed: false };
  }
  let moved = 0;
  for (const [model, key] of entries) {
    if (await movedKey(keychain, model, key)) moved += 1;
  }
  const left = entries.length - moved;
  if (left > 0) {
    logError(keysLeft("some keys stayed in the interim key file", left));
    return { moved, left, removed: false };
  }
  await file.discard();
  return { moved, left: 0, removed: true };
}

/**
 * Whether the key of `model` is in `keychain` once this returns: already there, or put and read
 * back as it was. A failure is logged and answers false, so the file keeps the key.
 */
async function movedKey(keychain: KeyStore, model: string, key: string): Promise<boolean> {
  try {
    if (await keychain.get(model) !== null) return true;
    await keychain.put(model, key);
    return await keychain.get(model) === key;
  } catch (error) {
    logFailure(error);
    return false;
  }
}

/**
 * The log entry of keys the move left in the file: how many, and never which or what.
 */
function keysLeft(message: string, left: number): IOError {
  return new IOError({ message, part: "core", context: { left } });
}

/**
 * The key store of a core whose app data folder holds `file`, on the system `os`: the computer's
 * own credential store through `secrets` where it can be reached (Credential Manager, the Keychain
 * or the Secret Service), with the move out of the file started; on Linux with no keyring running,
 * an encrypted file beside it that the person unlocks with a passphrase, the move waiting for the
 * unlock; and otherwise the interim file itself.
 */
export function keyStoreFor(
  file: string,
  secrets: SecretPort,
  os: string = Deno.build.os,
): KeyStore {
  const interim = new FileKeyStore(file);
  if (!secrets.available) {
    if (os !== "linux") return interim;
    // No keyring on a Linux computer: never plain text, so the keys wait for a passphrase.
    return new MovingKeyStore(
      new EncryptedFileKeyStore(join(dirname(file), ENCRYPTED_KEY_FILE)),
      interim,
    );
  }
  const kind = credentialStoreKindOf(os) ?? "credentialManager";
  const store = new MovingKeyStore(new CredentialKeyStore(secrets, kind), interim);
  // The move runs beside the start, never before it: a key not yet moved is read from the file.
  void store.move();
  return store;
}
