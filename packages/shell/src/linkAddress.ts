/**
 * @module
 * The address a link adapter hands to the system (#226, ADR-0119, ADR-0676). Every adapter that
 * opens a link calls `linkAddressBytes` first, so the rule is one rule: only a web page or an
 * email address in the form `readHref` keeps, with nothing a native call could read as the end of
 * the text. The dialog worker has checked the address once already; this is the adapter's own
 * refusal, so no caller of an adapter can reach the system with anything else.
 */
import { readHref } from "@notorious/protocol";
import { ArgumentError } from "@notorious/validation/errors";

/**
 * What an adapter says of an address it will not pass on. It names no address.
 */
export const LINK_REFUSED = "Notorious opens only web pages and email addresses in other programs";

/**
 * True for an address an adapter may open: `https:`, `http:` or `mailto:`, exactly as `readHref`
 * keeps it. A block link, another scheme, a name or password in the address, a space, a control
 * character (a NUL among them) and a look-alike or reordering mark are all refused there.
 */
export function isOpenableAddress(url: string): boolean {
  return readHref(url) === url && !url.startsWith("notorious:");
}

/**
 * The address as the bytes a C string holds: UTF-8 and one NUL at the end. Throws an
 * ArgumentError for an address `isOpenableAddress` refuses, before anything is allocated or
 * called.
 */
export function linkAddressBytes(url: string): Uint8Array {
  if (!isOpenableAddress(url)) throw new ArgumentError({ message: LINK_REFUSED, part: "shell" });
  const text = new TextEncoder().encode(url);
  const bytes = new Uint8Array(text.byteLength + 1);
  bytes.set(text);
  return bytes;
}
