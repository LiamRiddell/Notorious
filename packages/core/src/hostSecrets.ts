/**
 * @module
 * The credential store as the core worker reaches it (#1439, ADR-0207 addendum): the secret port
 * whose every request goes to the shell host, which starts a credential worker fenced to the
 * system's store for it. A name or a secret that cannot be kept is refused before the host is
 * asked, what the host answers is read like any input, and a failure is the one fixed sentence
 * told by safe facts alone (keyStoreFailure.ts, #1646).
 *
 * ```mermaid
 * flowchart LR
 *   STORE["A key store in the core"] --> PORT["HostSecrets"]
 *   PORT -->|"checked first"| ASK["secret.put, secret.get, secret.remove"]
 *   ASK --> HOST["Shell host: credential worker"]
 *   HOST -->|"refused or silent"| FAILED["key.store-failed, no cause"]
 *   HOST -->|"answer"| READ["read through a schema"]
 * ```
 */
import { SECRET_TARGET, SECRET_TEXT } from "@notorious/protocol";
import { check, nullable } from "@notorious/validation";
import { ArgumentError, IOError } from "@notorious/validation/errors";
import type { WorkerMessage } from "./coreMessages.ts";
import { keyStoreFailure, type KeyStoreRequest } from "./keyStoreFailure.ts";
import { NO_SECRETS, SECRET_TIMEOUT_MS, type SecretPort, SECRETS_FAILED } from "./secretPort.ts";

/**
 * The credential store as the core worker reaches it: each request goes to the host, which starts
 * a worker fenced to Credential Manager's library (#1439, ADR-0207 addendum). A failure is the one
 * fixed sentence told by safe facts alone (keyStoreFailure.ts, #1646): what the host said is never
 * kept.
 */
export class HostSecrets implements SecretPort {
  readonly available: boolean;
  readonly #ask: (message: WorkerMessage, id: number, timeoutMs: number) => Promise<unknown>;
  readonly #nextId: () => number;

  /**
   * A port that asks the host through `ask`, numbering each request with `nextId`; with
   * `available` false (no grant from the host) every request is refused as `NO_SECRETS` refuses.
   */
  constructor(
    available: boolean,
    ask: (message: WorkerMessage, id: number, timeoutMs: number) => Promise<unknown>,
    nextId: () => number,
  ) {
    this.available = available;
    this.#ask = ask;
    this.#nextId = nextId;
  }

  async put(target: string, secret: string, timeoutMs: number = SECRET_TIMEOUT_MS): Promise<void> {
    if (!this.available) return await NO_SECRETS.put(target, secret);
    checkSecretRequest(target, secret);
    const id = this.#nextId();
    await this.#ask({ type: "secret.put", id, target, secret }, id, timeoutMs).catch(
      secretFailed("put"),
    );
  }

  async get(target: string, timeoutMs: number = SECRET_TIMEOUT_MS): Promise<string | null> {
    if (!this.available) return await NO_SECRETS.get(target);
    checkSecretRequest(target);
    const id = this.#nextId();
    const answer = await this.#ask({ type: "secret.get", id, target }, id, timeoutMs)
      .catch(secretFailed("get"));
    // The host is another thread: what it answers is read like any input.
    const read = check(nullable(SECRET_TEXT), answer);
    if (!read.ok) throw new IOError({ message: SECRETS_FAILED, context: { answer: "unreadable" } });
    return read.value;
  }

  async remove(target: string, timeoutMs: number = SECRET_TIMEOUT_MS): Promise<void> {
    if (!this.available) return await NO_SECRETS.remove(target);
    checkSecretRequest(target);
    const id = this.#nextId();
    await this.#ask({ type: "secret.remove", id, target }, id, timeoutMs)
      .catch(secretFailed("remove"));
  }
}

/**
 * Refuses, before the host is asked, a name that is not one of Notorious's or a secret that cannot
 * be kept: the host would drop the message unread, and the request would wait out its time.
 */
function checkSecretRequest(target: string, secret?: string): void {
  const fits = check(SECRET_TARGET, target).ok &&
    (secret === undefined || check(SECRET_TEXT, secret).ok);
  if (!fits) {
    throw new ArgumentError({ message: SECRETS_FAILED, context: { argument: "secret request" } });
  }
}

/**
 * The secret port's failure for a `request` the host refused or never answered: the fixed
 * sentence and safe facts, with nothing of the host's answer kept.
 */
function secretFailed(request: KeyStoreRequest): (error: unknown) => never {
  return (error) => {
    throw keyStoreFailure(error, { message: SECRETS_FAILED, store: "credentialStore", request });
  };
}
