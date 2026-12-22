/**
 * @module
 * The encrypted key file (#1462, ADR-0352): where the keys of the models are kept on a Linux
 * computer with no running keyring (a server, a container, a session with no bus), never as plain
 * text. The keys are in one file in the app data folder, `modelKeys.enc`, each sealed with
 * AES-256-GCM under a key derived from a passphrase the person unlocks the file with (PBKDF2 with
 * SHA-256 and 600,000 rounds, as OWASP asks, over a salt of the file's own). The passphrase is
 * never kept: the core holds the derived key in memory while the file is unlocked, and forgets it
 * when the app stops.
 *
 * A model's id is the sealed text's additional data, so an entry cannot be moved to another model
 * by someone who can write the file. A check entry, sealed under the same key, tells a wrong
 * passphrase from a damaged file before any key is read. A file that does not read as this shape
 * (too large, damaged, another version) is left where it is and refused by name, never replaced.
 *
 * While the file is locked every request is refused with one sentence (`KEY_STORE_LOCKED`),
 * and a model added in that time is not kept. The first unlock, with no file yet, makes the file
 * under the passphrase given; the keys the interim file kept move in once it is unlocked
 * (keyMove.ts).
 *
 * ```mermaid
 * flowchart LR
 *   PASS["Passphrase"] -->|"PBKDF2, salt of the file"| KEY["AES-256-GCM key, in memory"]
 *   KEY -->|"opens the check entry"| UNLOCKED{"Unlocked?"}
 *   UNLOCKED -->|"yes"| ENTRIES["put / get / remove: one sealed entry per model"]
 *   UNLOCKED -->|"no"| LOCKED["KEY_STORE_LOCKED"]
 *   ENTRIES --> FILE[("modelKeys.enc, 0600")]
 * ```
 */
import { decodeBase64Url, encodeBase64Url } from "@std/encoding";
import { checkJson, dictionary, fieldsOf, literal, number, text } from "@notorious/validation";
import {
  ArgumentError,
  InvalidOperationError,
  IOError,
  UnauthorizedError,
} from "@notorious/validation/errors";
import { logFailure } from "./failureLog.ts";
import { loggedFallback } from "@notorious/validation/errorReports";
import { type KeyStoreKind, MAX_AGENT_MODELS, MAX_MODEL_KEY } from "@notorious/protocol";
import { MAX_PROVIDERS } from "@notorious/protocol/providers";
import { KEY_PASSPHRASE_LENGTH } from "@notorious/protocol/keyPassphrase";
import {
  keepable,
  KEY_STORE_FAILED,
  type KeyStore,
  MODEL_ID_PATTERN,
  type Unlocking,
} from "./keyStore.ts";
import { keyStoreFailure } from "./keyStoreFailure.ts";

/**
 * The encrypted key file's name in the app data folder.
 */
export const ENCRYPTED_KEY_FILE = "modelKeys.enc";

/**
 * What every request of a locked file is refused with.
 */
export const KEY_STORE_LOCKED = "Unlock the key file with your passphrase to use your model keys.";

/**
 * What a passphrase that does not open the file is refused with. It says nothing of the file.
 */
export const PASSPHRASE_REFUSED = "That passphrase does not unlock the key file.";

/**
 * The shortest passphrase: long enough that the rounds below are worth something.
 */
export const MIN_PASSPHRASE = KEY_PASSPHRASE_LENGTH.min;

/**
 * The longest passphrase: short enough to remember and to derive a key from in a moment.
 */
export const MAX_PASSPHRASE = KEY_PASSPHRASE_LENGTH.max;

/**
 * What a passphrase that cannot be used to make a file is refused with.
 */
export const PASSPHRASE_UNUSABLE =
  `A passphrase is ${MIN_PASSPHRASE} to ${MAX_PASSPHRASE} characters.`;

/**
 * PBKDF2 rounds of SHA-256 (OWASP's figure for 2023), and the salt's size in bytes.
 */
export const KEY_ROUNDS = 600_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;

/**
 * What the check entry seals, which a passphrase that opens it has the right to.
 */
const CHECK_TEXT = "Notorious keys";

/**
 * The most the file may weigh: the most models at their longest key, sealed and encoded, with
 * room for the JSON around them.
 */
export const MAX_ENCRYPTED_FILE_BYTES =
  (MAX_AGENT_MODELS + MAX_PROVIDERS + 4) * (MAX_MODEL_KEY * 2 + 160) + 1_024;

const BASE64_URL = /^[A-Za-z0-9_-]+$/;

/**
 * One sealed text: its nonce and the sealed bytes, both base64url.
 */
const SEALED = fieldsOf({
  iv: text({ min: 16, max: 16, pattern: BASE64_URL }),
  data: text({ min: 1, max: MAX_MODEL_KEY * 2 + 64, pattern: BASE64_URL }),
});

/**
 * The file's content.
 */
const FILE = fieldsOf({
  format: literal(1),
  rounds: number({ min: 1_000, max: 10_000_000, whole: true }),
  salt: text({ min: 22, max: 22, pattern: BASE64_URL }),
  check: SEALED,
  keys: dictionary(SEALED, { max: MAX_AGENT_MODELS + MAX_PROVIDERS + 4, names: MODEL_ID_PATTERN }),
});

type Sealed = { readonly iv: string; readonly data: string };
type Content = {
  readonly format: 1;
  readonly rounds: number;
  readonly salt: string;
  readonly check: Sealed;
  readonly keys: Readonly<Record<string, Sealed>>;
};

/**
 * The refusal of a request while the file is locked.
 */
export class KeyStoreLocked extends InvalidOperationError {
  constructor() {
    super({ code: "key.locked", message: KEY_STORE_LOCKED, part: "core" });
  }
}

/**
 * The refusal of a passphrase that does not open the file.
 */
function passphraseRefused(): UnauthorizedError {
  return new UnauthorizedError({
    code: "key.passphrase-refused",
    message: PASSPHRASE_REFUSED,
    part: "core",
  });
}

/**
 * Seals `plain` under `key`, bound to `context`.
 */
async function seal(key: CryptoKey, context: string, plain: string): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(context) },
    key,
    new TextEncoder().encode(plain),
  );
  return { iv: encodeBase64Url(iv), data: encodeBase64Url(new Uint8Array(data)) };
}

/**
 * The text `sealed` holds under `key` for `context`, or null when it does not open: another key,
 * another context, or bytes changed.
 */
async function open(key: CryptoKey, context: string, sealed: Sealed): Promise<string | null> {
  try {
    const plain = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: decodeBase64Url(sealed.iv),
        additionalData: new TextEncoder().encode(context),
      },
      key,
      decodeBase64Url(sealed.data),
    );
    return new TextDecoder("utf-8", { fatal: true }).decode(plain);
  } catch (error) {
    // Sealed text that does not open is the answer, as is bytes that are no text; a fault in the
    // platform's own crypto is not, and goes on.
    if (error instanceof DOMException || error instanceof TypeError) return null;
    throw error;
  }
}

/**
 * The AES key a passphrase and salt derive, which cannot be exported.
 */
async function derive(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
  rounds: number,
): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return await crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: rounds },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/**
 * Whether `passphrase` can make a file: text of MIN_PASSPHRASE to MAX_PASSPHRASE characters that
 * is well formed.
 */
export function usablePassphrase(passphrase: unknown): passphrase is string {
  return typeof passphrase === "string" && passphrase.length >= MIN_PASSPHRASE &&
    passphrase.length <= MAX_PASSPHRASE && passphrase.isWellFormed();
}

/**
 * Keys kept sealed in one file, open while the person has unlocked it.
 */
export class EncryptedFileKeyStore implements KeyStore, Unlocking {
  readonly kind: KeyStoreKind = "encryptedFile";
  readonly #path: string;
  readonly #rounds: number;
  #key: CryptoKey | null = null;
  /**
   * The salt and rounds the open key was derived with, which a file removed meanwhile is made
   * again with.
   */
  #header: { readonly rounds: number; readonly salt: string } | null = null;
  #writes: Promise<void> = Promise.resolve();

  /**
   * A store over the file at `path`; a new file is made with `rounds` of PBKDF2 (the tests use
   * fewer, an existing file keeps its own).
   */
  constructor(path: string, rounds: number = KEY_ROUNDS) {
    this.#path = path;
    this.#rounds = rounds;
  }

  /**
   * This store is its own way to open it.
   */
  get unlocking(): Unlocking {
    return this;
  }

  /**
   * Whether the file is locked: no passphrase has opened it since the app started.
   */
  get locked(): boolean {
    return this.#key === null;
  }

  /**
   * Whether the file exists, so unlocking asks for the passphrase it was made with rather than
   * making a new one.
   */
  async exists(): Promise<boolean> {
    try {
      await Deno.stat(this.#path);
      return true;
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return false;
      throw keyStoreFailure(error, {
        message: KEY_STORE_FAILED,
        store: this.kind,
        request: "check",
      });
    }
  }

  /**
   * Opens the file with `passphrase`, or makes it with that passphrase when there is none. A
   * passphrase that does not open it is refused by name and the file stays locked; one that
   * cannot make a file is refused before anything is written.
   */
  async unlock(passphrase: string): Promise<void> {
    if (!usablePassphrase(passphrase)) {
      throw new ArgumentError({
        message: PASSPHRASE_UNUSABLE,
        context: { argument: "passphrase" },
      });
    }
    const content = await this.#load();
    if (content === undefined) {
      await this.#create(passphrase);
      return;
    }
    const key = await derive(passphrase, decodeBase64Url(content.salt), content.rounds);
    if (await open(key, "check", content.check) !== CHECK_TEXT) throw passphraseRefused();
    this.#key = key;
    this.#header = { rounds: content.rounds, salt: content.salt };
  }

  /**
   * Forgets the derived key; every request is refused until the file is unlocked again.
   */
  lock(): void {
    this.#key = null;
    this.#header = null;
  }

  async put(model: string, key: string): Promise<void> {
    const sealing = this.#unlocked();
    if (!keepable(model, key)) {
      throw new ArgumentError({ message: KEY_STORE_FAILED, context: { argument: "key" } });
    }
    const entry = await seal(sealing, model, key);
    await this.#change((content) => ({ ...content, keys: { ...content.keys, [model]: entry } }));
  }

  async get(model: string): Promise<string | null> {
    const opening = this.#unlocked();
    const keys = await this.#keysNow();
    if (!Object.hasOwn(keys, model)) return null;
    const entry = keys[model];
    if (entry === undefined) return null;
    // An entry that does not open (changed, or moved from another model) is never handed on.
    const key = await open(opening, model, entry);
    if (key === null || !keepable(model, key)) {
      throw new IOError({
        message: KEY_STORE_FAILED,
        part: "core",
        context: { kept: "not a key" },
      });
    }
    return key;
  }

  async has(model: string): Promise<boolean> {
    this.#unlocked();
    return Object.hasOwn(await this.#keysNow(), model);
  }

  async remove(model: string): Promise<void> {
    this.#unlocked();
    await this.#change((content) =>
      Object.hasOwn(content.keys, model)
        ? {
          ...content,
          keys: Object.fromEntries(Object.entries(content.keys).filter(([name]) => name !== model)),
        }
        : null
    );
  }

  /**
   * The derived key, or the refusal of a locked file.
   */
  #unlocked(): CryptoKey {
    if (this.#key === null) throw new KeyStoreLocked();
    return this.#key;
  }

  /**
   * Makes the file with `passphrase` and opens it.
   */
  async #create(passphrase: string): Promise<void> {
    const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
    const key = await derive(passphrase, salt, this.#rounds);
    const header = { rounds: this.#rounds, salt: encodeBase64Url(salt) };
    await this.#write(await this.#whole(key, header, {}));
    this.#key = key;
    this.#header = header;
  }

  /**
   * A file's content under `key`, with a check entry and the entries `keys`.
   */
  async #whole(
    key: CryptoKey,
    header: { readonly rounds: number; readonly salt: string },
    keys: Readonly<Record<string, Sealed>>,
  ): Promise<Content> {
    return { format: 1, ...header, check: await seal(key, "check", CHECK_TEXT), keys };
  }

  /**
   * The file's content: undefined when there is no file; a file that cannot be read, is too
   * large or is not this shape is refused by name and left where it is.
   */
  async #load(): Promise<Content | undefined> {
    let content: string;
    try {
      const details = await Deno.stat(this.#path);
      if (details.size > MAX_ENCRYPTED_FILE_BYTES) throw unreadable("too large");
      content = await Deno.readTextFile(this.#path);
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return undefined;
      if (error instanceof IOError) throw error;
      logFailure(error);
      throw unreadable("unreadable");
    }
    const read = checkJson(FILE, content);
    if (!read.ok) throw unreadable("not a key file");
    return read.value;
  }

  /**
   * The sealed entries now in the file: none when unlocking made it and it is gone since.
   */
  async #keysNow(): Promise<Readonly<Record<string, Sealed>>> {
    return (await this.#load())?.keys ?? {};
  }

  /**
   * Replaces the content with `change` of it, one write at a time; a change that answers null
   * writes nothing. The file is written to a part file and moved into place.
   */
  #change(change: (content: Content) => Content | null): Promise<void> {
    const run = this.#writes.then(async () => {
      const key = this.#unlocked();
      const header = this.#header;
      if (header === null) throw new KeyStoreLocked();
      // A file removed since it was unlocked is made again under the same key and salt.
      const content = await this.#load() ?? await this.#whole(key, header, {});
      const next = change(content);
      if (next !== null) await this.#write(next);
    });
    // The next write waits for this one to settle; its failure is this caller's, in `run`.
    this.#writes = Promise.allSettled([run]).then(() => {});
    return run;
  }

  /**
   * Writes `content` whole to a part file and moves it into place, owner only where the system
   * has modes.
   */
  async #write(content: Content): Promise<void> {
    const part = `${this.#path}.part`;
    try {
      await Deno.writeTextFile(part, JSON.stringify(content), { mode: 0o600 });
      await Deno.rename(part, this.#path);
    } catch (error) {
      // The system's message can name a path; the person is told nothing of it, and only the
      // class of its error is kept, for the log (#1646).
      await Deno.remove(part)
        .catch((removing) => loggedFallback(removing, undefined, "core", Deno.errors.NotFound));
      throw keyStoreFailure(error, {
        message: KEY_STORE_FAILED,
        store: this.kind,
        request: "write",
      });
    }
  }
}

/**
 * The refusal of a key file that cannot be read as one, which says nothing of what is in it.
 */
function unreadable(why: string): IOError {
  return new IOError({ message: KEY_STORE_FAILED, part: "core", context: { file: why } });
}
