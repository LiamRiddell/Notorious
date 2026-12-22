/**
 * @module
 * The previews of video links the core keeps (#182, ADR-0268): the title and thumbnail YouTube,
 * Vimeo and Loom publish for a video, fetched through the host's fenced preview worker only while
 * the person has Link previews turned on, kept in this device's `embedPreviews` folder in the app
 * data folder, and handed to the page as validated data: the title as plain text and the
 * thumbnail as base64 bytes the core has checked, never as an address the page could load. A
 * cache the device can lose: never in a vault, never synced, never read by an agent.
 *
 * The rules, each tested by name:
 * - **Off means no request ever.** With the setting off the keeper neither reads the store nor
 *   asks the source.
 * - **Only the three providers, only exact ids.** The address is read with `readEmbed`; nothing
 *   else is ever fetched, and the file name is built from the provider and the checked id.
 * - **Nothing is trusted twice.** What the worker sends is read through a schema again, the title
 *   is made plain text again, and the picture's bytes are checked against its type and size again.
 *   A file read back is checked the same way and one that fails reads as none.
 * - **Bounded.** At most 8 MB and 400 files; the least recently used go first, a sweep every
 *   eighth write; at most 3 fetches run at once and 40 wait; a video that failed is not asked
 *   for again for 10 minutes; a kept preview is asked for again after 7 days (and kept, stale,
 *   if the provider cannot be reached).
 * - **Crash-safe.** A file is written beside the old one and moved over it, so a full disk or a
 *   quit mid-write leaves the old file or the new one.
 *
 * ```mermaid
 * flowchart TD
 *   ASK["app.embed.preview(address)"] --> ON{"Link previews on?"}
 *   ON -->|"no"| NONE["null, no request"]
 *   ON -->|"yes"| READ["readEmbed: provider and exact id"]
 *   READ -->|"none"| NONE
 *   READ --> KEPT{"fresh file kept?"}
 *   KEPT -->|"yes"| VIEW["the view, checked"]
 *   KEPT -->|"no"| FAILED{"failed in the last 10 minutes?"}
 *   FAILED -->|"yes"| STALE["stale file or null"]
 *   FAILED -->|"no"| FETCH["host's fenced worker, bounded"] --> CHECK["schema, plain title, picture bytes"] --> WRITE["written beside, moved over"] --> VIEW
 * ```
 */
import { bytesToHex } from "@notorious/common";
import { logFailure } from "./failureLog.ts";
import { loggedFallback } from "@notorious/validation/errorReports";
import { ArgumentError } from "@notorious/validation/errors";
import { join } from "@std/path";
import { decodeBase64, encodeBase64 } from "@std/encoding";
import {
  EMBED_PICTURE,
  EMBED_PICTURE_TYPES,
  EMBED_PROVIDERS,
  type EmbedPicture,
  type EmbedPreviewView,
  type EmbedProvider,
  isEmbedId,
  MAX_EMBED_PICTURE_BYTES,
  MAX_EMBED_PICTURE_SIDE,
  MAX_EMBED_TITLE,
  plainPreviewText,
  readEmbed,
} from "@notorious/protocol";
import { check, nullable, number, object, oneOf, text } from "@notorious/validation";
import { checkedPicture } from "./embedPreviewFetch.ts";
import { EMBED_PREVIEW_ASK_TIMEOUT_MS, type EmbedPreviewSource } from "./embedPreviewPort.ts";

/**
 * The leading bytes of a preview file: "NBEV".
 */
const MAGIC = [0x4e, 0x42, 0x45, 0x56] as const;

/**
 * The format's version. A file of another version reads as none and is replaced; it is a cache,
 * so no migration is needed.
 */
export const EMBED_FILE_VERSION = 1;

/**
 * Bytes before the header's text: the magic, the version and the header's length (two bytes).
 */
const PREFIX = MAGIC.length + 1 + 2;

/**
 * The longest header text read.
 */
const MAX_HEADER = 2_048;

/**
 * The most bytes one file may hold.
 */
export const MAX_EMBED_FILE_BYTES = PREFIX + MAX_HEADER + MAX_EMBED_PICTURE_BYTES;

/**
 * The most bytes all the video previews on this device may hold.
 */
export const MAX_EMBED_CACHE_BYTES = 8 * 1024 * 1024;

/**
 * The most video previews kept.
 */
export const MAX_EMBED_CACHE_FILES = 400;

/**
 * A sweep brings the folder down to this share of its limits.
 */
const SWEEP_TARGET = 0.8;

/**
 * Writes between sweeps.
 */
export const EMBED_SWEEP_EVERY = 8;

/**
 * How long a kept preview is fresh, in milliseconds.
 */
export const EMBED_FRESH_MS = 7 * 24 * 60 * 60_000;

/**
 * How long a video that could not be fetched is left alone, in milliseconds.
 */
export const EMBED_RETRY_MS = 10 * 60_000;

/**
 * The most fetches that run at once.
 */
export const EMBED_FETCHES = 3;

/**
 * The most fetches that wait their turn; past that a request is answered with nothing and
 * nothing is fetched.
 */
export const EMBED_QUEUE = 40;

/**
 * The most failures remembered.
 */
const MAX_FAILURES = 500;

/**
 * A temporary file left behind this long is removed by a sweep, in milliseconds.
 */
const STALE_TEMPORARY_MS = 10 * 60_000;

/**
 * A picture side in pixels.
 */
const SIDE = number({ min: 1, max: MAX_EMBED_PICTURE_SIDE, whole: true });

/**
 * What a file's header holds.
 */
const HEADER = object({
  provider: oneOf(EMBED_PROVIDERS),
  video: text({ min: 1, max: 40 }),
  title: text({ max: MAX_EMBED_TITLE }),
  fetchedAt: number({ min: 0, max: 8.64e15, whole: true }),
  picture: nullable(object({
    type: oneOf(EMBED_PICTURE_TYPES),
    width: SIDE,
    height: SIDE,
    length: number({ min: 1, max: MAX_EMBED_PICTURE_BYTES, whole: true }),
  })),
});

/**
 * What the worker sends the core.
 */
const FETCHED = object({
  title: text({ max: 10_000 }),
  picture: nullable(EMBED_PICTURE),
});

/**
 * A preview with its picture as bytes, as the core handles it.
 */
export interface EmbedFile {
  readonly provider: EmbedProvider;
  readonly video: string;
  readonly title: string;
  readonly fetchedAt: number;
  readonly picture: {
    readonly type: EmbedPicture["type"];
    readonly width: number;
    readonly height: number;
    readonly bytes: Uint8Array;
  } | null;
}

/**
 * A preview as file bytes: the prefix, the header's text and the picture.
 */
export function encodeEmbedFile(file: EmbedFile): Uint8Array {
  const picture = file.picture;
  const header = new TextEncoder().encode(JSON.stringify({
    provider: file.provider,
    video: file.video,
    title: file.title,
    fetchedAt: file.fetchedAt,
    picture: picture === null ? null : {
      type: picture.type,
      width: picture.width,
      height: picture.height,
      length: picture.bytes.length,
    },
  }));
  const bytes = new Uint8Array(PREFIX + header.length + (picture?.bytes.length ?? 0));
  bytes.set(MAGIC, 0);
  bytes[MAGIC.length] = EMBED_FILE_VERSION;
  bytes[MAGIC.length + 1] = header.length >> 8;
  bytes[MAGIC.length + 2] = header.length & 0xff;
  bytes.set(header, PREFIX);
  if (picture !== null) bytes.set(picture.bytes, PREFIX + header.length);
  return bytes;
}

/**
 * The header at the start of `bytes`, or null when the prefix, the length or the JSON are not as
 * `encodeEmbedFile` makes them.
 */
function readHeader(bytes: Uint8Array): { value: unknown; end: number } | null {
  if (bytes.length <= PREFIX || bytes.length > MAX_EMBED_FILE_BYTES) return null;
  if (!MAGIC.every((byte, index) => bytes[index] === byte)) return null;
  if (bytes[MAGIC.length] !== EMBED_FILE_VERSION) return null;
  const length = ((bytes[MAGIC.length + 1] ?? 0) << 8) | (bytes[MAGIC.length + 2] ?? 0);
  if (length === 0 || length > MAX_HEADER || PREFIX + length > bytes.length) return null;
  try {
    const value: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(PREFIX, PREFIX + length)),
    );
    return { value, end: PREFIX + length };
  } catch (error) {
    // Bytes that are not UTF-8 (a TypeError) or text that is not JSON (a SyntaxError) are no
    // header: the file is not a preview. Anything else is not expected.
    if (error instanceof TypeError || error instanceof SyntaxError) return null;
    throw error;
  }
}

/**
 * A preview read from file bytes for the video `video` of `provider`, or null when anything about
 * the file is not as `encodeEmbedFile` makes it: another magic, version or video, a header that
 * fails its schema, a title that is not plain, a picture whose length differs from the header's
 * or that is not the bitmap its header says.
 */
export function decodeEmbedFile(
  provider: EmbedProvider,
  video: string,
  bytes: Uint8Array,
): EmbedFile | null {
  const raw = readHeader(bytes);
  if (raw === null || typeof raw.value !== "object" || raw.value === null) return null;
  const header = check(HEADER, raw.value);
  if (!header.ok || header.value.provider !== provider || header.value.video !== video) {
    return null;
  }
  const { title, fetchedAt } = header.value;
  if (plainPreviewText(title) !== title) return null;
  const kept = header.value.picture;
  const rest = bytes.slice(raw.end);
  if (kept === null) {
    return rest.length === 0 ? { provider, video, title, fetchedAt, picture: null } : null;
  }
  const picture = checkedPicture(rest, kept.type);
  if (picture === null || rest.length !== kept.length) return null;
  if (picture.width !== kept.width || picture.height !== kept.height) return null;
  return { provider, video, title, fetchedAt, picture };
}

/**
 * The name a video's file has, or throws for an id that is not one: only a provider and an exact
 * id may become part of a path, and the id is written as hexadecimal so that two ids that differ
 * only in case (YouTube's do) never share a file on a case-insensitive disk.
 */
export function embedFileName(provider: EmbedProvider, video: string): string {
  if (!isEmbedId(provider, video)) {
    throw new ArgumentError({ message: "that is not a video id", context: { argument: "video" } });
  }
  return `${provider}-${bytesToHex(new TextEncoder().encode(video))}.embed`;
}

/**
 * Where preview files are read, written and swept.
 */
export interface EmbedStore {
  /**
   * The bytes kept under `name`, or null when there are none or the file is larger than a
   * preview file can be.
   */
  read(name: string): Promise<Uint8Array | null>;
  /**
   * Keeps `bytes`, replacing what was kept, whole or not at all.
   */
  write(name: string, bytes: Uint8Array): Promise<void>;
  /**
   * Does nothing while the store holds at most `bytes` bytes and `files` files; else removes the
   * least recently used until it holds 80% of both. Answers how many files it removed.
   */
  sweep(bytes: number, files: number): Promise<number>;
}

/**
 * Previews in a folder on disk.
 */
export class FolderEmbedStore implements EmbedStore {
  readonly #folder: string;

  /**
   * A store in `folder`, which the core may read and write.
   */
  constructor(folder: string) {
    this.#folder = folder;
  }

  async read(name: string): Promise<Uint8Array | null> {
    const path = this.#path(name);
    try {
      const status = await Deno.lstat(path);
      // A link, a folder or a file too large to be a preview is never read into memory.
      if (!status.isFile || status.size > MAX_EMBED_FILE_BYTES) return null;
      const bytes = await Deno.readFile(path);
      await Deno.utime(path, new Date(), new Date())
        .catch((error) => loggedFallback(error, undefined, "core", Deno.errors.NotFound));
      return bytes;
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return null;
      throw error;
    }
  }

  async write(name: string, bytes: Uint8Array): Promise<void> {
    const path = this.#path(name);
    await Deno.mkdir(this.#folder, { recursive: true });
    const temporary = `${path}.${crypto.randomUUID()}.tmp`;
    try {
      await Deno.writeFile(temporary, bytes);
      await Deno.rename(temporary, path);
    } catch (error) {
      // A write that failed before it made the file leaves nothing to remove.
      await Deno.remove(temporary)
        .catch((removing) => loggedFallback(removing, undefined, "core", Deno.errors.NotFound));
      throw error;
    }
  }

  async sweep(limitBytes: number, limitFiles: number): Promise<number> {
    const files: { path: string; size: number; used: number }[] = [];
    const now = Date.now();
    let removed = 0;
    for (const name of await this.#names()) {
      const path = join(this.#folder, name);
      const status = await Deno.lstat(path)
        .catch((error) => loggedFallback(error, null, "core", Deno.errors.NotFound));
      if (status === null || !status.isFile) continue;
      const modified = status.mtime?.getTime() ?? 0;
      if (name.endsWith(".tmp")) {
        if (now - modified > STALE_TEMPORARY_MS && await this.#remove(path)) removed += 1;
      } else if (name.endsWith(".embed")) {
        files.push({ path, size: status.size, used: modified });
      }
    }
    let total = files.reduce((sum, file) => sum + file.size, 0);
    let count = files.length;
    if (total <= limitBytes && count <= limitFiles) return removed;
    // Over a limit: the least recently used go first, down to 80% of both limits.
    files.sort((first, second) => first.used - second.used);
    for (const file of files) {
      if (total <= limitBytes * SWEEP_TARGET && count <= limitFiles * SWEEP_TARGET) break;
      if (await this.#remove(file.path)) {
        total -= file.size;
        count -= 1;
        removed += 1;
      }
    }
    return removed;
  }

  async #names(): Promise<string[]> {
    const names: string[] = [];
    try {
      for await (const entry of Deno.readDir(this.#folder)) names.push(entry.name);
    } catch (error) {
      // No folder yet holds no previews; a folder that cannot be read is logged as well.
      if (!(error instanceof Deno.errors.NotFound)) logFailure(error);
      return [];
    }
    return names;
  }

  async #remove(path: string): Promise<boolean> {
    try {
      await Deno.remove(path);
      return true;
    } catch (error) {
      // A file already gone was not removed by this; any other failure is logged.
      if (!(error instanceof Deno.errors.NotFound)) logFailure(error);
      return false;
    }
  }

  #path(name: string): string {
    if (!/^(youtube|vimeo|loom)-[0-9a-f]{2,80}\.embed$/.test(name)) {
      throw new ArgumentError({
        message: "that is not a preview file name",
        context: { argument: "name" },
      });
    }
    return join(this.#folder, name);
  }
}

/**
 * Previews kept in memory: for tests, and for a core given no folder.
 */
export class MemoryEmbedStore implements EmbedStore {
  readonly #files = new Map<string, Uint8Array>();
  readonly #order: string[] = [];

  /**
   * How many previews are kept.
   */
  get size(): number {
    return this.#files.size;
  }

  read(name: string): Promise<Uint8Array | null> {
    const bytes = this.#files.get(name);
    if (bytes === undefined) return Promise.resolve(null);
    this.#order.splice(this.#order.indexOf(name), 1);
    this.#order.push(name);
    return Promise.resolve(bytes.slice());
  }

  write(name: string, bytes: Uint8Array): Promise<void> {
    const at = this.#order.indexOf(name);
    if (at >= 0) this.#order.splice(at, 1);
    this.#order.push(name);
    this.#files.set(name, bytes.slice());
    return Promise.resolve();
  }

  sweep(limitBytes: number, limitFiles: number): Promise<number> {
    let total = 0;
    for (const bytes of this.#files.values()) total += bytes.length;
    if (total <= limitBytes && this.#files.size <= limitFiles) return Promise.resolve(0);
    let removed = 0;
    while (total > limitBytes * SWEEP_TARGET || this.#files.size > limitFiles * SWEEP_TARGET) {
      const name = this.#order.shift();
      if (name === undefined) break;
      total -= this.#files.get(name)?.length ?? 0;
      this.#files.delete(name);
      removed += 1;
    }
    return Promise.resolve(removed);
  }
}

/**
 * What the keeper is made of.
 */
export interface EmbedPreviewsOptions {
  readonly store: EmbedStore;
  readonly source: EmbedPreviewSource;
  readonly now?: () => number;
  readonly limitBytes?: number;
  readonly limitFiles?: number;
}

/**
 * The preview of a file as the page is sent it.
 */
function viewOf(file: EmbedFile): EmbedPreviewView {
  const picture = file.picture;
  return {
    provider: file.provider,
    title: file.title,
    picture: picture === null ? null : {
      type: picture.type,
      width: picture.width,
      height: picture.height,
      data: encodeBase64(picture.bytes),
    },
  };
}

/**
 * The previews of video links of one device, over a store and a source: checks what comes in and
 * what goes out and keeps the store within its limits.
 */
export class EmbedPreviews {
  readonly #store: EmbedStore;
  readonly #source: EmbedPreviewSource;
  readonly #now: () => number;
  readonly #limitBytes: number;
  readonly #limitFiles: number;
  readonly #failed = new Map<string, number>();
  readonly #flying = new Map<string, Promise<EmbedFile | null>>();
  readonly #waiting: Array<() => void> = [];
  #running = 0;
  #writes = 0;

  constructor(options: EmbedPreviewsOptions) {
    this.#store = options.store;
    this.#source = options.source;
    this.#now = options.now ?? Date.now;
    this.#limitBytes = options.limitBytes ?? MAX_EMBED_CACHE_BYTES;
    this.#limitFiles = options.limitFiles ?? MAX_EMBED_CACHE_FILES;
  }

  /**
   * The preview of the video `href` plays as, or null: previews are off (nothing is read or
   * asked), the address is no listed provider's video, nothing is kept and none could be
   * fetched, or what was kept fails its checks.
   */
  async view(href: unknown, allowed: boolean): Promise<EmbedPreviewView | null> {
    if (!allowed) return null;
    const embed = readEmbed(href);
    if (embed === undefined) return null;
    const video = embed.provider === "loom" ? embed.id.toLowerCase() : embed.id;
    const file = await this.#file(embed.provider, video);
    return file === null ? null : viewOf(file);
  }

  async #file(provider: EmbedProvider, video: string): Promise<EmbedFile | null> {
    const kept = await this.#kept(provider, video);
    if (kept !== null && this.#now() - kept.fetchedAt < EMBED_FRESH_MS) return kept;
    const key = embedFileName(provider, video);
    if (!this.#source.available || this.#recentlyFailed(key)) return kept;
    let flying = this.#flying.get(key);
    if (flying === undefined) {
      flying = this.#fetched(provider, video, key).finally(() => this.#flying.delete(key));
      this.#flying.set(key, flying);
    }
    return (await flying) ?? kept;
  }

  async #kept(provider: EmbedProvider, video: string): Promise<EmbedFile | null> {
    try {
      const bytes = await this.#store.read(embedFileName(provider, video));
      return bytes === null ? null : decodeEmbedFile(provider, video, bytes);
    } catch (error) {
      // An id that names no file has none kept; a store that cannot be read is logged too.
      if (!(error instanceof ArgumentError)) logFailure(error);
      return null;
    }
  }

  #recentlyFailed(key: string): boolean {
    const at = this.#failed.get(key);
    return at !== undefined && this.#now() - at < EMBED_RETRY_MS;
  }

  async #fetched(provider: EmbedProvider, video: string, key: string): Promise<EmbedFile | null> {
    if (this.#waiting.length >= EMBED_QUEUE) return null;
    await this.#turn();
    try {
      const file = this.#read(provider, video, await this.#ask(provider, video));
      if (file === null) return this.#fail(key);
      await this.#keep(key, file);
      return file;
    } catch (error) {
      // The preview is tried again after EMBED_RETRY_MS; why it failed is logged.
      logFailure(error);
      return this.#fail(key);
    } finally {
      this.#running -= 1;
      this.#waiting.shift()?.();
    }
  }

  async #ask(provider: EmbedProvider, video: string): Promise<unknown> {
    return await this.#source.fetch(provider, video, EMBED_PREVIEW_ASK_TIMEOUT_MS);
  }

  async #turn(): Promise<void> {
    if (this.#running >= EMBED_FETCHES) {
      await new Promise<void>((resolve) => this.#waiting.push(resolve));
    }
    this.#running += 1;
  }

  #fail(key: string): null {
    if (this.#failed.size >= MAX_FAILURES) this.#failed.clear();
    this.#failed.set(key, this.#now());
    return null;
  }

  /**
   * What the worker sent as a file, or null when any of it fails a check: the shape, the title
   * as plain text, the picture's bytes against its type and size.
   */
  #read(provider: EmbedProvider, video: string, reply: unknown): EmbedFile | null {
    const read = check(FETCHED, reply);
    if (!read.ok) return null;
    const title = plainPreviewText(read.value.title);
    let picture: EmbedFile["picture"] = null;
    const sent = read.value.picture;
    if (sent !== null) {
      try {
        const bytes = decodeBase64(sent.data);
        const checked = checkedPicture(bytes, sent.type);
        const same = checked !== null && checked.width === sent.width &&
          checked.height === sent.height;
        picture = same ? checked : null;
      } catch (error) {
        // A thumbnail that does not decode leaves the title, and is logged.
        logFailure(error);
        picture = null;
      }
    }
    if (title === "" && picture === null) return null;
    return { provider, video, title, fetchedAt: this.#now(), picture };
  }

  async #keep(key: string, file: EmbedFile): Promise<void> {
    try {
      await this.#store.write(key, encodeEmbedFile(file));
      this.#writes += 1;
      if (this.#writes % EMBED_SWEEP_EVERY === 1) {
        await this.#store.sweep(this.#limitBytes, this.#limitFiles);
      }
    } catch (error) {
      // A full disk or a folder that cannot be written: the preview is still answered, only not
      // kept, and the file kept before stays whole. The failure is logged.
      logFailure(error);
    }
  }
}
