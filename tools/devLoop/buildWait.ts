/**
 * @module
 * Waiting for the page's build. After the agent changes a file the page watcher rebuilds, writes
 * its build status file and the open tabs update; the loop reads that file to say when the owner's
 * page shows the change, and to time it. The wait runs beside the checks, never after them, and only
 * for a change the page's build can pick up (ADR-0638).
 */
import { loggedFallback } from "@notorious/validation/errorReports";
import { readBuildStatus } from "../devLive/events.ts";
import { type TouchedFile } from "./snapshot.ts";

/**
 * How long the loop waits for the page to build a change before it reports without it.
 */
export const BUILD_WAIT_MS = 90_000;

/**
 * How often the build status file is read while the loop waits for the page.
 */
export const BUILD_POLL_MS = 300;

/**
 * How a wait for a build ended, and when the build finished (the status file's own clock, in
 * milliseconds since 1970; 0 on a timeout).
 */
export interface BuildReading {
  readonly state: "ok" | "error" | "timeout";
  readonly at: number;
}

/**
 * Waits until the page reports a build finished after `since`, answering its state, or "timeout".
 */
export async function waitForBuild(
  statusPath: string,
  since: number,
  waitMs: number,
  signal: AbortSignal,
): Promise<"ok" | "error" | "timeout"> {
  return (await waitForBuildAt(statusPath, since, waitMs, signal)).state;
}

/**
 * Like `waitForBuild`, and also answers when the build finished, so the loop can time the page
 * update. A missing or unreadable status file is no build yet; a stop ends the wait at once.
 */
export async function waitForBuildAt(
  statusPath: string,
  since: number,
  waitMs: number,
  signal: AbortSignal,
): Promise<BuildReading> {
  const until = Date.now() + waitMs;
  while (Date.now() < until && !signal.aborted) {
    const text = await Deno.readTextFile(statusPath).catch((error: unknown) =>
      loggedFallback(error, "", "process", Deno.errors.NotFound)
    );
    const status = readBuildStatus(text);
    if (status !== null && status.at >= since && status.state !== "building") {
      return { state: status.state, at: status.at };
    }
    await new Promise((done) => setTimeout(done, BUILD_POLL_MS));
  }
  return { state: "timeout", at: 0 };
}

/**
 * The page's build, awaited while the checks run.
 */
export interface BuildWait {
  readonly result: Promise<BuildReading>;
  readonly cancel: () => void;
}

/**
 * The names of the manifests a change to which starts no build.
 */
const MANIFEST = /(^|\/)(package|deno|tsconfig[^/]*|jsr)\.jsonc?$/;

/**
 * True for a file whose change the page's build picks up: source and styles under the packages and
 * the app, never a test, a document, a tool or a manifest (`package.json`, `deno.json`, `tsconfig.json`:
 * the bundler never reads them, so no build follows). A change to any other file waits for no build.
 */
export function affectsPage(path: string): boolean {
  return /^(packages|apps)\//.test(path) && /\.(tsx?|css|json|svg|html)$/.test(path) &&
    !MANIFEST.test(path) &&
    !/\/tests?\//.test(path) && !/\.test\./.test(path);
}

/**
 * Starts waiting for the page to build the change, so the wait overlaps the checks. Null when no
 * file touched can change the page.
 */
export function startBuildWait(
  files: readonly TouchedFile[],
  statusPath: string,
  since: number,
  waitMs: number,
  signal: AbortSignal,
): BuildWait | null {
  if (!files.some((file) => file.change !== "deleted" && affectsPage(file.path))) return null;
  const canceled = new AbortController();
  const result = waitForBuildAt(
    statusPath,
    since,
    waitMs,
    AbortSignal.any([signal, canceled.signal]),
  );
  return { result, cancel: () => canceled.abort() };
}
