/**
 * @module
 * The still preview of a video link (#182, ADR-0268): the title and thumbnail that YouTube, Vimeo
 * and Loom publish for a video through their public oEmbed endpoints. The core fetches them,
 * never the page, and only for the three providers of `readEmbed`, only for a video whose id
 * passed that check, and only when the person has turned Link previews on.
 *
 * Everything that decides where a request goes is here and is built from checked parts, never
 * copied from text a person, an agent or a provider sent: `embedPreviewRequest` makes the oEmbed
 * address from the provider and the video's id (an `https` address on the provider's one oEmbed
 * host), and `readOembed` reads the provider's answer, keeping the title as plain text and the
 * thumbnail's address only when it is an `https` address on the provider's own picture host
 * (`i.ytimg.com`, `i.vimeocdn.com`, `cdn.loom.com`) on its default port, with no name and
 * password. A thumbnail on any other host, on a numeric or look-alike host, on a private address
 * or over plain `http` reads as no thumbnail.
 *
 * ```mermaid
 * flowchart LR
 *   EMBED["readEmbed: provider and exact id"] --> REQUEST["embedPreviewRequest: oEmbed address"]
 *   REQUEST --> ANSWER["Provider's JSON, bounded"]
 *   ANSWER --> READ["readOembed: plain title, thumbnail on the provider's picture host"]
 *   READ --> PICTURE["Picture fetched, bounded, checked by its bytes"]
 * ```
 */
import {
  type InferReadonly,
  nullable,
  number,
  object,
  oneOf,
  refine,
  text,
} from "@notorious/validation";
import { readHref } from "./blockHref.ts";
import type { EmbedProvider } from "./embeds.ts";

/**
 * The providers a preview can be fetched for, as `readEmbed` names them.
 */
export const EMBED_PROVIDERS = Object.freeze(["youtube", "vimeo", "loom"] as const);

/**
 * The picture types a preview may hold. A vector picture, which can carry script, and a bitmap
 * that no provider serves are never kept.
 */
export const EMBED_PICTURE_TYPES = Object.freeze(
  ["image/jpeg", "image/png", "image/webp", "image/gif"] as const,
);

/**
 * One of the picture types a preview may hold.
 */
export type EmbedPictureType = (typeof EMBED_PICTURE_TYPES)[number];

/**
 * The most characters of a title kept.
 */
export const MAX_EMBED_TITLE = 200;

/**
 * The most bytes of a provider's JSON answer read.
 */
export const MAX_EMBED_ANSWER_BYTES = 64 * 1024;

/**
 * The most bytes of a thumbnail kept; a larger one leaves the title alone.
 */
export const MAX_EMBED_PICTURE_BYTES = 512 * 1024;

/**
 * The longest side of a thumbnail kept, in pixels.
 */
export const MAX_EMBED_PICTURE_SIDE = 2_048;

/**
 * The longest a thumbnail's bytes are as base64.
 */
export const MAX_EMBED_PICTURE_BASE64 = Math.ceil(MAX_EMBED_PICTURE_BYTES / 3) * 4;

/**
 * How long all of one provider's answers (the oEmbed answer, then the picture) may take, in
 * milliseconds.
 */
export const EMBED_PREVIEW_TIMEOUT_MS = 10_000;

/**
 * The longest a thumbnail's address may be.
 */
const MAX_PICTURE_ADDRESS = 512;

/**
 * Where each provider's preview comes from: the one host its oEmbed endpoint is on, and the hosts
 * its pictures are on.
 */
export interface EmbedPreviewSource {
  readonly api: string;
  readonly pictures: readonly string[];
}

/**
 * The only hosts the core reaches for a preview, by provider. The shell host fences the worker
 * that fetches one to exactly these (ADR-0268).
 */
export const EMBED_PREVIEW_SOURCES: Readonly<Record<EmbedProvider, EmbedPreviewSource>> = Object
  .freeze({
    youtube: Object.freeze({ api: "www.youtube.com", pictures: Object.freeze(["i.ytimg.com"]) }),
    vimeo: Object.freeze({ api: "vimeo.com", pictures: Object.freeze(["i.vimeocdn.com"]) }),
    loom: Object.freeze({ api: "www.loom.com", pictures: Object.freeze(["cdn.loom.com"]) }),
  });

/**
 * The hosts a worker for `provider` may reach: its oEmbed host and its picture hosts.
 */
export function embedPreviewHosts(provider: EmbedProvider): readonly string[] {
  const source = EMBED_PREVIEW_SOURCES[provider];
  return [source.api, ...source.pictures];
}

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const VIMEO_ID = /^[0-9]{1,12}$/;
const LOOM_ID = /^[0-9a-f]{32}$/i;

/**
 * Whether `id` has the shape of a video id of `provider`.
 */
export function isEmbedId(provider: unknown, id: unknown): boolean {
  if (typeof id !== "string") return false;
  if (provider === "youtube") return YOUTUBE_ID.test(id);
  if (provider === "vimeo") return VIMEO_ID.test(id);
  return provider === "loom" && LOOM_ID.test(id);
}

/**
 * The address of a provider's oEmbed answer for a video, built from the provider and a video id
 * that has the provider's shape; undefined for an unknown provider or an id of the wrong shape, so
 * nothing else is ever asked for.
 */
export function embedPreviewRequest(provider: unknown, id: unknown): string | undefined {
  if (!isEmbedId(provider, id) || typeof id !== "string") return undefined;
  if (provider === "youtube") {
    const page = encodeURIComponent(`https://www.youtube.com/watch?v=${id}`);
    return `https://www.youtube.com/oembed?format=json&url=${page}`;
  }
  if (provider === "vimeo") {
    const page = encodeURIComponent(`https://vimeo.com/${id}`);
    return `https://vimeo.com/api/oembed.json?width=640&url=${page}`;
  }
  const page = encodeURIComponent(`https://www.loom.com/share/${id.toLowerCase()}`);
  return `https://www.loom.com/v1/oembed?url=${page}`;
}

/**
 * Text a preview shows as plain text: controls, line breaks, marks that reorder text and
 * zero-width characters become a space or are dropped, runs of spaces become one, the text is
 * trimmed and cut to `max` characters without splitting one. Anything that is not text reads as
 * "".
 */
export function plainPreviewText(value: unknown, max: number = MAX_EMBED_TITLE): string {
  if (typeof value !== "string" || value.length > max * 8) return "";
  let out = "";
  for (const char of value.isWellFormed() ? value : value.toWellFormed()) {
    const code = char.codePointAt(0) ?? 0;
    const control = code < 0x20 || (code >= 0x7f && code <= 0x9f);
    const hidden = (code >= 0x200b && code <= 0x200f) || (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069) || code === 0xfeff || code === 0x2028 || code === 0x2029;
    if (hidden) continue;
    out += control || code === 0x20 ? " " : char;
  }
  const squeezed = out.replace(/ {2,}/g, " ").trim();
  return Array.from(squeezed).slice(0, max).join("").trim();
}

/**
 * A thumbnail's address as a provider may name it: `https` on one of the provider's picture hosts
 * on the default port, with no name and password and no hidden characters, in its normal form;
 * undefined for anything else.
 */
export function readPictureAddress(provider: EmbedProvider, value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > MAX_PICTURE_ADDRESS) return undefined;
  const href = readHref(value);
  if (href === undefined || !href.startsWith("https://")) return undefined;
  const url = new URL(href);
  if (url.port !== "" || url.username !== "" || url.password !== "") return undefined;
  return EMBED_PREVIEW_SOURCES[provider].pictures.includes(url.hostname) ? href : undefined;
}

/**
 * What a provider's oEmbed answer gives: a plain title (possibly empty) and the thumbnail's
 * address, or none.
 */
export interface Oembed {
  readonly title: string;
  readonly picture: string | undefined;
}

/**
 * Reads a provider's oEmbed answer, parsed from JSON. Undefined when it is not an object or gives
 * neither a title nor a usable thumbnail. A title that holds markup stays text; a thumbnail that
 * is not on the provider's picture host is dropped and the title kept.
 */
export function readOembed(provider: EmbedProvider, body: unknown): Oembed | undefined {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return undefined;
  const title = plainPreviewText(Object.hasOwn(body, "title") ? Reflect.get(body, "title") : "");
  const raw = Object.hasOwn(body, "thumbnail_url") ? Reflect.get(body, "thumbnail_url") : undefined;
  const picture = readPictureAddress(provider, raw);
  return title === "" && picture === undefined ? undefined : { title, picture };
}

/**
 * A thumbnail's bytes as base64, as they cross between the worker, the core and the page.
 */
export const EMBED_PICTURE_DATA = refine(
  text({
    min: 4,
    max: MAX_EMBED_PICTURE_BASE64,
    pattern: /^[A-Za-z0-9+/]+={0,2}$/,
    description: "A thumbnail's bytes in base64, at most 512 KB",
  }),
  (data) => data.length % 4 === 0,
  "must be base64, padded to a multiple of four characters",
);

/**
 * A thumbnail as it travels: its type, its size in pixels and its bytes.
 */
export const EMBED_PICTURE = object({
  type: oneOf(EMBED_PICTURE_TYPES),
  width: number({ min: 1, max: MAX_EMBED_PICTURE_SIDE, whole: true }),
  height: number({ min: 1, max: MAX_EMBED_PICTURE_SIDE, whole: true }),
  data: EMBED_PICTURE_DATA,
});

/**
 * A thumbnail, typed from `EMBED_PICTURE`.
 */
export type EmbedPicture = InferReadonly<typeof EMBED_PICTURE>;

/**
 * The preview of one video as the core answers it: the provider's title as plain text and the
 * thumbnail, either of which may be missing. The core has checked the bytes against the type and
 * the size before it answers.
 */
export const EMBED_PREVIEW = object({
  provider: oneOf(EMBED_PROVIDERS),
  title: text({ max: MAX_EMBED_TITLE }),
  picture: nullable(EMBED_PICTURE),
});

/**
 * A video's preview, typed from `EMBED_PREVIEW`.
 */
export type EmbedPreviewView = InferReadonly<typeof EMBED_PREVIEW>;

/**
 * What `app.embed.preview` answers: the preview of the video the address plays as, or null when
 * the address is no listed video, previews are off, nothing could be fetched, or what was kept
 * did not pass its checks.
 */
export const EMBED_PREVIEW_READ = object({ preview: nullable(EMBED_PREVIEW) });
