/**
 * @module
 * The S3-compatible storage adapter (#1447, ADR-0333): a vault kept in a bucket on AWS S3,
 * Cloudflare R2, Backblaze B2 or MinIO, reached with signed `fetch` requests and no SDK. It keeps
 * the storage interface's promises the way a bucket can:
 *
 * - **Create once.** A file is put with `If-None-Match: *`, so the bucket refuses a key already
 *   taken (`412`) and of two racing puts exactly one wins; a put that collides with another in
 *   flight (`409 ConditionalRequestConflict`) is sent again until one of those answers comes. A
 *   put is whole or nothing on every S3-compatible server.
 * - **Checked first.** Opening puts a probe twice and refuses a bucket that lets the second put
 *   through (`StorageOverwritesError`), before any vault file is sent.
 * - **Folders implied.** A bucket has keys, not folders, so a folder is a prefix with keys under
 *   it. A create looks once at each folder above its file (a key standing where a folder is
 *   needed is refused) and remembers the folders it has seen, and a key with others under it is
 *   refused as a folder.
 * - **Listed whole.** A listing follows every continuation token, and refuses one cut short, one
 *   that repeats a token or one past `maxListedEntries`.
 * - **Clock checked.** A refusal that the request's time was too far off sets this machine's
 *   offset from the server's clock and the request is signed and sent once more.
 * - **Removes one key.** A removal looks the key up and deletes that key alone, never a prefix.
 *
 * ```mermaid
 * flowchart TB
 *   Open["openS3Storage"] --> Check["settings and endpoint checked"]
 *   Check --> Probe["probe put twice:<br/>the second must be refused"]
 *   Probe --> Ready["S3Storage<br/>list, read, create, remove"]
 *   Ready --> Sign["SigV4 sign"] --> Send["sendRemote:<br/>no redirect, deadline, size"]
 *   Send --> Bucket[("Bucket")]
 *   Bucket -->|"RequestTimeTooSkewed"| Skew["set clock offset,<br/>sign and send again"] --> Send
 * ```
 */
import { delay } from "@notorious/common";
import {
  MAX_FILE_BYTES,
  type OpenStorage,
  parseFolderPath,
  parseVaultPath,
  type StorageEntry,
  StorageExistsError,
  StorageFailedError,
  StorageMissingError,
  type StorageReach,
  StorageTooLargeError,
  VaultFenceError,
} from "@notorious/storage";
import {
  checkRefusesOverwrite,
  type Fetcher,
  MAX_LISTED_ENTRIES,
  MAX_LISTING_BYTES,
  probeName,
  type ProbeOutcome,
  REMOTE_TIMEOUT_MS,
  type RemoteAnswer,
  type RemoteHooks,
  sendRemote,
  StorageOverwritesError,
} from "@notorious/storage/remote";
import { ArgumentError, FormatError, ignoreExpected } from "@notorious/validation/errors";
import { clockOffset, failureOf, isBucketGone, readRefusal } from "./s3Errors.ts";
import { namesOnPage, readListingPage, type S3ListingPage } from "./s3Listing.ts";
import { readS3Settings, type S3Settings } from "./s3Options.ts";
import { EMPTY_PAYLOAD_HASH, encodeStrictly, sha256Hex, SignatureV4 } from "./signatureV4.ts";

/**
 * How many times a put that collided with another in flight is sent again.
 */
const CONFLICT_RETRIES = 5;

/**
 * One request the adapter sends: the bytes it uploads and how much of the answer it reads.
 */
interface S3Call {
  readonly method: "GET" | "PUT" | "HEAD" | "DELETE";
  readonly url: URL;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: Uint8Array<ArrayBuffer>;
  readonly maxBodyBytes: number;
  readonly path?: string;
}

/**
 * Sorts entries by name, by code unit, as every adapter lists them.
 */
function byName(left: StorageEntry, right: StorageEntry): number {
  return left.name < right.name ? -1 : left.name > right.name ? 1 : 0;
}

/**
 * A vault kept in an S3-compatible bucket. Made by `openS3Storage`, which checks the bucket first.
 */
class S3Storage implements OpenStorage {
  readonly #settings: S3Settings;
  readonly #signer: SignatureV4;
  readonly #fetcher: Fetcher;
  readonly #now: () => number;
  readonly #maxFileBytes: number;
  readonly #timeoutMs: number;
  readonly #maxListedEntries: number;
  readonly #maxListingBytes: number;
  // Keys this adapter has seen as folders (prefixes with keys under them), so a create looks at
  // each folder above its file once rather than every time.
  readonly #knownFolders = new Set<string>();
  #clockOffsetMs = 0;

  constructor(settings: S3Settings, hooks: RemoteHooks) {
    const { options } = settings;
    this.#settings = settings;
    this.#signer = new SignatureV4(options, options.region);
    this.#fetcher = hooks.fetcher ?? ((url, options) => fetch(url, options));
    this.#now = hooks.now ?? Date.now;
    this.#maxFileBytes = options.maxFileBytes ?? MAX_FILE_BYTES;
    this.#timeoutMs = options.timeoutMs ?? REMOTE_TIMEOUT_MS;
    this.#maxListedEntries = hooks.maxListedEntries ?? MAX_LISTED_ENTRIES;
    this.#maxListingBytes = hooks.maxListingBytes ?? MAX_LISTING_BYTES;
  }

  /**
   * Throws `vault_moved` when the bucket can no longer be reached as it was opened.
   */
  async assertInPlace(): Promise<void> {
    const reach = await this.reach();
    if (reach !== "ok") {
      throw new VaultFenceError("vault_moved", `the bucket can no longer be reached (${reach})`);
    }
  }

  /**
   * Whether the bucket is there and lets this key in: `ok`, `moved` for a bucket gone or a server
   * that cannot be reached, `denied` for a key refused.
   */
  async reach(): Promise<StorageReach> {
    try {
      const answer = await this.#send({
        method: "HEAD",
        url: this.#bucketUrl([]),
        maxBodyBytes: 0,
      });
      if (answer.status === 200) return "ok";
      return answer.status === 401 || answer.status === 403 ? "denied" : "moved";
    } catch (error) {
      // A server that cannot be reached is a bucket gone from here.
      ignoreExpected(error, StorageFailedError);
      return "moved";
    }
  }

  /**
   * Lists the files and folders directly inside `folder`, following every page.
   */
  async list(folder: string): Promise<readonly StorageEntry[]> {
    const segments = parseFolderPath(folder);
    const prefix = this.#prefixOf(segments);
    const found = new Map<string, boolean>();
    const tokens = new Set<string>();
    let token: string | undefined;
    for (;;) {
      const page = await this.#listPage(prefix, token, 1000);
      for (const entry of namesOnPage(page, prefix)) {
        // A key and a prefix of one name can both exist in a bucket; the folder is listed.
        found.set(entry.name, (found.get(entry.name) ?? false) || entry.isFolder);
      }
      if (found.size > this.#maxListedEntries) {
        throw new StorageFailedError(
          "failed",
          `the bucket listed more than ${this.#maxListedEntries} entries in one folder`,
        );
      }
      if (!page.truncated) break;
      token = this.#nextToken(page, tokens);
    }
    return [...found].map(([name, isFolder]) => ({ name, isFolder })).sort(byName);
  }

  /**
   * Reads a file whole, refusing one past the limit before its bytes are read.
   */
  async read(path: string): Promise<Uint8Array> {
    const segments = parseVaultPath(path);
    const shown = segments.join("/");
    const key = this.#keyOf(segments);
    const answer = await this.#send({
      method: "GET",
      url: this.#objectUrl(key),
      maxBodyBytes: this.#maxFileBytes,
      path: shown,
    });
    if (answer.status === 200) return answer.body;
    const refusal = readRefusal(answer.body);
    if (answer.status !== 404 || isBucketGone(answer, refusal)) throw failureOf(answer, refusal);
    if (await this.#holdsKeys(key)) throw new VaultFenceError("not_a_file", `${shown} is a folder`);
    throw new StorageMissingError(shown);
  }

  /**
   * Puts a file that must not exist yet, whole, once the folders above it and the name itself
   * have been looked at.
   */
  async create(path: string, data: Uint8Array): Promise<void> {
    const segments = parseVaultPath(path);
    // A caller outside TypeScript can hand over anything, and only bytes are a file's content.
    if (!(data instanceof Uint8Array)) {
      throw new ArgumentError({
        message: "a file's content is bytes",
        context: { argument: "data" },
      });
    }
    const shown = segments.join("/");
    if (data.byteLength > this.#maxFileBytes) {
      throw new StorageTooLargeError(shown, data.byteLength, this.#maxFileBytes);
    }
    const bytes = data.slice();
    const key = this.#keyOf(segments);
    await Promise.all([this.#checkFoldersAbove(segments), this.#checkNotFolder(key, shown)]);
    if ((await this.#putIfAbsent(key, bytes)) === "refused") throw new StorageExistsError(shown);
    for (let depth = 1; depth < segments.length; depth++) {
      this.#knownFolders.add(this.#keyOf(segments.slice(0, depth)));
    }
  }

  /**
   * Removes one key, answering whether it was there. A folder is refused, and nothing under it
   * is touched.
   */
  async remove(path: string): Promise<boolean> {
    const segments = parseVaultPath(path);
    const shown = segments.join("/");
    const key = this.#keyOf(segments);
    const head = await this.#send({ method: "HEAD", url: this.#objectUrl(key), maxBodyBytes: 0 });
    if (head.status === 404) {
      // A HEAD answers without a body, so whether the bucket is gone is asked apart.
      await this.assertInPlace();
      if (await this.#holdsKeys(key)) {
        throw new VaultFenceError("not_a_file", `${shown} is a folder`);
      }
      return false;
    }
    if (head.status !== 200) throw failureOf(head);
    const removed = await this.#send({
      method: "DELETE",
      url: this.#objectUrl(key),
      maxBodyBytes: 0,
    });
    if (removed.status !== 204 && removed.status !== 200) throw failureOf(removed);
    return true;
  }

  /**
   * Puts the probe twice and refuses the bucket if the second put is let through.
   */
  async checkCreatesOnce(): Promise<void> {
    const key = this.#keyOf([probeName()]);
    await checkRefusesOverwrite("s3", {
      create: (bytes) => this.#putIfAbsent(key, bytes),
      remove: async () => {
        const removed = await this.#send({
          method: "DELETE",
          url: this.#objectUrl(key),
          maxBodyBytes: 0,
        });
        if (removed.status !== 204 && removed.status !== 200) throw failureOf(removed);
      },
    });
  }

  /**
   * Puts `bytes` under `key` only if no key is there, sending again a put that collided with
   * another in flight. A server that does not do conditional puts is refused by name.
   */
  async #putIfAbsent(key: string, bytes: Uint8Array<ArrayBuffer>): Promise<ProbeOutcome> {
    for (let attempt = 0;; attempt++) {
      const answer = await this.#send({
        method: "PUT",
        url: this.#objectUrl(key),
        headers: { "if-none-match": "*", "content-type": "application/octet-stream" },
        body: bytes,
        maxBodyBytes: 0,
      });
      if (answer.status === 200 || answer.status === 201) return "created";
      if (answer.status === 412) return "refused";
      if (answer.status === 501) throw new StorageOverwritesError("s3");
      const refusal = readRefusal(answer.body);
      const collided = answer.status === 409 && refusal.code === "ConditionalRequestConflict";
      if (!collided || attempt >= CONFLICT_RETRIES) throw failureOf(answer, refusal);
      // Waits, so a put that collided is not sent again at once.
      await delay(50 * (attempt + 1));
    }
  }

  /**
   * Refuses a create under a key that stands where a folder is needed: a file named like one of
   * the folders above. Each folder is looked at once; one already seen is not.
   */
  async #checkFoldersAbove(segments: readonly string[]): Promise<void> {
    const looks: Promise<void>[] = [];
    for (let depth = 1; depth < segments.length; depth++) {
      const above = this.#keyOf(segments.slice(0, depth));
      if (this.#knownFolders.has(above)) continue;
      looks.push(
        this.#send({ method: "HEAD", url: this.#objectUrl(above), maxBodyBytes: 0 })
          .then((answer) => {
            if (answer.status === 200) {
              throw new VaultFenceError(
                "not_a_folder",
                `${segments.slice(0, depth).join("/")} is a file, so ${
                  segments.join("/")
                } cannot go in it`,
              );
            }
            if (answer.status !== 404) throw failureOf(answer);
          }),
      );
    }
    await Promise.all(looks);
  }

  /**
   * Refuses a create of a name that is a folder already: a key with others under it.
   */
  async #checkNotFolder(key: string, shown: string): Promise<void> {
    if (this.#knownFolders.has(key) || await this.#holdsKeys(key)) {
      throw new StorageExistsError(shown);
    }
  }

  /**
   * True when some key is under `key/`, so `key` is a folder.
   */
  async #holdsKeys(key: string): Promise<boolean> {
    const page = await this.#listPage(`${key}/`, undefined, 1);
    return page.keys.length > 0 || page.prefixes.length > 0;
  }

  /**
   * Reads one listing page of `prefix`, refusing one that does not read.
   */
  async #listPage(
    prefix: string,
    token: string | undefined,
    maxKeys: number,
  ): Promise<S3ListingPage> {
    const query: [string, string][] = [
      ["list-type", "2"],
      ["prefix", prefix],
      ["delimiter", "/"],
      ["encoding-type", "url"],
      ["max-keys", String(maxKeys)],
    ];
    if (token !== undefined) query.push(["continuation-token", token]);
    const answer = await this.#send({
      method: "GET",
      url: this.#bucketUrl(query),
      maxBodyBytes: this.#maxListingBytes,
    });
    if (answer.status !== 200) throw failureOf(answer);
    try {
      return readListingPage(answer.body);
    } catch (error) {
      ignoreExpected(error, FormatError, TypeError);
      throw new StorageFailedError("failed", "the bucket's listing could not be read whole", {
        cause: error,
      });
    }
  }

  /**
   * The token for the page after `page`, refusing a listing cut short or going round in a loop.
   */
  #nextToken(page: S3ListingPage, seen: Set<string>): string {
    const token = page.nextToken;
    if (token === undefined || seen.has(token)) {
      throw new StorageFailedError(
        "failed",
        token === undefined
          ? "the bucket said its listing goes on but gave no way to continue it"
          : "the bucket's listing came back to a page it had already given",
      );
    }
    seen.add(token);
    return token;
  }

  /**
   * Signs and sends one request, and once more with the server's clock when it refused the
   * request's time as too far off.
   */
  async #send(call: S3Call): Promise<RemoteAnswer> {
    const payloadHash = call.body === undefined ? EMPTY_PAYLOAD_HASH : await sha256Hex(call.body);
    const answer = await this.#sendSigned(call, payloadHash);
    if (answer.status !== 403) return answer;
    const refusal = readRefusal(answer.body);
    if (refusal.code !== "RequestTimeTooSkewed") return answer;
    const offset = clockOffset(answer, refusal, this.#now());
    if (offset === null) return answer;
    this.#clockOffsetMs = offset;
    return await this.#sendSigned(call, payloadHash);
  }

  async #sendSigned(call: S3Call, payloadHash: string): Promise<RemoteAnswer> {
    const headers = new Headers(call.headers);
    const time = new Date(this.#now() + this.#clockOffsetMs);
    await this.#signer.sign({ method: call.method, url: call.url, headers }, payloadHash, time);
    const path = call.path;
    const limit = call.maxBodyBytes;
    return await sendRemote(this.#fetcher, {
      method: call.method,
      url: call.url,
      headers,
      ...(call.body === undefined ? {} : { body: call.body }),
    }, {
      timeoutMs: this.#timeoutMs,
      maxBodyBytes: limit,
      tooLarge: (bytes) =>
        path === undefined
          ? new StorageFailedError(
            "failed",
            `the bucket answered with ${bytes} bytes, past ${limit}`,
          )
          : new StorageTooLargeError(path, bytes, limit),
    });
  }

  /**
   * The key of a vault path: the vault's folder in the bucket, then the path.
   */
  #keyOf(segments: readonly string[]): string {
    return [...this.#settings.folder, ...segments].join("/");
  }

  /**
   * The prefix a folder's keys start with: `""` for a vault at the bucket's root.
   */
  #prefixOf(segments: readonly string[]): string {
    const key = this.#keyOf(segments);
    return key === "" ? "" : `${key}/`;
  }

  /**
   * The bucket's own address, with `query`.
   */
  #bucketUrl(query: readonly (readonly [string, string])[]): URL {
    const url = this.#baseUrl();
    if (this.#settings.options.addressing !== "virtual-host") {
      url.pathname = `/${encodeStrictly(this.#settings.options.bucket)}`;
    }
    url.search = query.map(([name, value]) => `${encodeStrictly(name)}=${encodeStrictly(value)}`)
      .join("&");
    return url;
  }

  /**
   * The address of one key, each of its segments encoded strictly.
   */
  #objectUrl(key: string): URL {
    const url = this.#baseUrl();
    const encoded = key.split("/").map(encodeStrictly).join("/");
    url.pathname = this.#settings.options.addressing === "virtual-host"
      ? `/${encoded}`
      : `/${encodeStrictly(this.#settings.options.bucket)}/${encoded}`;
    return url;
  }

  /**
   * The endpoint, with the bucket in front of its host for virtual-host addressing.
   */
  #baseUrl(): URL {
    const url = new URL(this.#settings.endpoint.url);
    if (this.#settings.options.addressing === "virtual-host") {
      url.hostname = `${this.#settings.options.bucket}.${url.hostname}`;
    }
    return url;
  }
}

/**
 * Opens a vault kept in an S3-compatible bucket: reads and checks the settings, then puts a probe
 * twice and refuses a bucket that lets the second put through, before any vault file is sent.
 * Answers the storage interface and nothing more, so the vault reaches the bucket only through it.
 *
 * Throws a `ValidationError`, `StorageEndpointError` or `VaultPathError` for settings that are
 * refused, `StorageOverwritesError` for a bucket that overwrites, and a `StorageFailedError` or
 * `VaultFenceError` for a bucket that cannot be reached, refuses the key or is gone.
 */
export async function openS3Storage(
  options: unknown,
  hooks: RemoteHooks = {},
): Promise<OpenStorage> {
  const storage = new S3Storage(readS3Settings(options), hooks);
  await storage.checkCreatesOnce();
  return storage;
}
