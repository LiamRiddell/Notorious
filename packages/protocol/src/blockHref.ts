/**
 * @module
 * What a block may link to with Link to (#226, ADR-0119): a web page (`https:` or `http:`), an
 * email address (`mailto:`), or blocks of a board (a block link, ADR-0118), at most MAX_HREF
 * characters. `readHref` is the one check, in the model, the server, the commands and the page;
 * it answers the address as it is stored, a web address in its normal form, its host in ASCII
 * (punycode), so a look-alike host reads as what it is. Anything else is refused: another scheme
 * (`javascript:`, `data:`, `file:`), a name and password in the address, spaces, controls, or a
 * host that is not one.
 *
 * ```mermaid
 * flowchart LR
 *   TEXT["Typed or pasted text"] --> READ["readHref"]
 *   READ -->|"block link"| LINK["notorious://boards/…/blocks/…"]
 *   READ -->|"https, http, mailto"| WEB["URL, host in ASCII"]
 *   READ -->|"anything else"| NONE["undefined"]
 * ```
 */
import { readBlockLink } from "./blockLink.ts";
import { readCommentLink } from "./commentLink.ts";
import { boolean, object, text } from "./schema.ts";

/**
 * The longest address a block may link to.
 */
export const MAX_HREF = 2_048;

/**
 * The schemes a web link may use.
 */
export const HREF_SCHEMES: ReadonlySet<string> = new Set(["https:", "http:", "mailto:"]);

/**
 * Whether text holds a control character, a space or a mark that reorders text.
 */
function hasHidden(text: string): boolean {
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 0x20 || (code >= 0x7f && code <= 0x9f)) return true;
    if ((code >= 0x200b && code <= 0x200f) || (code >= 0x202a && code <= 0x202e)) return true;
    if ((code >= 0x2066 && code <= 0x2069) || code === 0xfeff) return true;
  }
  return false;
}

/**
 * The address `value` names as a block stores it, or undefined when a block may not link to it.
 * Surrounding whitespace, as a paste carries, is allowed.
 */
export function readHref(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > MAX_HREF + 64) return undefined;
  const text = value.trim();
  if (text === "" || text.length > MAX_HREF || hasHidden(text)) return undefined;
  if (text.startsWith("notorious:")) {
    return readBlockLink(text) === undefined && readCommentLink(text) === undefined
      ? undefined
      : text;
  }
  // The URL standard refuses the text, which is the answer: no address.
  const url = URL.parse(text);
  if (url === null) return undefined;
  if (!HREF_SCHEMES.has(url.protocol) || url.username !== "" || url.password !== "") {
    return undefined;
  }
  if (url.protocol === "mailto:") return url.pathname.includes("@") ? url.href : undefined;
  if (url.hostname === "" || !text.toLowerCase().startsWith(`${url.protocol}//`)) return undefined;
  return url.href.length > MAX_HREF ? undefined : url.href;
}

/**
 * The site a web link goes to, its host in ASCII as the browser asks about it, or undefined for
 * an email address, a block link or anything that is no link.
 */
export function hrefSite(href: unknown): string | undefined {
  const read = readHref(href);
  if (read === undefined || !/^https?:/.test(read)) return undefined;
  return new URL(read).hostname;
}

/**
 * A block's link as messages carry it (#226): text of at most MAX_HREF characters, checked with
 * `readHref` where it is stored.
 */
export const HREF = text({
  max: MAX_HREF,
  description: "A web page, an email address or a block link",
});

/**
 * What `app.link.open` answers (#226): whether Windows opened the address.
 */
export const LINK_OPENED = object({ shown: boolean() });
