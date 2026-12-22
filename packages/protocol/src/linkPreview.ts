/**
 * @module
 * What a link card may fetch for its preview, and how the answer is read (ADR-0433): any web
 * page's Open Graph title, description and picture, fetched by the core through a worker fenced
 * to the page's one host. Everything here is pure and checked by name in tests: the address a
 * preview may be fetched from, the network addresses a connection may reach, and the reading of a
 * page's tags as untrusted text.
 *
 * - **https only, on its default port, named by a public host.** No user name or password, no
 *   other port, no IP literal that is not public, no single-label name and no name that only a
 *   local network resolves (`localhost`, `.local`, `.internal`, `.lan`, `.home.arpa`).
 * - **A public peer only.** A connection is used only when the address it reached is public: not
 *   loopback, private, link-local (the cloud metadata address among them), shared, multicast,
 *   reserved or an IPv6 form of any of those. It is checked on the connection itself, after the
 *   name resolved, so a name that resolves to an inside address, or changes its answer between
 *   two lookups, reaches nothing.
 * - **Untrusted text.** A page's tags are read as text with caps: no markup, no control
 *   characters, and a picture's address checked as a preview address of its own.
 */
import { nullable, number, object, oneOf, text } from "@notorious/validation";
import type { InferReadonly } from "@notorious/validation";
import { EMBED_PICTURE, plainPreviewText } from "./embedPreview.ts";

/**
 * The most bytes of a page read for its tags; the rest is never read.
 */
export const MAX_PREVIEW_PAGE_BYTES = 512 * 1024;

/**
 * The most bytes of a response's head (its status line and headers).
 */
export const MAX_PREVIEW_HEAD_BYTES = 16 * 1024;

/**
 * The most redirects followed for one fetch; each is checked as the first address was.
 */
export const MAX_PREVIEW_REDIRECTS = 3;

/**
 * The longest a preview address may be.
 */
export const MAX_PREVIEW_ADDRESS = 2_048;

/**
 * The longest a page's title is kept, in characters.
 */
export const MAX_PREVIEW_TITLE = 300;

/**
 * The longest a page's description is kept, in characters.
 */
export const MAX_PREVIEW_DESCRIPTION = 1_000;

/**
 * Host names only a local network resolves, refused whatever they resolve to.
 */
const LOCAL_SUFFIXES = Object.freeze([
  "localhost",
  ".localhost",
  ".local",
  ".internal",
  ".lan",
  ".home.arpa",
  ".intranet",
  ".corp",
]);

/**
 * The address a preview may be fetched from, read from `href`, or null when it may not be: https
 * on its default port, no user name or password, a public host name or public IP literal, at
 * most `MAX_PREVIEW_ADDRESS` characters. The fragment is dropped, since it never reaches the host.
 */
export function previewTarget(href: unknown): URL | null {
  if (typeof href !== "string" || href.length === 0 || href.length > MAX_PREVIEW_ADDRESS) {
    return null;
  }
  if (!URL.canParse(href)) return null;
  const url = new URL(href);
  if (url.protocol !== "https:" || url.port !== "" || url.username !== "" || url.password !== "") {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (!publicHostName(host)) return null;
  url.hash = "";
  return url;
}

/**
 * Whether a URL's host name may be asked for: an IP literal that is public, or a name of at least
 * two labels that no local network alone resolves.
 */
function publicHostName(host: string): boolean {
  if (host.startsWith("[") && host.endsWith("]")) return isPublicAddress(host.slice(1, -1));
  if (/^[0-9.]+$/.test(host)) return isPublicAddress(host);
  if (!host.includes(".") || host.endsWith(".")) return false;
  return !LOCAL_SUFFIXES.some((suffix) =>
    host === suffix.replace(/^\./, "") || host.endsWith(suffix)
  );
}

/**
 * Whether a connection's peer address is public: an IPv4 or IPv6 address outside every range a
 * preview must never reach. Anything that does not read as an address is not public.
 */
export function isPublicAddress(address: string): boolean {
  const v4 = readIpv4(address);
  if (v4 !== null) return publicIpv4(v4);
  const v6 = readIpv6(address);
  return v6 !== null && publicIpv6(v6);
}

/**
 * The four parts of a dotted IPv4 address, or null.
 */
function readIpv4(address: string): readonly number[] | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  const numbers = parts.map((part) => /^(0|[1-9][0-9]{0,2})$/.test(part) ? Number(part) : -1);
  return numbers.every((part) => part >= 0 && part <= 255) ? numbers : null;
}

/**
 * IPv4 ranges never reached, each as its first two parts' test.
 */
function publicIpv4(parts: readonly number[]): boolean {
  const [a = 0, b = 0, c = 0] = parts;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false; // this network, private, loopback, multicast, reserved
  if (a === 100 && b >= 64 && b <= 127) return false; // shared address space
  if (a === 169 && b === 254) return false; // link-local, the cloud metadata address
  if (a === 172 && b >= 16 && b <= 31) return false; // private
  if (a === 192 && b === 168) return false; // private
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false; // protocol assignments, documentation
  if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
  if (a === 198 && b === 51 && c === 100) return false; // documentation
  if (a === 203 && b === 0 && c === 113) return false; // documentation
  return true;
}

/**
 * The eight 16 bit groups of an IPv6 address, an IPv4 tail read into the last two, or null. A
 * zone (`%eth0`) is no public address.
 */
function readIpv6(address: string): readonly number[] | null {
  if (address.includes("%") || !address.includes(":")) return null;
  let text = address.toLowerCase();
  // A dotted IPv4 tail (`::ffff:1.2.3.4`) is rewritten as the two groups it stands for.
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (tail !== null) {
    const v4 = readIpv4(tail[1] ?? "");
    if (v4 === null) return null;
    const [a = 0, b = 0, c = 0, d = 0] = v4;
    text = `${text.slice(0, -(tail[1] ?? "").length)}${((a << 8) | b).toString(16)}:${
      ((c << 8) | d).toString(16)
    }`;
  }
  // `::` stands for as many zero groups as make eight; it may appear once.
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const groups = (half: string) => half === "" ? [] : half.split(":");
  const head = groups(halves[0] ?? "");
  const rest = halves.length === 2 ? groups(halves[1] ?? "") : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? head.length !== 8 : missing < 1) return null;
  const all = [
    ...head,
    ...Array.from({ length: halves.length === 2 ? missing : 0 }, () => "0"),
    ...rest,
  ];
  const numbers = all.map((group) => /^[0-9a-f]{1,4}$/.test(group) ? parseInt(group, 16) : -1);
  return numbers.length === 8 && numbers.every((group) => group >= 0) ? numbers : null;
}

/**
 * IPv6 ranges never reached; an IPv4 address carried in IPv6 is read as the IPv4 address.
 */
function publicIpv6(groups: readonly number[]): boolean {
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = groups;
  const zeroHead = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0;
  if (zeroHead && (g5 === 0 || g5 === 0xffff)) {
    // Unspecified, loopback, IPv4-compatible and IPv4-mapped: read as the IPv4 address.
    if (g5 === 0 && g6 === 0 && g7 <= 1) return false;
    return publicIpv4([g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff]);
  }
  // NAT64 is exactly 64:ff9b::/96, read as its IPv4; the rest of 64:ff9b::/16, the local-use
  // 64:ff9b:1::/48 among it, is refused (security review L3).
  if (g0 === 0x64 && g1 === 0xff9b) {
    const wellKnown = g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0;
    return wellKnown && publicIpv4([g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff]);
  }
  if ((g0 & 0xfe00) === 0xfc00) return false; // unique local, the cloud metadata fd00:ec2::254 among them
  if ((g0 & 0xffc0) === 0xfe80 || (g0 & 0xffc0) === 0xfec0) return false; // link-local, site-local
  if ((g0 & 0xff00) === 0xff00) return false; // multicast
  if (g0 === 0x2001 && g1 === 0x0db8) return false; // documentation
  if ((g0 & 0xfff0) === 0x3ff0) return false; // documentation, 3fff::/20
  if (g0 === 0x2002) return publicIpv4([g1 >> 8, g1 & 0xff, g2 >> 8, g2 & 0xff]); // 6to4
  if (g0 === 0x2001 && g1 === 0) return false; // Teredo
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return false; // discard only
  return (g0 & 0xe000) === 0x2000; // global unicast
}

/**
 * What a page says about itself in its tags, read as untrusted text.
 */
export interface PageTags {
  readonly title: string;
  readonly description: string;
  /**
   * The picture's address, checked as a preview address of its own, or null for none.
   */
  readonly picture: string | null;
}

/**
 * A page's Open Graph title, description and picture, read from its first `MAX_PREVIEW_PAGE_BYTES`
 * as text: `og:title`, else `twitter:title`, else `<title>`; `og:description`, else
 * `twitter:description`, else `description`; `og:image`, else `twitter:image`, resolved against
 * `base` and kept only when it is a preview address itself. Each value is made plain text and
 * capped; no markup is ever kept.
 */
export function readPageTags(html: string, base: URL): PageTags {
  const head = html.length > MAX_PREVIEW_PAGE_BYTES ? html.slice(0, MAX_PREVIEW_PAGE_BYTES) : html;
  const metas = metaTags(head);
  const first = (...names: string[]) =>
    names.map((name) => metas.get(name)).find((value) => value !== undefined) ?? "";
  const titleTag = titleText(head);
  const title = plainPreviewText(
    decodeEntities(first("og:title", "twitter:title") || titleTag),
    MAX_PREVIEW_TITLE,
  );
  const description = plainPreviewText(
    decodeEntities(first("og:description", "twitter:description", "description")),
    MAX_PREVIEW_DESCRIPTION,
  );
  const raw = decodeEntities(
    first("og:image:secure_url", "og:image", "og:image:url", "twitter:image"),
  );
  return { title, description, picture: pictureAddress(raw, base) };
}

/**
 * A picture's address resolved against the page, kept only when it is a preview address itself.
 */
function pictureAddress(raw: string, base: URL): string | null {
  if (raw === "" || raw.length > MAX_PREVIEW_ADDRESS || !URL.canParse(raw, base)) return null;
  return previewTarget(new URL(raw, base).href)?.href ?? null;
}

/**
 * The page's `<meta>` tags by their `property` or `name`, lowercased, the first of each kept, at
 * most 200 tags read.
 */
function metaTags(html: string): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  const lower = html.toLowerCase();
  let from = 0;
  for (let count = 0; count < 200; count++) {
    const start = lower.indexOf("<meta", from);
    if (start < 0) break;
    // The tag ends at the first `>` outside a quoted value, within `MAX_TAG` characters; a tag
    // that does not end there is passed over whole, so each character is read about once.
    const end = tagEnd(html, start + 5);
    if (end < 0) {
      from = Math.min(html.length, start + 5 + MAX_TAG);
      continue;
    }
    const attributes = readAttributes(html.slice(start + 5, end));
    const key = (attributes.get("property") ?? attributes.get("name") ?? "").toLowerCase();
    const content = attributes.get("content");
    if (key !== "" && content !== undefined && !found.has(key)) found.set(key, content);
    from = end + 1;
  }
  return found;
}

/**
 * The longest a `<meta>` tag is read, in characters.
 */
const MAX_TAG = 4_000;

/**
 * Where the tag that starts before `from` ends: the first `>` outside a quoted value, at most
 * `MAX_TAG` characters on, or -1 when it does not end there.
 */
function tagEnd(html: string, from: number): number {
  let quote = "";
  const last = Math.min(html.length, from + MAX_TAG);
  for (let at = from; at < last; at++) {
    const char = html[at];
    if (quote !== "") {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === ">") {
      return at;
    }
  }
  return -1;
}

/**
 * A tag's attributes by lowercased name, quoted or not.
 */
function readAttributes(text: string): ReadonlyMap<string, string> {
  const attributes = new Map<string, string>();
  let at = 0;
  // One pass: a name, then `=` and a quoted or bare value; anything else is stepped over, so each
  // character is read once (security review L1).
  while (at < text.length) {
    const nameStart = at;
    while (at < text.length && /[a-zA-Z:_-]/.test(text[at] ?? "")) at++;
    if (at === nameStart) {
      at++;
      continue;
    }
    const name = text.slice(nameStart, at).toLowerCase();
    while (at < text.length && /\s/.test(text[at] ?? "")) at++;
    if (text[at] !== "=") continue;
    at++;
    while (at < text.length && /\s/.test(text[at] ?? "")) at++;
    const value = readValue(text, at);
    at = value.end;
    if (!attributes.has(name)) attributes.set(name, value.text);
  }
  return attributes;
}

/**
 * An attribute's value starting at `at`: quoted, to its closing quote or the end, or bare, to the
 * next space, quote or `>`; and where reading goes on after it.
 */
function readValue(text: string, at: number): { readonly text: string; readonly end: number } {
  const quote = text[at];
  if (quote === '"' || quote === "'") {
    const close = text.indexOf(quote, at + 1);
    const end = close < 0 ? text.length : close;
    return { text: text.slice(at + 1, end), end: end + 1 };
  }
  let end = at;
  while (end < text.length && !/[\s"'>]/.test(text[end] ?? "")) end++;
  return { text: text.slice(at, end), end: Math.max(end, at + 1) };
}

/**
 * The text of a page's first `<title>`, found with `indexOf` alone (security review M2): its `>`
 * within `MAX_TAG` characters and its `</title` within 2,000 after that; "" for none.
 */
function titleText(html: string): string {
  const lower = html.toLowerCase();
  const start = lower.indexOf("<title");
  if (start < 0) return "";
  const open = lower.indexOf(">", start + 6);
  if (open < 0 || open - start > MAX_TAG) return "";
  const close = lower.indexOf("</title", open + 1);
  if (close < 0 || close - open > 2_000) return "";
  return html.slice(open + 1, close);
}

/**
 * The named and numbered character references a tag's value holds, read as the characters they
 * name; any other `&` is left as it is. A number past Unicode reads as nothing.
 */
export function decodeEntities(text: string): string {
  const named: Readonly<Record<string, string>> = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " ",
  };
  return text.replace(
    /&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z]{2,8});/g,
    (whole, body: string) => {
      if (body.startsWith("#")) {
        const code = body[1] === "x" || body[1] === "X"
          ? parseInt(body.slice(2), 16)
          : Number(body.slice(1));
        return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
          ? String.fromCodePoint(code)
          : "";
      }
      return Object.hasOwn(named, body.toLowerCase()) ? named[body.toLowerCase()] ?? whole : whole;
    },
  );
}

/**
 * The longest a site's name is kept, in characters.
 */
export const MAX_PREVIEW_SITE = 253;

/**
 * A page's preview as the core keeps and answers it (ADR-0433 §9): its title, description and site
 * as plain text, its picture as bytes the core checked (PNG, JPEG or WebP), and when it was
 * fetched. The picture is this device's alone; the text may also be on the block, which wins.
 */
export const LINK_PREVIEW = object({
  title: text({ max: MAX_PREVIEW_TITLE }),
  description: text({ max: MAX_PREVIEW_DESCRIPTION }),
  site: text({ max: MAX_PREVIEW_SITE }),
  picture: nullable(EMBED_PICTURE),
  fetched: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
});

/**
 * A page's preview, typed from `LINK_PREVIEW`.
 */
export type LinkPreviewView = InferReadonly<typeof LINK_PREVIEW>;

/**
 * What `app.link.preview` answers: the preview kept or fetched, or null for none.
 */
export const LINK_PREVIEW_READ = object({ preview: nullable(LINK_PREVIEW) });

/**
 * How a preview may be read (ADR-0433 §10, security review M3): `cached` reads only what this
 * device keeps and never fetches, for a link someone else or an agent added; `auto` fetches once
 * when nothing is kept or what is kept is older than seven days, for a link the person on this
 * device added; `refresh` fetches again because the person asked.
 */
export const LINK_PREVIEW_MODES = Object.freeze(["cached", "auto", "refresh"] as const);

/**
 * One of `LINK_PREVIEW_MODES`.
 */
export type LinkPreviewMode = (typeof LINK_PREVIEW_MODES)[number];

/**
 * The mode a preview is read in, for a mode read from outside: `cached` for anything that is not
 * one, so a hostile value never makes a device fetch.
 */
export function readPreviewMode(value: unknown): LinkPreviewMode {
  return LINK_PREVIEW_MODES.find((mode) => mode === value) ?? "cached";
}

/**
 * Whether a preview kept since `fetched` is still fresh at `now`: seven days.
 */
export const LINK_PREVIEW_FRESH_MS = 7 * 24 * 60 * 60_000;

/**
 * The cache's room on this device, in bytes: least recently used previews go first past it.
 */
export const LINK_PREVIEW_CACHE_BYTES = 200 * 1024 * 1024;

/**
 * A preview mode as a command's input carries it.
 */
export const LINK_PREVIEW_MODE = oneOf(LINK_PREVIEW_MODES);
