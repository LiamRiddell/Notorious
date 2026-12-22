/**
 * @module
 * The web page previews this device keeps (ADR-0433 §9 and §10): a link's title, description,
 * site and picture, fetched once through the shell host's fenced link preview worker and kept in
 * this device's `linkPreviews` folder in the app data folder, keyed by the link's address, and
 * reused on every later view, offline included, with no fetch again. Never in a vault, never
 * synced, never read by an agent: the text a block stores is its own and wins on the page.
 *
 * The rules, each tested by name:
 * - **Off means no request ever.** With Link previews off nothing is read or fetched.
 * - **Only the viewer's own links fetch.** `cached` never fetches; `auto` fetches once for a link
 *   the person on this device added, when nothing is kept or what is kept is a week old; `refresh`
 *   fetches because the person asked (security review M3). A command an agent runs never reads
 *   this: `app.link.preview` is the window's own.
 * - **A refresh never blanks a card.** A fetch that fails answers what was kept.
 * - **Nothing is trusted twice.** The host's answer is read through a schema, its text made plain
 *   again and its picture's bytes checked against their type again; a kept file is read the same
 *   way, and one that fails is removed and reads as none.
 * - **Bounded.** At most `LINK_PREVIEW_CACHE_BYTES` (200 MB), least recently used first; a link
 *   that failed is not asked for again for ten minutes; one fetch per address at a time.
 * - **Crash-safe.** A file is written beside the old one and moved over it.
 */
import { join } from "@std/path";
import { decodeBase64 } from "@std/encoding";
import { check, nullable, number, object, ownField, text } from "@notorious/validation";
import { logFailure, loggedFallback } from "@notorious/validation/errorReports";
import { ArgumentError } from "@notorious/validation/errors";
import { EMBED_PICTURE, MAX_EMBED_PICTURE_BYTES, plainPreviewText } from "@notorious/protocol";
import {
  LINK_PREVIEW_CACHE_BYTES,
  LINK_PREVIEW_FRESH_MS,
  type LinkPreviewMode,
  type LinkPreviewView,
  MAX_PREVIEW_DESCRIPTION,
  MAX_PREVIEW_SITE,
  MAX_PREVIEW_TITLE,
  previewTarget,
  readPreviewMode,
} from "@notorious/protocol/linkPreview";
import { checkedPicture } from "./embedPreviewFetch.ts";
import { readPreferences } from "./preferences.ts";
import type { AppState } from "@notorious/vault";

/**
 * How long a link that failed is not asked for again, in milliseconds.
 */
export const LINK_PREVIEW_RETRY_MS = 10 * 60_000;

/**
 * The largest file a kept preview may be: its picture as base64 and its text, with room.
 */
export const MAX_LINK_FILE_BYTES = Math.ceil(MAX_EMBED_PICTURE_BYTES * 4 / 3) + 16 * 1024;

/**
 * Where kept previews are read and written: by file name, the least recently used swept past a
 * size, and all of them let go when the person clears them.
 */
export interface LinkPreviewStore {
  read(name: string): Promise<Uint8Array | null>;
  write(name: string, bytes: Uint8Array): Promise<void>;
  remove(name: string): Promise<void>;
  /**
   * Removes the least recently used files until the rest fit in `limitBytes`; answers how many.
   */
  sweep(limitBytes: number): Promise<number>;
  /**
   * Removes every kept preview; answers how many.
   */
  clear(): Promise<number>;
}

/**
 * A kept preview's file name: the SHA-256 of its address, so no address is ever a path.
 */
export async function linkFileName(href: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(href));
  return `${
    Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
  }.link`;
}

/**
 * A kept preview file's shape: its address, so a file can be told from another's, and its view.
 */
const LINK_FILE = object({
  href: text({ max: 2_048 }),
  title: text({ max: MAX_PREVIEW_TITLE }),
  description: text({ max: MAX_PREVIEW_DESCRIPTION }),
  site: text({ max: MAX_PREVIEW_SITE }),
  picture: nullable(EMBED_PICTURE),
  fetched: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
});

/**
 * A kept preview as bytes.
 */
export function encodeLinkFile(href: string, view: LinkPreviewView): Uint8Array {
  return new TextEncoder().encode(JSON.stringify({ href, ...view }));
}

/**
 * A kept preview read back, or null when it is not one for `href`: not JSON, not its shape, for
 * another address, or a picture whose bytes are not the format it says.
 */
export function decodeLinkFile(bytes: Uint8Array, href: string): LinkPreviewView | null {
  if (bytes.length > MAX_LINK_FILE_BYTES) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (error) {
    // A file that is not text or not JSON is no preview; only those two failures are expected.
    if (error instanceof SyntaxError || error instanceof TypeError) return null;
    throw error;
  }
  const read = check(LINK_FILE, raw, "linkPreview");
  if (!read.ok || read.value.href !== href) return null;
  const { href: _href, ...view } = read.value;
  return checkedView(view);
}

/**
 * A view whose text is plain and whose picture's bytes are the format it says, or null.
 */
function checkedView(view: LinkPreviewView): LinkPreviewView | null {
  const picture = view.picture;
  if (picture !== null) {
    const bytes = decodeBase64(picture.data);
    const checked = checkedPicture(bytes, picture.type);
    if (checked === null || checked.type === "image/gif") return null;
  }
  return {
    title: plainPreviewText(view.title, MAX_PREVIEW_TITLE),
    description: plainPreviewText(view.description, MAX_PREVIEW_DESCRIPTION),
    site: plainPreviewText(view.site, MAX_PREVIEW_SITE),
    picture,
    fetched: view.fetched,
  };
}

/**
 * The previews kept in a folder of the app data folder, one file each.
 */
export class FolderLinkStore implements LinkPreviewStore {
  readonly #folder: string;

  constructor(folder: string) {
    this.#folder = folder;
  }

  async read(name: string): Promise<Uint8Array | null> {
    const path = this.#path(name);
    try {
      const status = await Deno.lstat(path);
      // A link, a folder or a file too large to be a preview is never read into memory.
      if (!status.isFile || status.size > MAX_LINK_FILE_BYTES) return null;
      const bytes = await Deno.readFile(path);
      // Read is used: its time moves it to the back of the sweep.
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

  async remove(name: string): Promise<void> {
    await Deno.remove(this.#path(name))
      .catch((error) => loggedFallback(error, undefined, "core", Deno.errors.NotFound));
  }

  async sweep(limitBytes: number): Promise<number> {
    const files = await this.#files();
    let total = files.reduce((sum, file) => sum + file.size, 0);
    if (total <= limitBytes) return 0;
    // Over the limit: the least recently used go first, down to 80% of it.
    files.sort((first, second) => first.used - second.used);
    let removed = 0;
    for (const file of files) {
      if (total <= limitBytes * 0.8) break;
      if (await this.#removePath(file.path)) {
        total -= file.size;
        removed += 1;
      }
    }
    return removed;
  }

  async clear(): Promise<number> {
    let removed = 0;
    for (const file of await this.#files()) if (await this.#removePath(file.path)) removed += 1;
    return removed;
  }

  /**
   * The kept files with their sizes and when each was last used.
   */
  async #files(): Promise<{ path: string; size: number; used: number }[]> {
    const files: { path: string; size: number; used: number }[] = [];
    try {
      for await (const entry of Deno.readDir(this.#folder)) {
        if (!entry.isFile || !/^[0-9a-f]{64}\.link$/.test(entry.name)) continue;
        const path = join(this.#folder, entry.name);
        const status = await Deno.lstat(path)
          .catch((error) => loggedFallback(error, null, "core", Deno.errors.NotFound));
        if (status !== null) {
          files.push({ path, size: status.size, used: status.mtime?.getTime() ?? 0 });
        }
      }
    } catch (error) {
      // No folder yet holds no previews; a folder that cannot be read is logged as well.
      if (!(error instanceof Deno.errors.NotFound)) logFailure(error);
    }
    return files;
  }

  /**
   * Removes one file; false when it was already gone or could not be.
   */
  async #removePath(path: string): Promise<boolean> {
    try {
      await Deno.remove(path);
      return true;
    } catch (error) {
      // A file already gone was not removed by this; any other failure is logged.
      if (!(error instanceof Deno.errors.NotFound)) logFailure(error);
      return false;
    }
  }

  /**
   * A file's path, only for a name that is a kept preview's.
   */
  #path(name: string): string {
    if (!/^[0-9a-f]{64}\.link$/.test(name)) {
      throw new ArgumentError({
        message: "that is not a preview file name",
        context: { argument: "name" },
      });
    }
    return join(this.#folder, name);
  }
}

/**
 * The previews kept in memory, least recently used first: for tests and a device with no data
 * folder.
 */
export class MemoryLinkStore implements LinkPreviewStore {
  readonly files = new Map<string, Uint8Array>();

  read(name: string): Promise<Uint8Array | null> {
    const bytes = this.files.get(name);
    if (bytes === undefined) return Promise.resolve(null);
    // Read is used: it moves to the back of the order.
    this.files.delete(name);
    this.files.set(name, bytes);
    return Promise.resolve(bytes.slice());
  }

  write(name: string, bytes: Uint8Array): Promise<void> {
    this.files.delete(name);
    this.files.set(name, bytes.slice());
    return Promise.resolve();
  }

  remove(name: string): Promise<void> {
    this.files.delete(name);
    return Promise.resolve();
  }

  sweep(limitBytes: number): Promise<number> {
    let total = 0;
    for (const bytes of this.files.values()) total += bytes.length;
    if (total <= limitBytes) return Promise.resolve(0);
    let removed = 0;
    for (const [name, bytes] of this.files) {
      if (total <= limitBytes * 0.8) break;
      this.files.delete(name);
      total -= bytes.length;
      removed += 1;
    }
    return Promise.resolve(removed);
  }

  clear(): Promise<number> {
    const count = this.files.size;
    this.files.clear();
    return Promise.resolve(count);
  }
}

/**
 * Where a page's preview is fetched from: the shell host's fenced worker, unread.
 */
export interface LinkPreviewSource {
  readonly available: boolean;
  fetch(href: string): Promise<unknown>;
}

/**
 * A source that fetches nothing: a host with no network grant, or a test.
 */
export const NO_LINK_PREVIEW_SOURCE: LinkPreviewSource = {
  available: false,
  fetch: () => Promise.resolve(null),
};

/**
 * What the keeper needs: where previews are kept, where they are fetched from, the clock, and the
 * cache's room in bytes.
 */
export interface LinkPreviewsOptions {
  readonly store: LinkPreviewStore;
  readonly source: LinkPreviewSource;
  readonly now?: () => number;
  readonly limitBytes?: number;
}

/**
 * The previews this device keeps, read and fetched as the rules above say.
 */
export class LinkPreviews {
  readonly #store: LinkPreviewStore;
  readonly #source: LinkPreviewSource;
  readonly #now: () => number;
  readonly #limit: number;
  readonly #fetching = new Map<string, Promise<LinkPreviewView | null>>();
  readonly #failed = new Map<string, number>();

  constructor(options: LinkPreviewsOptions) {
    this.#store = options.store;
    this.#source = options.source;
    this.#now = options.now ?? Date.now;
    this.#limit = options.limitBytes ?? LINK_PREVIEW_CACHE_BYTES;
  }

  /**
   * The preview of `href` in `mode`, with Link previews `allowed`: null while it is off, for an
   * address that may not be previewed, or for none kept and none fetched. A kept preview is
   * answered as it is in `cached`, and while it is fresh in `auto`; otherwise it is fetched, and a
   * fetch that fails answers what was kept.
   */
  async view(
    href: unknown,
    mode: LinkPreviewMode,
    allowed: boolean,
  ): Promise<LinkPreviewView | null> {
    if (!allowed) return null;
    const target = previewTarget(href);
    if (target === null) return null;
    const key = target.href;
    const kept = await this.#kept(key);
    if (mode === "cached") return kept;
    const fresh = kept !== null && this.#now() - kept.fetched < LINK_PREVIEW_FRESH_MS;
    if (mode === "auto" && fresh) return kept;
    if (mode === "auto" && this.#recentlyFailed(key)) return kept;
    return (await this.#fetch(key)) ?? kept;
  }

  /**
   * Lets every kept preview go, for Clear link previews in Settings; answers how many.
   */
  async clear(): Promise<number> {
    this.#failed.clear();
    return await this.#store.clear();
  }

  /**
   * The kept preview of `key`, or null; a file that fails to read is removed.
   */
  async #kept(key: string): Promise<LinkPreviewView | null> {
    const name = await linkFileName(key);
    const bytes = await this.#store.read(name);
    if (bytes === null) return null;
    const view = decodeLinkFile(bytes, key);
    // A damaged or forged file is let go, so it is fetched again rather than read again.
    if (view === null) await this.#store.remove(name);
    return view;
  }

  /**
   * One fetch of `key` at a time, its answer kept.
   */
  #fetch(key: string): Promise<LinkPreviewView | null> {
    const running = this.#fetching.get(key);
    if (running !== undefined) return running;
    const fetched = this.#fetched(key).finally(() => this.#fetching.delete(key));
    this.#fetching.set(key, fetched);
    return fetched;
  }

  /**
   * Asks the source for `key`, reads its answer again, and keeps it; null when it failed.
   */
  async #fetched(key: string): Promise<LinkPreviewView | null> {
    if (!this.#source.available) return null;
    let reply: unknown;
    try {
      reply = await this.#source.fetch(key);
    } catch (error) {
      // A page that could not be fetched is asked for again only after a while.
      logFailure(error);
      this.#failed.set(key, this.#now());
      return null;
    }
    const view = readReply(reply, key, this.#now());
    if (view === null) {
      this.#failed.set(key, this.#now());
      return null;
    }
    this.#failed.delete(key);
    await this.#store.write(await linkFileName(key), encodeLinkFile(key, view));
    await this.#store.sweep(this.#limit);
    return view;
  }

  /**
   * Whether `key` failed within `LINK_PREVIEW_RETRY_MS`.
   */
  #recentlyFailed(key: string): boolean {
    const at = this.#failed.get(key);
    return at !== undefined && this.#now() - at < LINK_PREVIEW_RETRY_MS;
  }
}

/**
 * The host's answer for `href` read as a preview again, or null: its text made plain, its site
 * the address's host, its picture's bytes checked.
 */
export function readReply(reply: unknown, href: string, now: number): LinkPreviewView | null {
  const read = check(
    object({
      title: text({ max: MAX_PREVIEW_TITLE * 8 }),
      description: text({ max: MAX_PREVIEW_DESCRIPTION * 8 }),
      picture: nullable(EMBED_PICTURE),
    }),
    reply,
    "linkPreview",
  );
  if (!read.ok) return null;
  const site = previewTarget(href)?.hostname ?? "";
  const view = checkedView({ ...read.value, site, fetched: now });
  // A picture that is not what it says drops the picture, never the page's words.
  return view ?? checkedView({ ...read.value, site, picture: null, fetched: now });
}

/**
 * The link preview source a video preview source carries, the host's same channel: its pages'
 * fetch while it is available, else none.
 */
export function linkSourceOf(source: {
  readonly available: boolean;
  fetchPage?(href: string): Promise<unknown>;
}): LinkPreviewSource {
  const fetchPage = source.fetchPage;
  if (!source.available || fetchPage === undefined) return NO_LINK_PREVIEW_SOURCE;
  return { available: true, fetch: (href) => fetchPage.call(source, href) };
}

/**
 * Where the core's link preview keeper keeps its files and fetches from; a folder of null keeps
 * them in memory.
 */
export interface LinkPreviewsPart {
  readonly source: LinkPreviewSource;
  readonly folder: string | null;
}

/**
 * The keeper for a core's part, in memory with no folder and fetching nothing with no source.
 */
export function linkPreviewsFrom(part: LinkPreviewsPart | undefined): LinkPreviews {
  return new LinkPreviews({
    store: part?.folder === undefined || part.folder === null
      ? new MemoryLinkStore()
      : new FolderLinkStore(part.folder),
    source: part?.source ?? NO_LINK_PREVIEW_SOURCE,
  });
}

/**
 * What `app.link.preview` and `app.link.preview.clear` answer.
 */
export type LinkPreviewAnswer =
  | { readonly preview: LinkPreviewView | null }
  | { readonly cleared: number };

/**
 * Runs `app.link.preview` (the preview of `href` in `mode`, only while Link previews is on) or
 * `app.link.preview.clear` (every kept preview let go, for Settings, Storage).
 */
export async function linkPreviewCall(
  command: "app.link.preview" | "app.link.preview.clear",
  input: unknown,
  keeper: LinkPreviews,
  appState: AppState,
): Promise<LinkPreviewAnswer> {
  if (command === "app.link.preview.clear") return { cleared: await keeper.clear() };
  const href = ownField(input, "href");
  const mode = readPreviewMode(ownField(input, "mode"));
  const on = (await readPreferences(appState)).linkPreviews === "on";
  return { preview: await keeper.view(href, mode, on) };
}
