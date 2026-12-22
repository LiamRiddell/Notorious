/**
 * @module
 * Which links play in place as embedded video (#182, ADR-0259): a strict allow list of three
 * providers, YouTube (`youtube.com`, `youtu.be`), Vimeo and Loom. `readEmbed` is the one check, in
 * the page and in the commands: it reads a link card's address through `readHref` (so a name and
 * password, controls, hidden marks and other schemes are already refused), then accepts only
 * `https:` on a listed host on its own port, and only a path of a known shape whose id matches the
 * provider's id pattern exactly. The address of the frame is built from those checked parts, never
 * from the text it was read from, and always names a privacy-enhanced host: YouTube through
 * `youtube-nocookie.com`, Vimeo with `dnt=1`.
 *
 * A look-alike host (`youtube.com.example.net`, `notyoutube.com`, a trailing dot, a letter from
 * another script), a host with a port, `javascript:` and `data:` addresses, another path on a listed
 * host (a channel, a playlist, a search) and an id of the wrong shape all read as no embed, and the
 * card stays a card.
 *
 * ```mermaid
 * flowchart LR
 *   HREF["A link card's address"] --> READ["readHref"]
 *   READ -->|"https, listed host, own port"| PATH{"known path and exact id?"}
 *   PATH -->|"yes"| EMBED["Embed: the frame's address from checked parts"]
 *   PATH -->|"no"| NONE["undefined: stays a card"]
 *   READ -->|"anything else"| NONE
 * ```
 */
import { readHref } from "./blockHref.ts";

/**
 * The providers a link can play from.
 */
export type EmbedProvider = "youtube" | "vimeo" | "loom";

/**
 * A link that plays in place.
 */
export interface Embed {
  readonly provider: EmbedProvider;
  /**
   * The provider's name as a person reads it.
   */
  readonly providerName: string;
  /**
   * The video's id, checked against the provider's pattern.
   */
  readonly id: string;
  /**
   * The address the frame loads, built from checked parts on a privacy-enhanced host.
   */
  readonly playerUrl: string;
  /**
   * The origin of `playerUrl`: one of EMBED_FRAME_ORIGINS.
   */
  readonly origin: string;
}

/**
 * The only origins a frame of the page may load, named by the page's content policy (`frame-src`).
 * Narrower than the providers' own sites: a player's address and nothing else.
 */
export const EMBED_FRAME_ORIGINS: readonly string[] = Object.freeze([
  "https://www.youtube-nocookie.com",
  "https://player.vimeo.com",
  "https://www.loom.com",
]);

/**
 * The frame's sandbox: scripts for the player, the provider's own origin for its storage, and
 * presentation for full screen. No forms, no pop-ups, no top navigation, no downloads.
 */
export const EMBED_SANDBOX = "allow-scripts allow-same-origin allow-presentation";

/**
 * The permissions a frame is given by its `allow` attribute: playing on activation, and full screen.
 * No camera, microphone, geolocation, clipboard or payment.
 */
export const EMBED_ALLOW = "autoplay; fullscreen";

/**
 * What a frame sends as its referrer. YouTube refuses a player that sends none; only the page's
 * origin leaves the computer, never its path.
 */
export const EMBED_REFERRER_POLICY = "strict-origin-when-cross-origin";

/**
 * The shape of a player: 16 wide for 9 high.
 */
export const EMBED_RATIO = 16 / 9;

const YOUTUBE_HOSTS: ReadonlySet<string> = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);
const VIMEO_HOSTS: ReadonlySet<string> = new Set(["vimeo.com", "www.vimeo.com"]);
const LOOM_HOSTS: ReadonlySet<string> = new Set(["loom.com", "www.loom.com"]);

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const VIMEO_ID = /^[0-9]{1,12}$/;
const VIMEO_HASH = /^[0-9a-f]{6,20}$/i;
const LOOM_ID = /^[0-9a-f]{32}$/i;
const START = /^([0-9]{1,6})s?$/;

/**
 * The path's parts, or undefined for a path with an empty part inside it. One trailing slash is
 * allowed.
 */
function parts(pathname: string): string[] | undefined {
  const pieces = pathname.split("/").slice(1);
  if (pieces.at(-1) === "") pieces.pop();
  return pieces.some((piece) => piece === "") ? undefined : pieces;
}

/**
 * Where a YouTube video starts, in whole seconds, from `t` or `start`; none for anything else.
 */
function startOf(url: URL): number | undefined {
  const raw = url.searchParams.get("t") ?? url.searchParams.get("start");
  const match = raw === null ? null : START.exec(raw);
  return match === null || match[1] === undefined ? undefined : Number(match[1]);
}

function youtube(url: URL, pieces: readonly string[]): Embed | undefined {
  let id: string | null = null;
  if (url.hostname === "youtu.be") {
    id = pieces.length === 1 ? pieces[0] ?? null : null;
  } else if (!YOUTUBE_HOSTS.has(url.hostname)) {
    return undefined;
  } else if (pieces.length === 1 && pieces[0] === "watch") {
    id = url.searchParams.get("v");
  } else if (pieces.length === 2 && ["embed", "shorts", "live"].includes(pieces[0] ?? "")) {
    id = pieces[1] ?? null;
  }
  if (id === null || !YOUTUBE_ID.test(id)) return undefined;
  const start = startOf(url);
  const query = `autoplay=1&rel=0&playsinline=1${start === undefined ? "" : `&start=${start}`}`;
  return built("youtube", "YouTube", id, "https://www.youtube-nocookie.com", `/embed/${id}`, query);
}

function vimeo(url: URL, pieces: readonly string[]): Embed | undefined {
  let id: string | undefined;
  let hash: string | null = null;
  if (url.hostname === "player.vimeo.com") {
    if (pieces.length !== 2 || pieces[0] !== "video") return undefined;
    id = pieces[1];
    hash = url.searchParams.get("h");
  } else if (VIMEO_HOSTS.has(url.hostname)) {
    if (pieces.length < 1 || pieces.length > 2) return undefined;
    id = pieces[0];
    hash = pieces[1] ?? null;
  } else {
    return undefined;
  }
  if (id === undefined || !VIMEO_ID.test(id)) return undefined;
  if (hash !== null && !VIMEO_HASH.test(hash)) return undefined;
  const query = `autoplay=1&dnt=1${hash === null ? "" : `&h=${hash.toLowerCase()}`}`;
  return built("vimeo", "Vimeo", id, "https://player.vimeo.com", `/video/${id}`, query);
}

function loom(url: URL, pieces: readonly string[]): Embed | undefined {
  if (!LOOM_HOSTS.has(url.hostname) || pieces.length !== 2) return undefined;
  const [kind, id] = pieces;
  if ((kind !== "share" && kind !== "embed") || id === undefined || !LOOM_ID.test(id)) {
    return undefined;
  }
  return built(
    "loom",
    "Loom",
    id,
    "https://www.loom.com",
    `/embed/${id.toLowerCase()}`,
    "autoplay=1",
  );
}

function built(
  provider: EmbedProvider,
  providerName: string,
  id: string,
  origin: string,
  path: string,
  query: string,
): Embed {
  return Object.freeze({
    provider,
    providerName,
    id,
    origin,
    playerUrl: `${origin}${path}?${query}`,
  });
}

/**
 * The embed a link card's address plays as, or undefined when it is not one of the listed
 * providers' videos: the card stays a card.
 */
export function readEmbed(href: unknown): Embed | undefined {
  const read = readHref(href);
  if (read === undefined || !read.startsWith("https://")) return undefined;
  const url = new URL(read);
  if (url.port !== "" || url.username !== "" || url.password !== "") return undefined;
  const pieces = parts(url.pathname);
  if (pieces === undefined) return undefined;
  return youtube(url, pieces) ?? vimeo(url, pieces) ?? loom(url, pieces);
}
