/**
 * @module
 * The link preview worker's messages (ADR-0433): `link.preview.page` asks for a page's title,
 * description and picture address, `link.preview.picture` for a picture's checked bytes. Each is
 * read through a schema first, and its address checked as a preview address again before any
 * connection is made, so the worker trusts nothing the host sends either.
 */
import { type EmbedPicture, errorReply } from "@notorious/protocol";
import { previewTarget } from "@notorious/protocol/linkPreview";
import { check, number, object, oneOf, ownField, text } from "@notorious/validation";
import {
  ArgumentError,
  FormatError,
  LimitExceededError,
  NotSupportedError,
  TimeoutError,
  UnauthorizedError,
} from "@notorious/validation/errors";
import { pictureMessage } from "./embedPreviewFetch.ts";
import {
  fetchPageTags,
  fetchPreviewPicture,
  type PreviewConnect,
  TLS_CONNECT,
} from "./linkPreviewFetch.ts";

/**
 * The longest address a message may carry.
 */
const MAX_HREF = 2_048;

/**
 * A request for a page's tags or a picture's bytes.
 */
export const LINK_PREVIEW_FETCH = object({
  type: oneOf(["link.preview.page", "link.preview.picture"] as const),
  id: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
  href: text({ min: 1, max: MAX_HREF }),
});

/**
 * What the worker answers.
 */
export type LinkPreviewReply =
  | {
    readonly type: "link.preview.page.fetched";
    readonly id: number;
    readonly title: string;
    readonly description: string;
    readonly picture: string | null;
  }
  | {
    readonly type: "link.preview.picture.fetched";
    readonly id: number;
    readonly picture: EmbedPicture;
  }
  | ReturnType<typeof errorReply>;

/**
 * Handles one message if it is the worker's: true when it was, whether it was read or refused.
 */
export function handleLinkPreviewMessage(
  data: unknown,
  post: (reply: LinkPreviewReply) => void,
  connect: PreviewConnect = TLS_CONNECT,
): boolean {
  const type = ownField(data, "type");
  if (type !== "link.preview.page" && type !== "link.preview.picture") return false;
  const message = check(LINK_PREVIEW_FETCH, data, "link.preview");
  if (!message.ok) {
    post(errorReply(null, "invalid_message", message.problem.path));
    return true;
  }
  const { id, href } = message.value;
  // The worker trusts nothing the host sends: the address is checked again before any connection.
  if (previewTarget(href) === null) {
    post(errorReply(id, "invalid_message", "href: may not be fetched for a preview"));
    return true;
  }
  // A fetch that fails is answered with a fixed reason for its kind, never the error's own text,
  // which can carry an address or the system's words (security review L5).
  const failed = (error: unknown) => post(errorReply(id, "handler_failed", failureReason(error)));
  if (message.value.type === "link.preview.page") {
    fetchPageTags(href, connect).then(
      (tags) => post({ type: "link.preview.page.fetched", id, ...tags }),
      failed,
    );
    return true;
  }
  fetchPreviewPicture(href, connect).then(
    (picture) =>
      post({ type: "link.preview.picture.fetched", id, picture: pictureMessage(picture) }),
    failed,
  );
  return true;
}

/**
 * The fixed words a failed fetch is answered with, by the kind of its error: a refused address, a
 * timeout, an answer too large, an answer of the wrong kind, or the network.
 */
export function failureReason(error: unknown): string {
  if (error instanceof UnauthorizedError || error instanceof ArgumentError) {
    return "the link's address may not be fetched";
  }
  if (error instanceof TimeoutError) return "the site took too long";
  if (error instanceof LimitExceededError) return "the site's answer is too large";
  if (error instanceof NotSupportedError || error instanceof FormatError) {
    return "the site answered something a preview does not read";
  }
  return "the site could not be reached";
}
