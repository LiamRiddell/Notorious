/**
 * @module
 * The update worker's one message (#1203, ADR-0313): ask GitHub for the latest release. The
 * message carries nothing but its id, so nothing the worker fetches is chosen by whoever sent it.
 * The reply holds the version and the page built from it, or an error that says why in one of
 * the fixed words of `RELEASE_REFUSALS`.
 */
import { errorReply } from "@notorious/protocol";
import { check, literal, number, object, ownField } from "@notorious/validation";
import { fetchLatestRelease, RELEASE_REFUSALS } from "./releaseFetch.ts";
import type { PreviewFetch } from "./embedPreviewFetch.ts";

/**
 * The update worker's one message: ask for the latest release.
 */
export const RELEASE_FETCH = object({
  type: literal("release.fetch"),
  id: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
});

/**
 * What the update worker answers: the latest release, or an error.
 */
export type ReleaseReply =
  | {
    readonly type: "release.fetched";
    readonly id: number;
    readonly version: string;
    readonly page: string;
  }
  | ReturnType<typeof errorReply>;

/**
 * Offers a message to the update worker: answers false when it is not one of its own, and
 * otherwise asks for the latest release and posts it, or why it could not be learned.
 */
export function handleReleaseMessage(
  data: unknown,
  post: (reply: ReleaseReply) => void,
  fetcher: PreviewFetch = fetch,
): boolean {
  if (ownField(data, "type") !== "release.fetch") return false;
  const message = check(RELEASE_FETCH, data, "release.fetch");
  if (!message.ok) {
    post(errorReply(null, "invalid_message", message.problem.path));
    return true;
  }
  const { id } = message.value;
  fetchLatestRelease(fetcher).then(
    (release) => post({ type: "release.fetched", id, ...release }),
    (error: unknown) => {
      const known = Object.values(RELEASE_REFUSALS).find((why) =>
        error instanceof Error && error.message === why
      );
      post(errorReply(id, "handler_failed", known ?? RELEASE_REFUSALS.unreachable));
    },
  );
  return true;
}
