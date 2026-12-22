/**
 * @module
 * The development server's side of hot apply (ADR-0641, docs/architecture/dev-feedback.md, Hot
 * apply). The build watcher writes one entry to the hot file for each settled burst of saves; this
 * keeps the patch to serve, tells every tab, and remembers whether the next build is already held
 * by a patch, so the reload that build would cause can be skipped by the tabs that applied it.
 */
import { dirname } from "@std/path";
import { loggedFallback } from "@notorious/validation/errorReports";
import { HOT_FILE, type HotEntry, readHotEntry } from "./hotEvents.ts";
import { type LiveChannel } from "./liveChannel.ts";

/**
 * The most patches kept to serve; a tab that applies them does so as they arrive.
 */
export const MAX_KEPT_PATCHES = 16;

/**
 * How long changes to the hot file are collected before it is read once.
 */
export const HOT_SETTLE_MS = 5;

/**
 * Where a patch is served; the page's policy allows scripts from this path alone.
 */
export const HOT_ROUTE = "/dev/hot/";

/**
 * The path a patch with `id` is served at.
 */
export function patchPath(id: number): string {
  return `${HOT_ROUTE}${id}.js`;
}

/**
 * The patches the server holds, and whether a patch holds what the next build holds.
 */
export class HotPatches {
  readonly #kept = new Map<number, string>();
  #entries = 0;
  #allCover = true;

  /**
   * The code of the patch with `id`, or undefined when it is not (or no longer) kept.
   */
  get(id: number): string | undefined {
    return this.#kept.get(id);
  }

  /**
   * Takes one entry: keeps its patch and answers the message every tab is sent.
   */
  accept(entry: HotEntry): { kind: "hot"; file?: string; patch?: string; message?: string } {
    // Every entry since the last build was announced counts: one that cannot be applied means the
    // build holds something no patch does, so the tabs reload for it.
    this.#entries += 1;
    this.#allCover &&= entry.covers;
    if (!entry.covers || entry.code === undefined || entry.file === undefined) {
      return { kind: "hot", message: entry.message ?? "the change could not be applied in place" };
    }
    this.#kept.set(entry.id, entry.code);
    for (const old of [...this.#kept.keys()].slice(0, -MAX_KEPT_PATCHES)) this.#kept.delete(old);
    return { kind: "hot", file: entry.file, patch: patchPath(entry.id) };
  }

  /**
   * Whether the build about to be announced is covered by patches: at least one entry came since
   * the last build and every one of them is a patch. Taking clears the count, so a change that
   * is not a patch always reloads, and one build is covered once.
   */
  takeCovered(): boolean {
    const covered = this.#entries > 0 && this.#allCover;
    this.#entries = 0;
    this.#allCover = true;
    return covered;
  }
}

/**
 * Watches the hot file and tells `channel` of each new entry once. An entry that does not read is
 * ignored, as a half written one is, and the next write replaces it.
 */
export function watchHot(hotPath: string, channel: LiveChannel, patches: HotPatches): () => void {
  let watcher: Deno.FsWatcher;
  try {
    watcher = Deno.watchFs(dirname(hotPath), { recursive: false });
  } catch (error) {
    loggedFallback(error, undefined, "shell", Deno.errors.NotFound);
    return () => {};
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = -1;
  const publish = async () => {
    try {
      const entry = readHotEntry(await Deno.readTextFile(hotPath));
      if (entry === null || entry.id === last) return;
      // Ids run without gaps. A gap is an entry two writes merged into one read, so a patch was
      // missed and this one cannot stand for the build: it is told as a reload.
      const missed = last !== -1 && entry.id !== last + 1;
      last = entry.id;
      channel.publish(patches.accept(
        missed
          ? { version: 1, id: entry.id, covers: false, message: "saves came faster than patches" }
          : entry,
      ));
    } catch (error) {
      loggedFallback(error, undefined, "shell", Deno.errors.NotFound);
    }
  };
  void (async () => {
    try {
      for await (const event of watcher) {
        if (!event.paths.some((path) => path.endsWith(HOT_FILE))) continue;
        clearTimeout(timer);
        timer = setTimeout(() => void publish(), HOT_SETTLE_MS);
      }
    } catch (error) {
      // The watcher was closed or its folder went away: the page keeps running without patches.
      loggedFallback(error, undefined, "shell", Deno.errors.BadResource);
    }
  })();
  return () => {
    clearTimeout(timer);
    watcher.close();
  };
}
