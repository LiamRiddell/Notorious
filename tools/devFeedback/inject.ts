/**
 * @module
 * Puts the overlay into a page the development server or Storybook serves (ADR-0562). The page's
 * Content Security Policy lets only hashed scripts run and only its own address be fetched, so the
 * policy gains the feedback server's origin for scripts and for requests, and nothing else; the
 * page then gets one `<script src>` that loads the overlay from the server. The app's own page
 * source is never changed: this runs on the text the development server is about to send, and the
 * packaged app never calls it.
 */
import { ArgumentError } from "@notorious/validation/errors";
import { FEEDBACK_MARKER } from "./marker.ts";

/**
 * An origin the overlay may be loaded from.
 */
const SERVER_ORIGIN = /^http:\/\/127\.0\.0\.1:[0-9]{4,5}$/;

/**
 * A session token as the server makes it.
 */
const TOKEN = /^[0-9a-f]{32,128}$/;

/**
 * The element that loads the overlay: a plain script whose address names the server and carries
 * the token, which the overlay reads from its own address.
 */
export function overlayScriptTag(origin: string, token: string): string {
  if (!SERVER_ORIGIN.test(origin)) {
    throw new ArgumentError({ message: "the feedback origin is not a loopback address" });
  }
  if (!TOKEN.test(token)) throw new ArgumentError({ message: "the feedback token is not a token" });
  return `<script src="${origin}/overlay.js?token=${token}" data-${FEEDBACK_MARKER}="on"></script>`;
}

/**
 * A Content Security Policy with `origin` added to the sources of the directives in `names`. A
 * directive the policy lacks is left alone, since the page then falls back to its default, which
 * the policy does not name.
 */
export function widenPolicy(policy: string, origin: string, names: readonly string[]): string {
  return policy.split(";").map((part) => {
    const directive = part.trim().split(/\s+/)[0] ?? "";
    return names.includes(directive) ? `${part.trimEnd()} ${origin}` : part;
  }).join(";");
}

/**
 * The page with the overlay in it: the policy widened for the server, and the script before the
 * end of the body. A page with no policy (Storybook) gets the script alone.
 */
export function injectOverlay(html: string, origin: string, token: string): string {
  const tag = overlayScriptTag(origin, token);
  const widened = html.replace(
    /(<meta http-equiv="Content-Security-Policy" content=")([^"]*)(")/,
    (_whole, before: string, policy: string, after: string) =>
      `${before}${widenPolicy(policy, origin, ["script-src", "connect-src"])}${after}`,
  );
  const end = widened.lastIndexOf("</body>");
  return end === -1 ? `${widened}${tag}` : `${widened.slice(0, end)}${tag}\n${widened.slice(end)}`;
}
