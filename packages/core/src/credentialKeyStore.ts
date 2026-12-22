/**
 * @module
 * The keys of the models in the computer's credential store (#1439, ADR-0207 addendum; #1462,
 * ADR-0352): Windows Credential Manager, the macOS Keychain or the Linux Secret Service, the
 * KeyStore the core uses there, over the secret port (secretPort.ts). Each key is kept under its own
 * name, `Notorious/model/<the model's id>`, which holds nothing else. A model id that is not one
 * (a prototype-shaped word, a look-alike character, a separator) makes no name, and a key that is
 * not one (too long, a space, a character outside printable ASCII) is refused, both before the
 * host is asked anything. Every failure is the key store's one fixed sentence (KEY_STORE_FAILED),
 * told by safe facts alone (keyStoreFailure.ts, #1646): the store's own failure is never kept.
 *
 * ```mermaid
 * flowchart LR
 *   PUT["put (model, key)"] -->|"keepable?"| NAME["secretTarget: Notorious/model/id"]
 *   NAME -->|"secret.put"| PORT{{SecretPort}}
 *   GET["get / has"] -->|"secret.get"| PORT
 *   REMOVE["remove"] -->|"secret.remove"| PORT
 *   PORT --> MANAGER[("Credential Manager, Keychain or Secret Service")]
 * ```
 */
import { type KeyStoreKind, secretTarget } from "@notorious/protocol";
import { ArgumentError, IOError } from "@notorious/validation/errors";
import {
  keepable,
  KEY_PATTERN,
  KEY_STORE_FAILED,
  type KeyOwner,
  type KeyStore,
} from "./keyStore.ts";
import { keyStoreFailure, type KeyStoreRequest } from "./keyStoreFailure.ts";
import type { SecretPort } from "./secretPort.ts";

/**
 * Keys kept in Credential Manager, one credential each.
 */
export class CredentialKeyStore implements KeyStore {
  readonly kind: KeyStoreKind;
  readonly #secrets: SecretPort;

  /**
   * Keys kept through `secrets`, in the store of `kind`: Credential Manager unless the system is
   * macOS (`keychain`) or Linux (`secretService`).
   */
  constructor(secrets: SecretPort, kind: KeyStoreKind = "credentialManager") {
    this.#secrets = secrets;
    this.kind = kind;
  }

  async put(model: string, key: string, owner: KeyOwner = "model"): Promise<void> {
    const target = secretTarget(owner, model);
    if (target === null || !keepable(model, key)) {
      throw new ArgumentError({ message: KEY_STORE_FAILED, context: { argument: "key" } });
    }
    await this.#secrets.put(target, key).catch(failed(this.kind, "put", owner));
  }

  async get(model: string, owner: KeyOwner = "model"): Promise<string | null> {
    const target = secretTarget(owner, model);
    if (target === null) return null;
    const key = await this.#secrets.get(target).catch(failed(this.kind, "get", owner));
    // What is kept under the name and is not a key (another program wrote it) is never handed on.
    if (key !== null && !KEY_PATTERN.test(key)) {
      throw new IOError({
        message: KEY_STORE_FAILED,
        part: "core",
        context: { kept: "not a key" },
      });
    }
    return key;
  }

  async has(model: string, owner: KeyOwner = "model"): Promise<boolean> {
    return await this.get(model, owner) !== null;
  }

  async remove(model: string, owner: KeyOwner = "model"): Promise<void> {
    const target = secretTarget(owner, model);
    if (target === null) return;
    await this.#secrets.remove(target).catch(failed(this.kind, "remove", owner));
  }
}

/**
 * The key store's failure for a failure of the port in `request`: the fixed sentence and safe
 * facts, with nothing of the port's own failure kept.
 */
function failed(
  store: KeyStoreKind,
  request: KeyStoreRequest,
  owner: KeyOwner,
): (error: unknown) => never {
  return (error) => {
    throw keyStoreFailure(error, { message: KEY_STORE_FAILED, store, request, secret: owner });
  };
}
