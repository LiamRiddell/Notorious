/**
 * @module
 * The WebDAV storage adapter (#1447, ADR-0333): a vault kept in a folder on a WebDAV server
 * (Nextcloud, ownCloud, Apache `mod_dav` and the like), reached through `fetch` alone. It keeps the
 * storage interface's promises the way WebDAV can:
 *
 * - **Create once.** A file is put with `If-None-Match: *`, so the server refuses a name already
 *   taken, file or folder (`412`). When the folder above is missing (`409`), the folders are made
 *   with `MKCOL` from the top and the put is sent once more, so a create into a folder that exists
 *   costs one request. Servers write a put to a temporary file and move it into place, so a put
 *   cut short leaves nothing under the name.
 * - **Checked first.** Opening puts a probe twice and refuses a server that lets the second put
 *   through (`StorageOverwritesError`), before any vault file is sent.
 * - **Listed through a schema.** A folder is listed with `PROPFIND` and `Depth: 1`; its XML is
 *   read with no entity expansion, and each entry is held to the folder's own address.
 * - **Never a folder by mistake.** `DELETE` of a collection removes everything in it, so a removal
 *   looks the path up first, refuses a folder, and deletes the file only while its ETag is the
 *   one it looked at (`If-Match`). A read that the server answers with a page is looked up too.
 * - **Gone or missing.** A path that is not there is told apart from a vault folder that is gone
 *   by looking at the vault's own folder, so a moved or deleted folder stops the vault as moved.
 *
 * ```mermaid
 * flowchart TB
 *   Create["create(path)"] --> Put["PUT, If-None-Match: *"]
 *   Put -->|"201"| Done["created"]
 *   Put -->|"412"| Exists["StorageExistsError"]
 *   Put -->|"409: no folder"| Make["MKCOL each folder<br/>from the top"] --> Again["PUT once more"]
 *   Remove["remove(path)"] --> Look["PROPFIND, Depth: 0"]
 *   Look -->|"a folder"| Refuse["not_a_file"]
 *   Look -->|"a file"| Delete["DELETE, If-Match: ETag"]
 * ```
 */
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
import { type DavResource, placementOf, readMultistatus } from "./multistatus.ts";
import { readWebDavSettings, type WebDavSettings } from "./webDavOptions.ts";

/**
 * What a `PROPFIND` asks for: whether each resource is a folder, and its ETag.
 */
const PROPFIND_BODY = new TextEncoder().encode(
  '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getetag/></d:prop></d:propfind>',
);

/**
 * One request the adapter sends.
 */
interface DavCall {
  readonly method: "GET" | "PUT" | "DELETE" | "MKCOL" | "PROPFIND";
  readonly url: URL;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: Uint8Array<ArrayBuffer>;
  readonly maxBodyBytes: number;
  readonly path?: string;
}

/**
 * How a put ended: made, refused for a name taken, or refused for a folder above that is missing.
 */
type PutOutcome = ProbeOutcome | "no-folder";

/**
 * Sorts entries by name, by code unit, as every adapter lists them.
 */
function byName(left: StorageEntry, right: StorageEntry): number {
  return left.name < right.name ? -1 : left.name > right.name ? 1 : 0;
}

/**
 * The storage error a refusal stands for: a full server, a refused login or folder, or a failure.
 */
function failureOf(answer: RemoteAnswer): StorageFailedError {
  const words = `the WebDAV server answered ${answer.status}`;
  if (answer.status === 507) return new StorageFailedError("full", words);
  if (answer.status === 401 || answer.status === 403) {
    return new StorageFailedError("denied", words);
  }
  return new StorageFailedError("failed", words);
}

/**
 * True for a status that says the path is not there: not found, gone, or its folder missing.
 */
function isAbsent(status: number): boolean {
  return status === 404 || status === 410 || status === 409;
}

/**
 * A vault kept in a WebDAV folder. Made by `openWebDavStorage`, which checks the server first.
 */
class WebDavStorage implements OpenStorage {
  readonly #settings: WebDavSettings;
  readonly #fetcher: Fetcher;
  readonly #maxFileBytes: number;
  readonly #timeoutMs: number;
  readonly #maxListedEntries: number;
  readonly #maxListingBytes: number;

  constructor(settings: WebDavSettings, hooks: RemoteHooks) {
    this.#settings = settings;
    this.#fetcher = hooks.fetcher ?? ((url, options) => fetch(url, options));
    this.#maxFileBytes = settings.options.maxFileBytes ?? MAX_FILE_BYTES;
    this.#timeoutMs = settings.options.timeoutMs ?? REMOTE_TIMEOUT_MS;
    this.#maxListedEntries = hooks.maxListedEntries ?? MAX_LISTED_ENTRIES;
    this.#maxListingBytes = hooks.maxListingBytes ?? MAX_LISTING_BYTES;
  }

  /**
   * Throws `vault_moved` when the vault's folder can no longer be reached as it was opened.
   */
  async assertInPlace(): Promise<void> {
    const reach = await this.reach();
    if (reach !== "ok") {
      throw new VaultFenceError(
        "vault_moved",
        `the vault's WebDAV folder can no longer be reached (${reach})`,
      );
    }
  }

  /**
   * Whether the vault's folder is there: `ok`, `moved` for a folder gone or a server that cannot
   * be reached, `denied` for a login refused.
   */
  async reach(): Promise<StorageReach> {
    try {
      const look = await this.#lookAt(this.#urlOf([], true));
      if (look === "absent") return "moved";
      if (look === "denied") return "denied";
      return look.isFolder ? "ok" : "moved";
    } catch (error) {
      // A server that cannot be reached, or answers what does not read, is a folder gone from here.
      ignoreExpected(error, StorageFailedError);
      return "moved";
    }
  }

  /**
   * Lists the files and folders directly inside `folder`.
   */
  async list(folder: string): Promise<readonly StorageEntry[]> {
    const segments = parseFolderPath(folder);
    const url = this.#urlOf(segments, true);
    const answer = await this.#propfind(url, "1", this.#maxListingBytes);
    if (isAbsent(answer.status)) {
      await this.assertInPlace();
      return [];
    }
    const found = new Map<string, boolean>();
    for (const resource of this.#resourcesOf(answer)) {
      const placement = placementOf(resource.href, url);
      // A path that names a file lists as empty, as a folder that is not there does.
      if (placement.kind === "self" && !resource.isFolder) return [];
      if (placement.kind === "inside") found.set(placement.name, resource.isFolder);
    }
    if (found.size > this.#maxListedEntries) {
      throw new StorageFailedError(
        "failed",
        `the WebDAV server listed more than ${this.#maxListedEntries} entries in one folder`,
      );
    }
    return [...found].map(([name, isFolder]) => ({ name, isFolder })).sort(byName);
  }

  /**
   * Reads a file whole, refusing one past the limit before its bytes are read.
   */
  async read(path: string): Promise<Uint8Array> {
    const segments = parseVaultPath(path);
    const shown = segments.join("/");
    const url = this.#urlOf(segments, false);
    const answer = await this.#send({
      method: "GET",
      url,
      maxBodyBytes: this.#maxFileBytes,
      path: shown,
    });
    if (isAbsent(answer.status)) {
      await this.assertInPlace();
      throw new StorageMissingError(shown);
    }
    // A server answers a GET of a folder with a refusal or with a page listing it; either way the
    // path is looked up before the answer is taken for a file.
    const page = answer.headers.get("content-type")?.startsWith("text/html") === true;
    if (answer.status !== 200 || page) {
      const look = await this.#lookAt(url);
      if (look !== "absent" && look !== "denied" && look.isFolder) {
        throw new VaultFenceError("not_a_file", `${shown} is a folder`);
      }
      if (answer.status !== 200) throw failureOf(answer);
    }
    return answer.body;
  }

  /**
   * Puts a file that must not exist yet, whole, making the folders above it when they are missing.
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
    const url = this.#urlOf(segments, false);
    let outcome = await this.#putIfAbsent(url, bytes);
    if (outcome === "no-folder") {
      await this.#makeFolders(segments);
      outcome = await this.#putIfAbsent(url, bytes);
    }
    if (outcome === "refused") throw new StorageExistsError(shown);
    if (outcome === "no-folder") {
      await this.assertInPlace();
      throw new StorageFailedError(
        "failed",
        `the WebDAV server would not place ${shown} in its folder`,
      );
    }
  }

  /**
   * Removes a file, answering whether it was there. A folder is refused, and nothing in it is
   * touched: the file is deleted only while its ETag is the one looked at.
   */
  async remove(path: string): Promise<boolean> {
    // Look first, since a DELETE of a folder would take everything in it; then delete only the
    // file that was looked at.
    const segments = parseVaultPath(path);
    const shown = segments.join("/");
    const url = this.#urlOf(segments, false);
    const look = await this.#lookAt(url);
    if (look === "denied") {
      throw new StorageFailedError("denied", "the WebDAV server refused the login");
    }
    if (look === "absent") {
      await this.assertInPlace();
      return false;
    }
    if (look.isFolder) throw new VaultFenceError("not_a_file", `${shown} is a folder`);
    const answer = await this.#send({
      method: "DELETE",
      url,
      headers: look.etag === undefined ? {} : { "if-match": look.etag },
      maxBodyBytes: 0,
    });
    if (answer.status === 200 || answer.status === 204) return true;
    if (answer.status === 404) return false;
    if (answer.status === 412) {
      throw new StorageFailedError(
        "failed",
        `${shown} changed while it was being removed, so it was left`,
      );
    }
    throw failureOf(answer);
  }

  /**
   * Puts the probe twice and refuses the server if the second put is let through.
   */
  async checkCreatesOnce(): Promise<void> {
    const url = this.#urlOf([probeName()], false);
    await checkRefusesOverwrite("webdav", {
      create: async (bytes) => {
        const outcome = await this.#putIfAbsent(url, bytes);
        if (outcome !== "no-folder") return outcome;
        await this.assertInPlace();
        throw new StorageFailedError(
          "failed",
          "the WebDAV server would not place a file in the vault's folder",
        );
      },
      remove: async () => {
        const answer = await this.#send({ method: "DELETE", url, maxBodyBytes: 0 });
        if (answer.status !== 200 && answer.status !== 204) throw failureOf(answer);
      },
    });
  }

  /**
   * Puts `bytes` at `url` only if nothing is there.
   */
  async #putIfAbsent(url: URL, bytes: Uint8Array<ArrayBuffer>): Promise<PutOutcome> {
    const answer = await this.#send({
      method: "PUT",
      url,
      headers: { "if-none-match": "*", "content-type": "application/octet-stream" },
      body: bytes,
      maxBodyBytes: 0,
    });
    if (answer.status === 201 || answer.status === 200 || answer.status === 204) return "created";
    if (answer.status === 412) return "refused";
    if (answer.status === 409) return "no-folder";
    if (answer.status === 501) throw new StorageOverwritesError("webdav");
    throw failureOf(answer);
  }

  /**
   * Makes each folder above the file at `segments`, from the top. A folder already there is
   * looked at, and a file standing where a folder is needed is refused.
   */
  async #makeFolders(segments: readonly string[]): Promise<void> {
    for (let depth = 1; depth < segments.length; depth++) {
      const above = segments.slice(0, depth);
      const answer = await this.#send({
        method: "MKCOL",
        url: this.#urlOf(above, true),
        maxBodyBytes: 0,
      });
      if (answer.status === 201) continue;
      if (answer.status === 409 || answer.status === 404) {
        await this.assertInPlace();
        throw failureOf(answer);
      }
      // A MKCOL of a name already taken is refused (405); what took it decides.
      if (answer.status !== 405) throw failureOf(answer);
      const look = await this.#lookAt(this.#urlOf(above, false));
      if (look === "absent" || look === "denied" || !look.isFolder) {
        throw new VaultFenceError(
          "not_a_folder",
          `${above.join("/")} is a file, so ${segments.join("/")} cannot go in it`,
        );
      }
    }
  }

  /**
   * Looks at one resource with `PROPFIND` and `Depth: 0`: absent, a login refused, or what it is.
   */
  async #lookAt(url: URL): Promise<"absent" | "denied" | DavResource> {
    const answer = await this.#propfind(url, "0", 64 * 1024);
    if (isAbsent(answer.status)) return "absent";
    if (answer.status === 401 || answer.status === 403) return "denied";
    const [resource] = this.#resourcesOf(answer).filter((found) =>
      placementOf(found.href, url).kind === "self"
    );
    if (resource === undefined) {
      throw new StorageFailedError(
        "failed",
        "the WebDAV server described something other than what was asked",
      );
    }
    return resource;
  }

  /**
   * Sends a `PROPFIND`, answering a multistatus or a status that says the path is absent.
   */
  async #propfind(url: URL, depth: "0" | "1", maxBodyBytes: number): Promise<RemoteAnswer> {
    const answer = await this.#send({
      method: "PROPFIND",
      url,
      headers: { "depth": depth, "content-type": "application/xml; charset=utf-8" },
      body: PROPFIND_BODY,
      maxBodyBytes,
    });
    const known = answer.status === 207 || isAbsent(answer.status);
    if (!known && !(depth === "0" && (answer.status === 401 || answer.status === 403))) {
      throw failureOf(answer);
    }
    return answer;
  }

  /**
   * The resources of a multistatus answer, refusing one that does not read.
   */
  #resourcesOf(answer: RemoteAnswer): DavResource[] {
    try {
      return readMultistatus(answer.body);
    } catch (error) {
      ignoreExpected(error, FormatError, TypeError);
      throw new StorageFailedError(
        "failed",
        "the WebDAV server's listing could not be read whole",
        {
          cause: error,
        },
      );
    }
  }

  /**
   * Sends one request with the login, never following a redirect.
   */
  async #send(call: DavCall): Promise<RemoteAnswer> {
    const headers = new Headers(call.headers);
    headers.set("authorization", this.#settings.authorization);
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
            `the WebDAV server answered with ${bytes} bytes, past ${limit}`,
          )
          : new StorageTooLargeError(path, bytes, limit),
    });
  }

  /**
   * The address of a vault path inside the vault's folder, each segment encoded; a folder's ends
   * in `/`.
   */
  #urlOf(segments: readonly string[], folder: boolean): URL {
    const url = new URL(this.#settings.endpoint.url);
    const encoded = segments.map((segment) => encodeURIComponent(segment)).join("/");
    url.pathname = `${url.pathname}${encoded}${folder && encoded !== "" ? "/" : ""}`;
    return url;
  }
}

/**
 * Opens a vault kept in a WebDAV folder: reads and checks the settings, then puts a probe twice
 * and refuses a server that lets the second put through, before any vault file is sent. Answers
 * the storage interface and nothing more, so the vault reaches the server only through it.
 *
 * Throws a `ValidationError` or `StorageEndpointError` for settings that are refused,
 * `StorageOverwritesError` for a server that overwrites, and a `StorageFailedError` or
 * `VaultFenceError` for a server that cannot be reached, refuses the login or lost the folder.
 */
export async function openWebDavStorage(
  options: unknown,
  hooks: RemoteHooks = {},
): Promise<OpenStorage> {
  const storage = new WebDavStorage(readWebDavSettings(options), hooks);
  await storage.checkCreatesOnce();
  return storage;
}
