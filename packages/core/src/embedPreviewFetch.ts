/**
 * @module
 * Fetching the title and thumbnail of a video link (#182, ADR-0268), for the preview worker the
 * shell host starts when the core asks. It makes at most two requests, each a plain `GET` to a host
 * the worker is fenced to: the provider's oEmbed address (built by `embedPreviewRequest` from the
 * provider and a checked id, never from text anyone sent) and then the thumbnail the answer names,
 * only when `readOembed` found it on the provider's own picture host.
 *
 * Every request is bounded and refuses what it did not ask for: `https` only, no cookies, no
 * credentials, no referrer, a fixed `Notorious` user agent, redirects refused (a redirect could
 * lead to a private address or another host, so it ends the preview), a content type check (JSON
 * for the answer, a bitmap type for the picture), a size limit read as the bytes arrive (an
 * announced length over the limit is not read at all), and one time limit for both requests
 * together, covering the reading of the body, so a slow answer ends the preview.
 *
 * The picture is accepted only when its leading bytes are the bitmap type its answer announced
 * (PNG, JPEG, WebP or GIF; never a vector picture) and its header gives a size within the
 * limits. A picture that fails any check leaves the title alone; an answer that fails any check
 * is no preview.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Worker
 *   participant API as Provider's oEmbed host
 *   participant Pictures as Provider's picture host
 *   Worker->>API: GET oEmbed address (built from checked parts)
 *   API-->>Worker: JSON, at most 64 KB, content type JSON
 *   Worker->>Worker: readOembed: plain title, picture address on the picture host
 *   Worker->>Pictures: GET thumbnail
 *   Pictures-->>Worker: bitmap, at most 512 KB, type and bytes agree
 * ```
 */
import {
  ArgumentError,
  fallbackWhenExpected,
  FormatError,
  IOError,
  isNotoriousError,
  LimitExceededError,
  NotSupportedError,
  TimeoutError,
  UnauthorizedError,
  UnexpectedError,
} from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";
import { encodeBase64 } from "@std/encoding";
import { readImageHeader } from "@notorious/model/blocks";
import {
  EMBED_PICTURE_TYPES,
  EMBED_PREVIEW_TIMEOUT_MS,
  type EmbedPictureType,
  embedPreviewRequest,
  type EmbedProvider,
  MAX_EMBED_ANSWER_BYTES,
  MAX_EMBED_PICTURE_BYTES,
  MAX_EMBED_PICTURE_SIDE,
  readOembed,
} from "@notorious/protocol";

/**
 * The part of `fetch` the preview worker uses; the tests pass one of their own.
 */
export type PreviewFetch = (url: string, options: RequestInit) => Promise<Response>;

/**
 * A thumbnail the worker kept: its type, its size and its bytes.
 */
export interface FetchedPicture {
  readonly type: EmbedPictureType;
  readonly width: number;
  readonly height: number;
  readonly bytes: Uint8Array;
}

/**
 * What the worker found: the provider's title as plain text (possibly empty) and the thumbnail.
 */
export interface FetchedPreview {
  readonly title: string;
  readonly picture: FetchedPicture | null;
}

/**
 * The name the worker gives itself.
 */
const USER_AGENT = "Notorious";

/**
 * The media type of a response, lower case and without its parameters.
 */
export function mediaType(response: Response): string {
  const raw = response.headers.get("content-type") ?? "";
  return raw.split(";")[0]?.trim().toLowerCase() ?? "";
}

/**
 * Whether a media type is JSON.
 */
export function isJson(type: string): boolean {
  return type === "application/json" || (type.startsWith("application/") && type.endsWith("+json"));
}

/**
 * The refusal of an answer past `limit` bytes.
 */
function tooLarge(limit: number): LimitExceededError {
  return new LimitExceededError({
    message: "the answer is larger than a preview",
    context: { limit },
  });
}

/**
 * The bytes of a response, read until it ends or passes `limit`; past the limit the rest is let go
 * and the response refused, so a huge answer is never held in memory.
 */
async function boundedBytes(response: Response, limit: number): Promise<Uint8Array> {
  const announced = Number(response.headers.get("content-length") ?? "0");
  if (Number.isFinite(announced) && announced > limit) {
    await response.body?.cancel();
    throw tooLarge(limit);
  }
  const reader = response.body?.getReader();
  if (reader === undefined) return new Uint8Array();
  // The announced length can lie, so the bytes are counted as they arrive and the rest is let go
  // the moment they pass the limit.
  const pieces: Uint8Array[] = [];
  let size = 0;
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    size += read.value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw tooLarge(limit);
    }
    pieces.push(read.value);
  }
  const whole = new Uint8Array(size);
  let at = 0;
  for (const piece of pieces) {
    whole.set(piece, at);
    at += piece.byteLength;
  }
  return whole;
}

/**
 * One `GET`: no cookies, no credentials, no referrer, a redirect refused, and only a success whose
 * media type `accepts`. Answers the bytes, within `limit`. The update worker asks the same way
 * (releaseFetch.ts, ADR-0313).
 */
export async function boundedGet(
  fetcher: PreviewFetch,
  url: string,
  signal: AbortSignal,
  accepts: (type: string) => boolean,
  limit: number,
): Promise<{ readonly type: string; readonly bytes: Uint8Array }> {
  if (!url.startsWith("https://")) {
    throw new NotSupportedError({ message: "only https is fetched" });
  }
  const response = await fetcher(url, {
    method: "GET",
    signal,
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    headers: { "user-agent": USER_AGENT, accept: "*/*" },
  });
  // A fetch that followed a redirect anyway ends the preview, and so does any answer that is not
  // from the address asked.
  if (response.redirected || (response.url !== "" && response.url !== url)) {
    await response.body?.cancel();
    throw new UnauthorizedError({ message: "the answer came from another address" });
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new IOError({
      message: `the host answered ${response.status}`,
      part: "core",
      context: { status: response.status },
    });
  }
  const type = mediaType(response);
  if (!accepts(type)) {
    await response.body?.cancel();
    throw new NotSupportedError({ message: "the host answered something else than was asked" });
  }
  return { type, bytes: await boundedBytes(response, limit) };
}

/**
 * The thumbnail's bytes as a picture of `type`, or null when its leading bytes are not that
 * bitmap type or its header gives a size past the limits. Nothing is decoded.
 */
export function checkedPicture(bytes: Uint8Array, type: unknown): FetchedPicture | null {
  const claimed = EMBED_PICTURE_TYPES.find((known) => known === type);
  if (claimed === undefined || bytes.length === 0 || bytes.length > MAX_EMBED_PICTURE_BYTES) {
    return null;
  }
  const header = readImageHeader(bytes);
  if (!header.ok) return null;
  const format = header.format === "jpeg" ? "image/jpeg" : `image/${header.format}`;
  if (format !== claimed) return null;
  if (header.width > MAX_EMBED_PICTURE_SIDE || header.height > MAX_EMBED_PICTURE_SIDE) return null;
  return { type: claimed, width: header.width, height: header.height, bytes };
}

/**
 * The thumbnail at `address`, or null when it is not a good one: the request fails, takes too
 * long, answers another type than a bitmap, or the bytes are not the bitmap the answer says.
 */
async function pictureAt(
  fetcher: PreviewFetch,
  address: string,
  signal: AbortSignal,
): Promise<FetchedPicture | null> {
  try {
    const answer = await boundedGet(
      fetcher,
      address,
      signal,
      (type) => EMBED_PICTURE_TYPES.some((known) => known === type),
      MAX_EMBED_PICTURE_BYTES,
    );
    return checkedPicture(answer.bytes, answer.type);
  } catch (error) {
    // The time limit ends the preview whole; any other failure of the picture leaves the title.
    if (signal.aborted) throw late();
    // A refusal of the guards, or a fetch that could not reach the host (a TypeError), is an
    // ordinary missing thumbnail; anything else is logged too.
    if (!isNotoriousError(error) && !(error instanceof TypeError)) {
      logError(UnexpectedError.from(error, "core"));
    }
    return null;
  }
}

/**
 * The refusal of a preview past its time limit.
 */
function late(): TimeoutError {
  return new TimeoutError({ message: "the provider did not answer in time", part: "core" });
}

/**
 * The two requests of a preview, in order, sharing one time limit through `signal`.
 */
async function requests(
  provider: EmbedProvider,
  request: string,
  fetcher: PreviewFetch,
  signal: AbortSignal,
): Promise<FetchedPreview> {
  const answer = await boundedGet(fetcher, request, signal, isJson, MAX_EMBED_ANSWER_BYTES);
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(answer.bytes));
  } catch (error) {
    throw new FormatError({ message: "the answer could not be read", cause: error });
  }
  const oembed = readOembed(provider, body);
  if (oembed === undefined) {
    throw new FormatError({ message: "the answer holds no title or thumbnail" });
  }
  const picture = oembed.picture === undefined
    ? null
    : await pictureAt(fetcher, oembed.picture, signal);
  return { title: oembed.title, picture };
}

/**
 * Fetches the preview of the video `id` of `provider`, within `timeoutMs` for both requests
 * together. Throws an error saying why when the provider cannot be reached, answers an error or
 * anything but JSON, takes too long, or gives neither a title nor a usable thumbnail.
 */
export async function fetchEmbedPreview(
  provider: EmbedProvider,
  id: string,
  fetcher: PreviewFetch = fetch,
  timeoutMs: number = EMBED_PREVIEW_TIMEOUT_MS,
): Promise<FetchedPreview> {
  const request = embedPreviewRequest(provider, id);
  if (request === undefined) {
    throw new ArgumentError({
      message: "that is not a video this can preview",
      context: { argument: "id" },
    });
  }
  const signal = AbortSignal.timeout(timeoutMs);
  // A fetch that ignores its signal still ends when the time is up.
  const timeUp = new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => reject(late()), { once: true });
  });
  // The race below hears the time running out; once it has ended, nothing else waits for it.
  timeUp.catch((error) => fallbackWhenExpected(error, undefined, TimeoutError));
  try {
    return await Promise.race([requests(provider, request, fetcher, signal), timeUp]);
  } catch (error) {
    if (signal.aborted) throw late();
    // The guards' own refusals say why; a fetch that failed says only that the host is away.
    if (isNotoriousError(error)) throw error;
    throw new IOError({ message: "the provider could not be reached", part: "core", cause: error });
  }
}

/**
 * A thumbnail as the worker sends it: base64, with its type and size.
 */
export function pictureMessage(picture: FetchedPicture): {
  readonly type: EmbedPictureType;
  readonly width: number;
  readonly height: number;
  readonly data: string;
} {
  return {
    type: picture.type,
    width: picture.width,
    height: picture.height,
    data: encodeBase64(picture.bytes),
  };
}
