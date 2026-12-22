/**
 * @module
 * What the core needs to keep a secret in the operating system's credential store (#1439,
 * ADR-0207 addendum; #1462, ADR-0352): Windows Credential Manager, the macOS Keychain or the Linux
 * Secret Service, and the port of a core that has none. A secret is any short text the core must
 * keep off the disk in the clear: a model's key now, a storage backend's credentials and a
 * vault's sync key next (#1424). Reaching the store takes a native library or a program, which the
 * core worker may not load or run: the shell host starts a credential worker for each request,
 * fenced to that library and the memory calls beside it, or to the one program
 * (apps/desktop/credentialThread.ts), and the core reaches it through the host (hostSecrets.ts). A
 * core with no host to ask uses NO_SECRETS, which is not available and refuses every request by
 * name.
 *
 * Every name is one `secretTarget` made (`Notorious/<kind>/<id>`), and every failure is one
 * fixed sentence, so neither a name's id nor a secret reaches an error, a log or the page.
 *
 * ```mermaid
 * flowchart LR
 *   STORE["Core: a key store"] -->|"secret.put, secret.get, secret.remove"| HOST["Shell host"]
 *   HOST -->|"start, fenced to the store's libraries or program"| WORKER["Credential worker"]
 *   WORKER --> MANAGER[("Credential Manager, Keychain or Secret Service")]
 *   WORKER -->|"the secret, done, or one fixed sentence"| HOST
 *   HOST --> STORE
 * ```
 */
import { NotSupportedError } from "@notorious/validation/errors";

/**
 * How long the core waits for one request: starting the worker and the store's answer, with room
 * for a slow start on a busy computer and for a person. On Linux the Secret Service asks for a
 * password the first time (it makes the default keyring) and whenever the keyring is locked, and a
 * request ends only when that is answered, so the limit is two minutes, not fifteen seconds.
 * A store that never answers still ends in a fixed sentence, and the callers carry on as they do
 * for any store failure.
 */
export const SECRET_TIMEOUT_MS = 120_000;

/**
 * What every failure of the credential store says, on each side of the host. It names no
 * credential and no secret.
 */
export const SECRETS_FAILED = "Notorious could not reach this computer's credential store.";

/**
 * Where the core keeps its secrets: whether the store can be reached from here, and one request at
 * a time to keep, read or delete the secret under a name.
 */
export interface SecretPort {
  /**
   * Whether the store can be reached: with what the credential worker needs granted and, on
   * Linux, a keyring running.
   */
  readonly available: boolean;
  /**
   * Keeps `secret` under `target`, replacing what was kept there.
   */
  put(target: string, secret: string, timeoutMs?: number): Promise<void>;
  /**
   * The secret kept under `target`, or null when none is.
   */
  get(target: string, timeoutMs?: number): Promise<string | null>;
  /**
   * Deletes what is kept under `target`; a name with nothing kept is not an error.
   */
  remove(target: string, timeoutMs?: number): Promise<void>;
}

/**
 * The refusal of a core with no credential store.
 */
function unavailable(): Promise<never> {
  return Promise.reject(
    new NotSupportedError({ message: "This computer's credential store is not available here." }),
  );
}

/**
 * The port of a core with no host to ask: never available, and every request refused by name.
 */
export const NO_SECRETS: SecretPort = {
  available: false,
  put: unavailable,
  get: unavailable,
  remove: unavailable,
};
