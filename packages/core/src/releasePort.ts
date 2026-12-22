/**
 * @module
 * What the core needs to learn which version of Notorious was published last (#1203,
 * ADR-0313), and the source that has none. The question reaches the network, which the core
 * worker may not: the shell host starts an update worker fenced to `api.github.com` for each
 * check (apps/desktop/updateThread.ts), and the core reaches it through the host
 * (coreService.ts). A core with no host to ask uses NO_RELEASE_SOURCE, and never says that an
 * update exists.
 */
import { NotSupportedError } from "@notorious/validation/errors";

/**
 * The update worker's module.
 */
export const UPDATE_WORKER_URL: URL = new URL("./updateWorker.ts", import.meta.url);

/**
 * How long the update worker waits for GitHub, the reading of the answer included.
 */
export const RELEASE_FETCH_TIMEOUT_MS = 15_000;

/**
 * How long the core waits for the host to answer one check; a little more than the worker's
 * own limit.
 */
export const RELEASE_ASK_TIMEOUT_MS = 20_000;

/**
 * Where the core learns of the latest release: whether it can ask here, and one question,
 * answered as the update worker sent it for the core to read.
 */
export interface ReleaseSource {
  readonly available: boolean;
  /**
   * The latest published release, unread; rejects with why when it could not be learned.
   */
  latest(timeoutMs?: number): Promise<unknown>;
}

/**
 * The source of a core with no host to ask for it: never available, and every question refused
 * by name.
 */
export const NO_RELEASE_SOURCE: ReleaseSource = {
  available: false,
  latest: () => Promise.reject(new NotSupportedError({ message: "updates can't be checked here" })),
};
