/**
 * @module
 * The page the core serves to its windows, and its build (ADR-0047). A build is the hash of
 * the page's two scripts, so a page knows which build it runs, and the core knows which it
 * serves. The second script (ADR-0167) is not in the page: the source holds its text for the
 * bound function that hands it to a page, and the page checks it against the hash its head names.
 * In development the bundle is rebuilt while the app runs; `watch()` then waits for
 * `deno task bundle` to write its ready marker, reads the new bundle, and tells its listeners,
 * which hand the new page to every window and tell each page its build is out of date.
 *
 * ```mermaid
 * flowchart LR
 *   Bundle[deno task bundle] -->|page.js, page.css, then page.ready| Folder[generated folder]
 *   Folder -->|watch| Source[PageSource]
 *   Source -->|new page| Windows[Each window's next load]
 *   Source -->|app.build| Page[The page, which reloads]
 * ```
 */
import { dirname, fromFileUrl, isAbsolute, join, normalize, toFileUrl } from "@std/path";
import {
  appPage,
  PAGE_FILE_NAMES,
  PAGE_READY_URL,
  type PageAssets,
  pageBuild,
  readPageAssets,
  readPageAssetsIn,
} from "./appPage.ts";
import { UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";

/**
 * The longest folder path the watch variable may name.
 */
const MAX_WATCHED_PATH = 4_096;

/**
 * The folder `deno task dev` names in the watch variable, where it writes each new bundle, or
 * null when the value is not an absolute path to a folder that exists. A build carries its own
 * copy of the bundle, which never changes while it runs, so the app reads and watches the
 * folder on disk instead.
 */
export function watchedPageFolder(value: string | undefined): string | null {
  if (value === undefined || value.length === 0 || value.length > MAX_WATCHED_PATH) return null;
  if (value.includes("\0") || !isAbsolute(value)) return null;
  const folder = normalize(value);
  try {
    return Deno.statSync(folder).isDirectory ? folder : null;
  } catch (error) {
    // Missing, or not allowed to be read: there is nothing to watch. Any other failure is
    // logged, and leaves nothing to watch too.
    if (!isGone(error)) logError(UnexpectedError.from(error, "shell"));
    return null;
  }
}

/**
 * True for what the file system throws for a file or folder that is not there or may not be
 * read: the failures a page folder that went away, or one caught half written, gives.
 */
export function isGone(error: unknown): boolean {
  return error instanceof Deno.errors.NotFound || error instanceof Deno.errors.PermissionDenied;
}

/**
 * Opens the page source: the bundle the build carries, or, given the folder `deno task dev`
 * bundles into, that folder's bundle, watched for each new one. Answers whether it watches.
 */
export async function openPageSource(
  folder: string | null,
): Promise<{ readonly source: PageSource; readonly watching: boolean }> {
  if (folder === null) return { source: await PageSource.open(), watching: false };
  // A watched folder is `deno task dev`'s: its page is a development page (ADR-0314).
  const source = await PageSource.open({
    read: () => readPageAssetsIn(folder),
    make: (assets) => appPage(assets, {}),
  });
  const watching = source.watch(toFileUrl(join(folder, PAGE_FILE_NAMES.ready)));
  return { source, watching };
}

/**
 * A page as served: its HTML, the build of its scripts, and the text of the second script that
 * the page asks the core for.
 */
export interface ServedPage {
  readonly html: string;
  readonly build: string;
  readonly second: string;
  /**
   * The text of the CJK fonts' manifest the page names by hash, or null where the build carries
   * none (ADR-0261).
   */
  readonly fonts: string | null;
  /**
   * The text of the block faces' manifest the page names by hash, or null where the build carries
   * none (ADR-0263).
   */
  readonly faces: string | null;
}

/**
 * How long the watcher waits after the ready marker last changed before it reads the bundle,
 * so a burst of writes is read once.
 */
export const WATCH_SETTLE_MS = 300;

/**
 * The timer a page source settles its reads with. Production uses the platform's; a test hands in
 * one it fires by hand, so what it proves about a burst never depends on how fast the machine is.
 */
export interface SettleTimers {
  /**
   * Calls `callback` after `milliseconds`; answers a handle for `clear`.
   */
  set(callback: () => void, milliseconds: number): unknown;
  /**
   * Cancels a call `set` made; a handle that already fired is ignored.
   */
  clear(handle: unknown): void;
}

/**
 * The platform's timers. A handle is a number of ours, so a value that is not one this made is
 * ignored by `clear`, whatever else is passed.
 */
export const PLATFORM_TIMERS: SettleTimers = (() => {
  const live = new Map<number, ReturnType<typeof setTimeout>>();
  let issued = 0;
  return {
    set: (callback, milliseconds) => {
      const handle = ++issued;
      live.set(
        handle,
        setTimeout(() => {
          live.delete(handle);
          callback();
        }, milliseconds),
      );
      return handle;
    },
    clear: (handle) => {
      if (typeof handle !== "number") return;
      const timer = live.get(handle);
      if (timer === undefined) return;
      live.delete(handle);
      clearTimeout(timer);
    },
  };
})();

/**
 * Where a page source reads its bundle and how it builds the page around it.
 */
export interface PageSourceOptions {
  /**
   * Reads the bundle: the app's generated script and style sheet unless a test gives another.
   */
  readonly read?: () => Promise<PageAssets>;
  /**
   * Builds the page's HTML around the bundle: the desktop page unless a development server
   * adds its own script.
   */
  readonly make?: (assets: PageAssets) => Promise<string>;
}

/**
 * Builds the served page for a bundle.
 */
async function servedPage(
  assets: PageAssets,
  make: (assets: PageAssets) => Promise<string>,
): Promise<ServedPage> {
  return {
    html: await make(assets),
    build: await pageBuild(assets),
    second: assets.second,
    fonts: assets.fonts ?? null,
    faces: assets.faces ?? null,
  };
}

/**
 * The page the core serves now, read again whenever the bundle is rebuilt.
 */
export class PageSource {
  #page: ServedPage;
  readonly #read: () => Promise<PageAssets>;
  readonly #make: (assets: PageAssets) => Promise<string>;
  readonly #listeners = new Set<(page: ServedPage) => void>();
  readonly #styleListeners = new Set<(page: ServedPage) => void>();
  #refreshing: Promise<boolean> = Promise.resolve(false);
  #watcher: Deno.FsWatcher | null = null;
  #timer: unknown = undefined;
  #timers: SettleTimers = PLATFORM_TIMERS;

  private constructor(
    page: ServedPage,
    read: () => Promise<PageAssets>,
    make: (assets: PageAssets) => Promise<string>,
  ) {
    this.#page = page;
    this.#read = read;
    this.#make = make;
  }

  /**
   * Reads the bundle and builds the page, failing as `readPageAssets` does when there is none.
   */
  static async open(options: PageSourceOptions = {}): Promise<PageSource> {
    const read = options.read ?? readPageAssets;
    const make = options.make ?? ((assets: PageAssets) => appPage(assets));
    return new PageSource(await servedPage(await read(), make), read, make);
  }

  /**
   * The page's HTML, for a window opening now.
   */
  get html(): string {
    return this.#page.html;
  }

  /**
   * The text of the second script of the page served now.
   */
  get second(): string {
    return this.#page.second;
  }

  /**
   * The text of the CJK fonts' manifest of the page served now, or null where there is none.
   */
  get fonts(): string | null {
    return this.#page.fonts;
  }

  /**
   * The text of the block faces' manifest of the page served now, or null where there is none.
   */
  get faces(): string | null {
    return this.#page.faces;
  }

  /**
   * The build of the page served now.
   */
  get build(): string {
    return this.#page.build;
  }

  /**
   * Calls `listener` with each new page; answers a function that stops it.
   */
  onChange(listener: (page: ServedPage) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * Calls `listener` when the page's text changed but its scripts did not (a style change), so a
   * development server can swap the styles in open tabs without reloading them. The desktop app
   * never listens. Answers a function that stops it.
   */
  onStyleChange(listener: (page: ServedPage) => void): () => void {
    this.#styleListeners.add(listener);
    return () => this.#styleListeners.delete(listener);
  }

  /**
   * Reads the bundle again and, when its build changed, serves the new page and tells every
   * listener. Answers whether it changed. A bundle that cannot be read (removed, or caught half
   * written) leaves the page served now in place. Refreshes run one at a time.
   */
  refresh(): Promise<boolean> {
    this.#refreshing = this.#refreshing.then(() => this.#readAgain());
    return this.#refreshing;
  }

  async #readAgain(): Promise<boolean> {
    let next: ServedPage;
    try {
      next = await servedPage(await this.#read(), this.#make);
    } catch (error) {
      // A bundle removed or caught half written leaves the page served now in place; why it did
      // not read is logged unless it was not there.
      if (!isGone(error)) logError(UnexpectedError.from(error, "shell"));
      return false;
    }
    if (next.build === this.#page.build) {
      // Same scripts: only the styles can differ. The page served is kept current, and the
      // style listeners (the development server's) hear of it; nothing reloads.
      if (next.html === this.#page.html) return false;
      this.#page = next;
      for (const listener of [...this.#styleListeners]) listener(next);
      return false;
    }
    this.#page = next;
    for (const listener of [...this.#listeners]) listener(next);
    return true;
  }

  /**
   * Watches for `deno task bundle` to finish (its ready marker changing) and refreshes once
   * the writes settle. Answers whether it watches: a folder that cannot be watched (missing,
   * or inside a build's own files) leaves the page served now in place. Watching twice
   * changes nothing. `timers` is the clock the settle time runs on: the platform's, unless a
   * test fires it by hand.
   */
  watch(
    ready: URL = PAGE_READY_URL,
    settleMs: number = WATCH_SETTLE_MS,
    timers: SettleTimers = PLATFORM_TIMERS,
  ): boolean {
    if (this.#watcher !== null) return true;
    const marker = fromFileUrl(ready);
    let watcher: Deno.FsWatcher;
    try {
      watcher = Deno.watchFs(dirname(marker), { recursive: false });
    } catch (error) {
      // A folder that is not there cannot be watched; any other refusal is logged.
      if (!isGone(error)) logError(UnexpectedError.from(error, "shell"));
      return false;
    }
    this.#watcher = watcher;
    this.#timers = timers;
    void (async () => {
      try {
        for await (const event of watcher) {
          // Only the marker counts: the script and the style sheet are written before it.
          if (!event.paths.some((path) => join(path) === join(marker))) continue;
          this.#timers.clear(this.#timer);
          this.#timer = this.#timers.set(() => void this.refresh(), settleMs);
        }
      } catch (error) {
        // The watcher was closed, or its folder went away: the page served now stays. Anything
        // else that ended the watch is logged.
        if (!isGone(error) && !(error instanceof Deno.errors.BadResource)) {
          logError(UnexpectedError.from(error, "shell"));
        }
      }
    })();
    return true;
  }

  /**
   * Stops watching and waits for a refresh under way.
   */
  async close(): Promise<void> {
    this.#timers.clear(this.#timer);
    this.#watcher?.close();
    this.#watcher = null;
    this.#listeners.clear();
    this.#styleListeners.clear();
    await this.#refreshing;
  }
}
