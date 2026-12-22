/**
 * @module
 * Asking GitHub which version of Notorious was published last (#1203, ADR-0313), for the update
 * worker the shell host starts when the core checks. It makes one request, a plain `GET` of
 * `LATEST_RELEASE_ADDRESS` on the one host the worker is fenced to, with the preview worker's
 * guards (`boundedGet`): `https` only, no cookies, no credentials, no referrer, redirects
 * refused, JSON only, at most `MAX_RELEASE_ANSWER_BYTES` counted as the bytes arrive, and one
 * time limit that covers reading the body. The answer is read with `readLatestRelease`, which
 * keeps the version and builds the release's page from it.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Worker as Update worker
 *   participant API as api.github.com
 *   Worker->>API: GET /repos/LiamRiddell/Notorious/releases/latest
 *   API-->>Worker: JSON, at most 512 KB, content type JSON
 *   Worker->>Worker: readLatestRelease: tag v1.2.3, not a draft or a prerelease
 * ```
 */
import {
  fallbackWhenExpected,
  FormatError,
  IOError,
  TimeoutError,
} from "@notorious/validation/errors";
import {
  LATEST_RELEASE_ADDRESS,
  MAX_RELEASE_ANSWER_BYTES,
  type PublishedRelease,
  readLatestRelease,
} from "@notorious/protocol/releases";
import { boundedGet, isJson, type PreviewFetch } from "./embedPreviewFetch.ts";
import { RELEASE_FETCH_TIMEOUT_MS } from "./releasePort.ts";

/**
 * Why a check found no release, in words for a log and never for the person.
 */
export const RELEASE_REFUSALS = {
  late: "GitHub did not answer in time",
  unreachable: "GitHub could not be reached",
  unreadable: "the answer is not a published release",
} as const;

/**
 * The request and the reading of its answer, which share one time limit through `signal`.
 */
async function ask(fetcher: PreviewFetch, signal: AbortSignal): Promise<PublishedRelease> {
  const answer = await boundedGet(
    fetcher,
    LATEST_RELEASE_ADDRESS,
    signal,
    isJson,
    MAX_RELEASE_ANSWER_BYTES,
  );
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(answer.bytes));
  } catch (error) {
    throw new FormatError({ message: RELEASE_REFUSALS.unreadable, cause: error });
  }
  const release = readLatestRelease(body);
  if (release === null) throw new FormatError({ message: RELEASE_REFUSALS.unreadable });
  return release;
}

/**
 * The latest published release, within `timeoutMs`. Throws one of `RELEASE_REFUSALS` when GitHub
 * cannot be reached, answers an error, anything but JSON or too much, takes too long, or answers
 * something that is not a published release.
 */
export async function fetchLatestRelease(
  fetcher: PreviewFetch = fetch,
  timeoutMs: number = RELEASE_FETCH_TIMEOUT_MS,
): Promise<PublishedRelease> {
  const signal = AbortSignal.timeout(timeoutMs);
  // A fetch that ignores its signal still ends when the time is up.
  const late = () => new TimeoutError({ message: RELEASE_REFUSALS.late, part: "core" });
  const timeUp = new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => reject(late()), { once: true });
  });
  // The race below hears the time running out; once it has ended, nothing else waits for it.
  timeUp.catch((error) => fallbackWhenExpected(error, undefined, TimeoutError));
  try {
    return await Promise.race([ask(fetcher, signal), timeUp]);
  } catch (error) {
    if (signal.aborted) throw late();
    // Only an answer that is not a release is a FormatError: the guards' refusals and a fetch
    // that failed are all GitHub that could not be reached.
    if (error instanceof FormatError) throw error;
    throw new IOError({ message: RELEASE_REFUSALS.unreachable, part: "core", cause: error });
  }
}
