/**
 * @module
 * The credential store as the core worker reaches it (#1439, ADR-0207 addendum): the secret port
 * whose every request goes to the shell host, which starts a credential worker fenced to the
 * system's store for it. A name or a secret that cannot be kept is refused before the host is
 * asked, what the host answers is read like any input, and a failure is the one fixed sentence
 * told by safe facts alone (keyStoreFailure.ts, #1646). A store that did not answer in time is
 * not asked again for `SECRET_SILENT_HOLD_MS` (#3977): the requests that follow are refused at
 * once with the same failure, so a store that never answers (no Secret Service on a Linux
 * desktop) costs one timeout when a vault opens and not one for every read. A put is never held
 * back: a person is saving a key then, and a locked keyring may be asking for its password.
 *
 * ```mermaid
 * flowchart LR
 *   STORE["A key store in the core"] --> PORT["HostSecrets"]
 *   PORT -->|"checked first"| SILENT{"Silent lately?"}
 *   SILENT -->|"yes: at once"| FAILED
 *   SILENT -->|"no"| ASK["secret.put, secret.get, secret.remove"]
 *   ASK --> HOST["Shell host: credential worker"]
 *   HOST -->|"refused or silent"| FAILED["key.store-failed, no cause"]
 *   HOST -->|"silent: remembered"| SILENT
 *   PORT -.->|"a put is never held back"| ASK
 *   HOST -->|"answer"| READ["read through a schema"]
 * ```
 */
import { SECRET_TARGET, SECRET_TEXT } from "@notorious/protocol";
import { check, nullable } from "@notorious/validation";
import {
  ArgumentError,
  IOError,
  isNotoriousError,
  TimeoutError,
} from "@notorious/validation/errors";
import type { WorkerMessage } from "./coreMessages.ts";
import { keyStoreFailure, type KeyStoreRequest } from "./keyStoreFailure.ts";
import {
  NO_SECRETS,
  SECRET_SILENT_HOLD_MS,
  SECRET_TIMEOUT_MS,
  type SecretPort,
  SECRETS_FAILED,
} from "./secretPort.ts";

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
  readonly #now: () => number;
  /**
   * When the store last failed to answer in time, in the clock's milliseconds, or null while it
   * has not: until `SECRET_SILENT_HOLD_MS` later no request is sent to it.
   */
  #silentAt: number | null = null;

  /**
   * A port that asks the host through `ask`, numbering each request with `nextId`; with
   * `available` false (no grant from the host) every request is refused as `NO_SECRETS` refuses.
   * `now` is the clock the silence is measured on, the page's by default.
   */
  constructor(
    available: boolean,
    ask: (message: WorkerMessage, id: number, timeoutMs: number) => Promise<unknown>,
    nextId: () => number,
    now: () => number = () => performance.now(),
  ) {
    this.available = available;
    this.#ask = ask;
    this.#nextId = nextId;
    this.#now = now;
  }

  async put(target: string, secret: string, timeoutMs: number = SECRET_TIMEOUT_MS): Promise<void> {
    if (!this.available) return await NO_SECRETS.put(target, secret);
    checkSecretRequest(target, secret);
    const id = this.#nextId();
    // A person is saving a key at this moment: a locked keyring may be showing its password box,
    // and typing the password can take longer than the timeout, so a put always asks the store.
    await this.#send(id, { type: "secret.put", id, target, secret }, timeoutMs, "put", false);
  }

  async get(target: string, timeoutMs: number = SECRET_TIMEOUT_MS): Promise<string | null> {
    if (!this.available) return await NO_SECRETS.get(target);
    checkSecretRequest(target);
    const id = this.#nextId();
    const answer = await this.#send(id, { type: "secret.get", id, target }, timeoutMs, "get");
    // The host is another thread: what it answers is read like any input.
    const read = check(nullable(SECRET_TEXT), answer);
    if (!read.ok) throw new IOError({ message: SECRETS_FAILED, context: { answer: "unreadable" } });
    return read.value;
  }

  async remove(target: string, timeoutMs: number = SECRET_TIMEOUT_MS): Promise<void> {
    if (!this.available) return await NO_SECRETS.remove(target);
    checkSecretRequest(target);
    const id = this.#nextId();
    await this.#send(id, { type: "secret.remove", id, target }, timeoutMs, "remove");
  }

  /**
   * Sends one request to the host and answers what it said. A store that went silent lately is not
   * asked: the request is refused at once as the silence was, unless `held` is false (a put, which a
   * person makes and may be answering a password box for). A request that gets no answer in time
   * starts that silence; one the host answered or refused ends it.
   */
  async #send(
    id: number,
    message: WorkerMessage,
    timeoutMs: number,
    request: KeyStoreRequest,
    held: boolean = true,
  ): Promise<unknown> {
    const silentAt = this.#silentAt;
    if (held && silentAt !== null) {
      const waited = this.#now() - silentAt;
      // A clock that went back before the silence began is no hold: the store is asked again.
      if (waited >= 0 && waited < SECRET_SILENT_HOLD_MS) {
        throw secretFailed(request)(
          new TimeoutError({
            code: "window.silent",
            message: "the credential store did not answer lately",
          }),
        );
      }
    }
    try {
      const answer = await this.#ask(message, id, timeoutMs);
      this.#silentAt = null;
      return answer;
    } catch (error) {
      // Only a request that got no answer in time starts the silence; a refusal is an answer.
      const silent = isNotoriousError(error) && error.code === "window.silent";
      this.#silentAt = silent ? this.#now() : null;
      throw secretFailed(request)(error);
    }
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
function secretFailed(request: KeyStoreRequest): (error: unknown) => IOError {
  return (error) =>
    keyStoreFailure(error, { message: SECRETS_FAILED, store: "credentialStore", request });
}
