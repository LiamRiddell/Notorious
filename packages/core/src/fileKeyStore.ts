/**
 * @module
 * The interim key store (#926, ADR-0207). INTERIM: this is not an operating system keychain. On
 * Windows the keys are kept in Credential Manager (credentialKeyStore.ts, #1439), and a key an
 * earlier version left here is moved there on the next start and this file removed once every key
 * reads back (keyMove.ts). A system without Credential Manager (another platform, a test) keeps
 * the keys in this one file in the app data folder, `modelKeys.json`, and Settings says the store
 * is interim.
 *
 * What the file does and does not give:
 *
 * - It is outside every vault, so a key is never synced, never exported and never in a vault
 *   folder someone shares.
 * - It is written whole to a part file and moved into place, with owner-only permissions where
 *   the system has them (`0600`), so a crash never leaves half a key and other accounts on the
 *   machine do not read it on a system that honors the mode.
 * - It is not encrypted. Anyone who can read the person's app data folder as the person can
 *   read the keys. That is the gap the keychain closes, and the reason this store is marked
 *   interim wherever it is described.
 *
 * ```mermaid
 * flowchart LR
 *   PUT["put / remove"] --> QUEUE["one write at a time"]
 *   QUEUE --> PART["modelKeys.json.part (0600)"]
 *   PART -->|rename| FILE[("modelKeys.json")]
 *   FILE -->|read, checked| GET["get / has / entries"]
 *   QUEUE -->|"discard, once every key moved"| GONE["file removed"]
 * ```
 */
import { logFailure } from "./failureLog.ts";
import { loggedFallback } from "@notorious/validation/errorReports";
import { ArgumentError, IOError } from "@notorious/validation/errors";
import { checkJson, dictionary, text } from "@notorious/validation";
import { type KeyStoreKind, MAX_AGENT_MODELS, MAX_MODEL_KEY } from "@notorious/protocol";
import { MAX_PROVIDERS } from "@notorious/protocol/providers";
import {
  keepable,
  KEY_PATTERN,
  KEY_STORE_FAILED,
  type KeyStore,
  MODEL_ID_PATTERN,
} from "./keyStore.ts";
import { keyStoreFailure } from "./keyStoreFailure.ts";

export { KEY_STORE_FAILED };

/**
 * The key file's name in the app data folder.
 */
export const KEY_FILE = "modelKeys.json";

/**
 * The largest key file read: the most keys at their longest, with room for the JSON around them.
 */
export const MAX_KEY_FILE_BYTES = (MAX_AGENT_MODELS + MAX_PROVIDERS + 4) * (MAX_MODEL_KEY + 64);

/**
 * The file's content: a key per model id, nothing else.
 */
const KEYS = dictionary(
  text({ min: 1, max: MAX_MODEL_KEY, pattern: KEY_PATTERN }),
  { max: MAX_AGENT_MODELS + MAX_PROVIDERS + 4, names: MODEL_ID_PATTERN },
);

/**
 * Keys kept in one file. The file is read for each call, so another window's change is seen.
 */
export class FileKeyStore implements KeyStore {
  readonly kind: KeyStoreKind = "interimFile";
  readonly #path: string;
  #writes: Promise<void> = Promise.resolve();

  constructor(path: string) {
    this.#path = path;
  }

  async put(model: string, key: string): Promise<void> {
    // A value the file could not read back would lose every key with it, so none is written.
    if (!keepable(model, key)) {
      throw new ArgumentError({ message: KEY_STORE_FAILED, context: { argument: "key" } });
    }
    await this.#change((keys) => ({ ...keys, [model]: key }));
  }

  async get(model: string): Promise<string | null> {
    const keys = await this.#read();
    return Object.hasOwn(keys, model) ? keys[model] ?? null : null;
  }

  async has(model: string): Promise<boolean> {
    return Object.hasOwn(await this.#read(), model);
  }

  async remove(model: string): Promise<void> {
    // A model with no key here writes nothing, so a removed file is not made again empty.
    await this.#change((keys) =>
      Object.hasOwn(keys, model)
        ? Object.fromEntries(Object.entries(keys).filter(([name]) => name !== model))
        : null
    );
  }

  /**
   * Every key in the file, by model id: none when there is no file, and null when there is one
   * that does not read as keys (too large, damaged or of another shape), which must then be left
   * where it is rather than removed.
   */
  async entries(): Promise<ReadonlyArray<readonly [string, string]> | null> {
    const keys = await this.#load();
    return keys === null ? null : Object.entries(keys);
  }

  /**
   * Removes the file, after any write still running; a file already gone is not an error. Only
   * the move to Credential Manager calls it, once every key in the file reads back from there.
   */
  discard(): Promise<void> {
    const run = this.#writes.then(async () => {
      try {
        await Deno.remove(this.#path);
      } catch (error) {
        if (error instanceof Deno.errors.NotFound) return;
        throw keyStoreFailure(error, {
          message: KEY_STORE_FAILED,
          store: this.kind,
          request: "discard",
        });
      }
    });
    this.#writes = Promise.allSettled([run]).then(() => {});
    return run;
  }

  /**
   * The keys in the file, or none when it is missing or does not read as keys.
   */
  async #read(): Promise<Readonly<Record<string, string>>> {
    return await this.#load() ?? {};
  }

  /**
   * The keys in the file: none when it is missing, and null when it is too large, cannot be read
   * or is not the shape it is written in.
   */
  async #load(): Promise<Readonly<Record<string, string>> | null> {
    let content: string;
    try {
      const details = await Deno.stat(this.#path);
      if (details.size > MAX_KEY_FILE_BYTES) return null;
      content = await Deno.readTextFile(this.#path);
    } catch (error) {
      // No file holds no keys; a file that cannot be read is logged too, and holds none.
      if (error instanceof Deno.errors.NotFound) return {};
      logFailure(error);
      return null;
    }
    const read = checkJson(KEYS, content);
    return read.ok ? read.value : null;
  }

  /**
   * Replaces the keys with `change` of them, one write at a time, so two changes at once both
   * land; a change that answers null writes nothing. The file is written to a part file and moved
   * into place.
   */
  #change(
    change: (keys: Readonly<Record<string, string>>) => Record<string, string> | null,
  ): Promise<void> {
    const run = this.#writes.then(async () => {
      // A file that is there and does not read as keys is never written over: a put or a remove
      // would drop every key in it (a file an older build with a smaller limit, or a damaged disk,
      // made unreadable), so it is refused and the file is left where it is.
      const kept = await this.#load();
      if (kept === null) {
        throw keyStoreFailure(
          new IOError({ message: KEY_STORE_FAILED, part: "core", context: { kept: "unreadable" } }),
          { message: KEY_STORE_FAILED, store: this.kind, request: "write" },
        );
      }
      const next = change(kept);
      if (next === null) return;
      const part = `${this.#path}.part`;
      try {
        await Deno.writeTextFile(part, JSON.stringify(next), { mode: 0o600 });
        await Deno.rename(part, this.#path);
      } catch (error) {
        // The operating system's message can name a path; the person is told nothing of it, and
        // only the class of its error is kept, for the log (#1646).
        // A write that failed before it made the file leaves nothing to remove.
        await Deno.remove(part)
          .catch((removing) => loggedFallback(removing, undefined, "core", Deno.errors.NotFound));
        throw keyStoreFailure(error, {
          message: KEY_STORE_FAILED,
          store: this.kind,
          request: "write",
        });
      }
    });
    // The next write waits for this one to settle; its failure is this caller's, in `run`.
    this.#writes = Promise.allSettled([run]).then(() => {});
    return run;
  }
}
