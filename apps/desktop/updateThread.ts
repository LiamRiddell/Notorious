/**
 * @module
 * Learning the latest release for the core's update check (#1203, ADR-0313). The core worker
 * reaches no network beyond this computer, so when it checks for updates the shell host starts
 * an update worker for that one question, fenced to `api.github.com` and nothing else, with
 * nothing to read but its own code and nothing to write, and hands back what it answers. The
 * core reads the answer as a version again before using it, and asks at most once a day, only
 * while the person has Check for updates on.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Core
 *   participant Host as Shell host
 *   participant Worker as Update worker
 *   Core->>Host: release.fetch
 *   Host->>Worker: start, fenced to api.github.com
 *   Host->>Worker: release.fetch
 *   Worker-->>Host: release.fetched (the version), or why not
 *   Host->>Worker: close
 *   Host-->>Core: the version, or why not
 * ```
 */
import { RELEASES_HOST } from "@notorious/protocol/releases";
import {
  RELEASE_FETCH_TIMEOUT_MS,
  type ReleaseSource,
  type RunningThread,
  startThread,
  type ThreadSpecification,
  UPDATE_WORKER_URL,
} from "@notorious/core";
import { NotSupportedError } from "@notorious/validation/errors";

/**
 * How long the host waits for one worker, a little more than the worker's own limit.
 */
export const UPDATE_WORKER_TIMEOUT_MS = RELEASE_FETCH_TIMEOUT_MS + 2_000;

/**
 * The update worker, started for one check: it may reach `api.github.com` and read nothing but
 * its own code. It belongs to the shell host, the one thread that may grant the network beyond
 * this computer.
 */
export const UPDATE_THREAD: ThreadSpecification = {
  role: "update",
  module: UPDATE_WORKER_URL,
  access: () => ({ read: [], write: [], net: [RELEASES_HOST] }),
};

/**
 * True when this process may reach the releases host, so it can start a worker that does.
 */
export function releasesAvailable(): boolean {
  return Deno.permissions.querySync({ name: "net", host: RELEASES_HOST }).state === "granted";
}

/**
 * Starts the update worker; the tests pass their own.
 */
export type UpdateStarter = () => Promise<RunningThread>;

/**
 * The latest release as the host learns it: each check in its own fenced worker, one at a time,
 * a second check while one runs sharing its answer.
 */
export class ReleaseFetcher implements ReleaseSource {
  readonly available: boolean;
  readonly #start: UpdateStarter;
  #running: Promise<unknown> | null = null;

  constructor(available: boolean = releasesAvailable(), start?: UpdateStarter) {
    this.available = available;
    this.#start = start ?? (() => startThread(UPDATE_THREAD, { vault: "", searchIndex: "" }));
  }

  /**
   * The latest release's version as the worker answered it, for the core to read; rejects with
   * why when it could not be learned.
   */
  latest(timeoutMs: number = UPDATE_WORKER_TIMEOUT_MS): Promise<unknown> {
    if (!this.available) {
      return Promise.reject(new NotSupportedError({ message: "updates can't be checked here" }));
    }
    this.#running ??= this.#fetch(timeoutMs).finally(() => this.#running = null);
    return this.#running;
  }

  async #fetch(timeoutMs: number): Promise<unknown> {
    let thread: RunningThread | undefined;
    try {
      thread = await this.#start();
      const reply = await thread.channel.call({ type: "release.fetch" }, [], timeoutMs);
      // Only the version crosses back; the core builds the page from it.
      return { version: reply["version"] };
    } finally {
      thread?.channel.close();
    }
  }
}
