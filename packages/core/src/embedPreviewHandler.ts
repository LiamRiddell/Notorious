/**
 * @module
 * The preview worker's one message (#182, ADR-0268): fetch the title and thumbnail of one video.
 * The message names the provider and the video's id only; the worker checks both against the
 * provider's id pattern and builds every address itself, so nothing it fetches is chosen by the
 * message. The reply holds the title as plain text and the thumbnail as base64 with its type and
 * size, or an error that says why in words that hold neither an address nor part of the answer.
 */
import {
  EMBED_PROVIDERS,
  type EmbedPicture,
  type EmbedProvider,
  errorReply,
  isEmbedId,
} from "@notorious/protocol";
import { check, literal, number, object, oneOf, ownField, text } from "@notorious/validation";
import { fetchEmbedPreview, pictureMessage, type PreviewFetch } from "./embedPreviewFetch.ts";

/**
 * The longest a video id is.
 */
const MAX_ID = 40;

/**
 * The preview worker's one message: fetch this video's preview.
 */
export const EMBED_PREVIEW_FETCH = object({
  type: literal("embed.preview.fetch"),
  id: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
  provider: oneOf(EMBED_PROVIDERS),
  video: text({ min: 1, max: MAX_ID }),
});

/**
 * What the preview worker answers: the title and thumbnail, or an error.
 */
export type EmbedPreviewReply =
  | {
    readonly type: "embed.preview.fetched";
    readonly id: number;
    readonly title: string;
    readonly picture: EmbedPicture | null;
  }
  | ReturnType<typeof errorReply>;

/**
 * Offers a message to the preview worker: answers false when it is not one of its own, and
 * otherwise fetches the preview and posts it, or why it could not be fetched.
 */
export function handleEmbedPreviewMessage(
  data: unknown,
  post: (reply: EmbedPreviewReply) => void,
  fetcher: PreviewFetch = fetch,
): boolean {
  if (ownField(data, "type") !== "embed.preview.fetch") return false;
  const message = check(EMBED_PREVIEW_FETCH, data, "embed.preview.fetch");
  if (!message.ok) {
    post(errorReply(null, "invalid_message", message.problem.path));
    return true;
  }
  const { id, provider, video } = message.value;
  // The id must have the provider's own shape before any address is built from it.
  if (!isEmbedId(provider, video)) {
    post(errorReply(id, "invalid_message", "video: is not a video id of that provider"));
    return true;
  }
  const known: EmbedProvider = provider;
  fetchEmbedPreview(known, video, fetcher).then(
    (preview) =>
      post({
        type: "embed.preview.fetched",
        id,
        title: preview.title,
        picture: preview.picture === null ? null : pictureMessage(preview.picture),
      }),
    (error: unknown) => {
      const why = error instanceof Error ? error.message : "the preview could not be fetched";
      post(errorReply(id, "handler_failed", why.slice(0, 200)));
    },
  );
  return true;
}
