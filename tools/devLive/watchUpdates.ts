/**
 * @module
 * Connects the page source and the build status file to the live channel: a new bundle is a
 * `reload`, a style-only change is a `css` message with the new styles, and the watcher's status
 * file is an `error` while a build fails and a `clear` when it works again.
 */
import { dirname } from "@std/path";
import { loggedFallback } from "@notorious/validation/errorReports";
import { PageSource } from "../../apps/desktop/ui/pageSource.ts";
import { readBuildStatus } from "./events.ts";
import { type HotPatches, watchHot } from "./hotChannel.ts";
import { type LiveChannel } from "./liveChannel.ts";
import { STATUS_FILE, STATUS_PATH } from "./status.ts";

/**
 * How long changes to the status file are collected before it is read once.
 */
export const STATUS_SETTLE_MS = 40;

/**
 * The text of the page's one style element, or null when the page has none.
 */
export function stylesOf(html: string): string | null {
  const start = html.indexOf("<style>\n");
  const end = html.indexOf("\n</style>", start);
  return start === -1 || end === -1 ? null : html.slice(start + "<style>\n".length, end);
}

/**
 * Pushes what changes to `channel`. With `hot`, the patches the build watcher writes are pushed too
 * (ADR-0641). Answers a function that stops it.
 */
export function watchLiveUpdates(
  source: Pick<PageSource, "onChange" | "onStyleChange">,
  channel: LiveChannel,
  statusPath: string = STATUS_PATH,
  hot?: { readonly path: string; readonly patches: HotPatches },
): () => void {
  const stopChange = source.onChange((page) =>
    channel.publish({
      kind: "reload",
      build: page.build,
      // A tab that swapped the patches in has what the build holds and does not reload.
      ...(hot !== undefined && hot.patches.takeCovered() ? { covered: true } : {}),
    })
  );
  const stopHot = hot === undefined ? () => {} : watchHot(hot.path, channel, hot.patches);
  const stopStyle = source.onStyleChange((page) => {
    const css = stylesOf(page.html);
    if (css !== null) channel.publish({ kind: "css", css });
  });
  const stopStatus = watchStatus(statusPath, channel);
  return () => {
    stopChange();
    stopHot();
    stopStyle();
    stopStatus();
  };
}

/**
 * Watches the status file and publishes each new state once. A status that does not read is
 * ignored, as a half written one is, and the next write replaces it.
 */
export function watchStatus(statusPath: string, channel: LiveChannel): () => void {
  let watcher: Deno.FsWatcher;
  try {
    watcher = Deno.watchFs(dirname(statusPath), { recursive: false });
  } catch (error) {
    loggedFallback(error, undefined, "shell", Deno.errors.NotFound);
    return () => {};
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = "";
  const publish = async () => {
    try {
      const status = readBuildStatus(await Deno.readTextFile(statusPath));
      if (status === null) return;
      const key = `${status.state}:${status.at}`;
      if (key === last) return;
      last = key;
      if (status.state === "error") channel.publish({ kind: "error", message: status.message });
      else if (status.state === "building") channel.publish({ kind: "building" });
      else channel.publish({ kind: "clear" });
    } catch (error) {
      loggedFallback(error, undefined, "shell", Deno.errors.NotFound);
    }
  };
  void (async () => {
    try {
      for await (const event of watcher) {
        if (!event.paths.some((path) => path.endsWith(STATUS_FILE))) continue;
        clearTimeout(timer);
        timer = setTimeout(() => void publish(), STATUS_SETTLE_MS);
      }
    } catch (error) {
      // The watcher was closed or its folder went away: the page keeps running without pushes.
      loggedFallback(error, undefined, "shell", Deno.errors.BadResource);
    }
  })();
  return () => {
    clearTimeout(timer);
    watcher.close();
  };
}
