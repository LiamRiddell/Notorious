/**
 * @module
 * Keeping secrets in the computer's credential store for the core (#1439, ADR-0207 addendum;
 * #1462, ADR-0352): Windows Credential Manager, the macOS Keychain or the Linux Secret Service. The
 * core worker loads no native library and may start no program but the app's own, so when it keeps,
 * reads or deletes a secret it asks the shell host, and the host starts a credential worker for that
 * one request, fenced to the store's libraries (Credential Manager's `advapi32.dll` and the memory calls of
 * `kernel32.dll`; the Keychain's three frameworks) or to the one program `secret-tool`, with
 * nothing to read but its own code and nothing to write, and closes it after the answer. Requests
 * take turns, so at most one credential worker runs at a time.
 *
 * On Linux the host asks once at its start whether a keyring answers (`probe`): a computer with no
 * running keyring (a server, a container, a session with no bus) is a store that is not available,
 * and the core keeps the keys in an encrypted file under a passphrase instead.
 *
 * The name and the secret are read through the protocol's schemas before a worker is started, and
 * the worker reads them again before Windows is asked. Whatever goes wrong is answered with one
 * fixed sentence: the worker's failure is kept as the cause, for the host's log, and never sent on.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Core
 *   participant Host as Shell host
 *   participant Worker as Credential worker
 *   Core->>Host: secret.get (the name)
 *   Host->>Worker: start, ffi: advapi32 and kernel32 only
 *   Host->>Worker: credential.read
 *   Worker-->>Host: credential.reply (the secret, or null)
 *   Host->>Worker: close
 *   Host-->>Core: the secret, or null, or one fixed sentence
 * ```
 */
import {
  CREDENTIAL_DONE_ANSWER,
  CREDENTIAL_READ_ANSWER,
  CREDENTIAL_WORKER_URL,
  credentialAccess,
  type CredentialPlatform,
  credentialPlatform,
  NO_KEYRING,
} from "@notorious/shell";
import { SECRET_TARGET, SECRET_TEXT } from "@notorious/protocol";
import { check, type Schema } from "@notorious/validation";
import {
  type RunningThread,
  SECRET_TIMEOUT_MS,
  type SecretPort,
  SECRETS_FAILED,
  startThread,
  type ThreadSpecification,
} from "@notorious/core";
import { ArgumentError, IOError, NotSupportedError } from "@notorious/validation/errors";

/**
 * The credential worker, started for one request and never with the others: it may load the
 * libraries of this system's credential store, or run its one program, and read nothing but its
 * own code. It belongs to the shell host, the one thread that may grant them.
 */
export const CREDENTIAL_THREAD: ThreadSpecification = {
  role: "credential",
  module: CREDENTIAL_WORKER_URL,
  access: () => {
    const access = credentialAccess(credentialPlatform());
    return { read: [], write: [], ffi: access.ffi, run: access.run };
  },
};

/**
 * True when this process can reach this system's credential store: its libraries granted for
 * FFI (Windows, macOS) or its program granted to run (Linux).
 */
export function credentialsAvailable(
  platform: CredentialPlatform | null = credentialPlatform(),
): boolean {
  if (platform === null) return false;
  const access = credentialAccess(platform);
  const libraries = access.ffi.every((path) =>
    Deno.permissions.querySync({ name: "ffi", path }).state === "granted"
  );
  const programs = access.run.every((command) =>
    Deno.permissions.querySync({ name: "run", command }).state === "granted"
  );
  return libraries && programs;
}

/**
 * The name the probe reads, which nothing is ever kept under.
 */
const PROBE_TARGET = "Notorious/probe/none";

/**
 * Whether `error` is the credential worker saying no keyring is running, in its own words or as
 * the cause of the host's.
 */
function isNoKeyring(error: unknown): boolean {
  for (let at: unknown = error, depth = 0; at !== undefined && depth < 8; depth++) {
    if (at instanceof Error && at.message.includes(NO_KEYRING)) return true;
    at = at instanceof Error ? at.cause : undefined;
  }
  return false;
}

/**
 * Starts the credential worker; the tests pass their own.
 */
export type CredentialStarter = () => Promise<RunningThread>;

/**
 * Credential Manager as the host reaches it: each request in its own fenced worker, one at a time.
 */
export class CredentialStore implements SecretPort {
  #available: boolean;
  readonly #platform: CredentialPlatform | null;
  readonly #start: CredentialStarter;
  #turns: Promise<void> = Promise.resolve();

  constructor(
    available: boolean = credentialsAvailable(),
    start?: CredentialStarter,
    platform: CredentialPlatform | null = credentialPlatform(),
  ) {
    this.#available = available;
    this.#platform = platform;
    this.#start = start ?? (() => startThread(CREDENTIAL_THREAD, { vault: "", searchIndex: "" }));
  }

  /**
   * Whether the store can be reached: granted what it takes and, on Linux, answering.
   */
  get available(): boolean {
    return this.#available;
  }

  /**
   * Asks once whether a keyring answers, on Linux, where a computer may have the tool and no
   * session bus or service; the store is then not available. Any other failure of the probe
   * leaves it available, since the keyring may start. Nothing on the other systems.
   */
  async probe(): Promise<void> {
    if (!this.#available || this.#platform !== "linux") return;
    try {
      await this.get(PROBE_TARGET);
    } catch (error) {
      if (isNoKeyring(error)) this.#available = false;
    }
  }

  async put(target: string, secret: string, timeoutMs: number = SECRET_TIMEOUT_MS): Promise<void> {
    checkRequest(target, secret);
    const message = { type: "credential.write", target, secret };
    await this.#asked(message, CREDENTIAL_DONE_ANSWER, timeoutMs);
  }

  async get(target: string, timeoutMs: number = SECRET_TIMEOUT_MS): Promise<string | null> {
    checkRequest(target);
    const message = { type: "credential.read", target };
    return (await this.#asked(message, CREDENTIAL_READ_ANSWER, timeoutMs)).secret;
  }

  async remove(target: string, timeoutMs: number = SECRET_TIMEOUT_MS): Promise<void> {
    checkRequest(target);
    const message = { type: "credential.remove", target };
    await this.#asked(message, CREDENTIAL_DONE_ANSWER, timeoutMs);
  }

  /**
   * Asks one worker, after every request before it has settled, and reads its answer through
   * `answer`; any failure is the fixed sentence.
   */
  #asked<Answer>(
    message: Readonly<Record<string, unknown>> & { readonly type: string },
    answer: Schema<Answer>,
    timeoutMs: number,
  ): Promise<Answer> {
    if (!this.#available) {
      return Promise.reject(new NotSupportedError({ message: SECRETS_FAILED, part: "shell" }));
    }
    const run = this.#turns.then(() => this.#ask(message, answer, timeoutMs));
    this.#turns = Promise.allSettled([run]).then(() => {});
    return run;
  }

  async #ask<Answer>(
    message: Readonly<Record<string, unknown>> & { readonly type: string },
    answer: Schema<Answer>,
    timeoutMs: number,
  ): Promise<Answer> {
    let thread: RunningThread | undefined;
    let reply: Readonly<Record<string, unknown>>;
    try {
      thread = await this.#start();
      reply = await thread.channel.call(message, [], timeoutMs);
    } catch (error) {
      // The worker's words, and anything it was handed, stay in the cause, for the host's log.
      throw new IOError({ message: SECRETS_FAILED, part: "shell", cause: error });
    } finally {
      thread?.channel.close();
    }
    // The worker is another thread: what it answers is read like any input.
    const read = check(answer, reply["value"]);
    if (!read.ok) throw new IOError({ message: SECRETS_FAILED, part: "shell" });
    return read.value;
  }
}

/**
 * Refuses a name that is not one of Notorious's, or a secret that cannot be kept, before any
 * worker starts. The refusal never repeats the secret.
 */
function checkRequest(target: string, secret?: string): void {
  if (!check(SECRET_TARGET, target).ok) {
    throw new ArgumentError({
      message: "that is not a name Notorious keeps a secret under",
      part: "shell",
      context: { argument: "target" },
    });
  }
  if (secret !== undefined && !check(SECRET_TEXT, secret).ok) {
    throw new ArgumentError({
      message: "that secret cannot be kept",
      part: "shell",
      context: { argument: "secret" },
    });
  }
}
