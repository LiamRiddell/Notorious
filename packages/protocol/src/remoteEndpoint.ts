/**
 * @module
 * The rules for the address of a remote storage backend (#1447, #1424, ADR-0333), kept here so the
 * page's form, the core and the storage adapters read one set: the form says what is wrong as the
 * person types, the core refuses a backend before it keeps it, and the adapters
 * (`@notorious/storage/remote`, `parseRemoteEndpoint`) refuse it again before anything is sent.
 *
 * A person types or pastes the address, so it is read as hostile: it must be `https` (plain `http`
 * only to this machine, where a MinIO or a test server runs), it carries no user name or password
 * (credentials are given apart and kept in Credential Manager, never in an address that ends up in
 * a log), no query and no fragment (a pasted presigned address is refused rather than reused), and
 * its host is plain ASCII that does not imitate a known provider's domain (`s3.amazonaws.com` with
 * a Cyrillic letter for one `a`, `s3-amazonaws.com`, `amazonaws.com.example.net`). A refusal never
 * repeats the address, which may hold a secret.
 *
 * ```mermaid
 * flowchart LR
 *   TEXT["The address typed"] --> PARSE{"A web address, no hidden text, no dot step?"}
 *   PARSE -->|no| MALFORMED["malformed"]
 *   PARSE -->|yes| HOST{"Plain ASCII host, not a provider's look-alike?"}
 *   HOST -->|no| LOOK["look_alike_host"]
 *   HOST -->|yes| PARTS{"https, no sign-in, query, fragment or path where none belongs?"}
 *   PARTS -->|no| REFUSED["not_https, credentials_in_url, query_or_fragment, has_path"]
 *   PARTS -->|yes| OK["The endpoint"]
 * ```
 */

/**
 * Why an endpoint was refused.
 */
export type EndpointProblem =
  | "malformed"
  | "not_https"
  | "credentials_in_url"
  | "query_or_fragment"
  | "look_alike_host"
  | "has_path";

/**
 * An endpoint's refusal: the problem and a sentence that never repeats the address.
 */
export interface EndpointRefusal {
  readonly problem: EndpointProblem;
  readonly message: string;
}

/**
 * What an endpoint may hold beyond a host: an S3 endpoint is a host alone, while a WebDAV
 * endpoint names the folder the vault is kept in.
 */
export interface EndpointRules {
  /**
   * True when the endpoint may name a path (a WebDAV folder); false when it must be a host.
   */
  readonly allowPath: boolean;
}

/**
 * The longest endpoint read, in characters.
 */
export const MAX_ENDPOINT_LENGTH = 2048;

/**
 * Domains of the providers people bring, whose look-alikes are refused: a host that reads like
 * one of these but is not it or a host under it.
 */
export const KNOWN_PROVIDER_DOMAINS: readonly string[] = [
  "amazonaws.com",
  "r2.cloudflarestorage.com",
  "backblazeb2.com",
  "digitaloceanspaces.com",
  "wasabisys.com",
];

/**
 * The hosts of this machine, the only ones reached over plain `http`.
 */
export const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

// A host's name once the URL parser has read it: ASCII letters, digits, dots and hyphens, or a
// bracketed IPv6 address. Anything else (an underscore, a percent sign) is refused.
const HOST_NAME = /^(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[0-9a-f:.]+\])$/;

// A percent sign standing for a dot, a slash or a backslash, which the URL parser or a server may
// decode into a step out of the folder the endpoint names, and a `.` or `..` segment, which the
// parser would quietly resolve into another folder than the one written.
const ENCODED_STEP = /%(?:2e|2f|5c)/i;
const DOT_SEGMENT = /\/\.{1,2}(?:[/?#]|$)/;

/**
 * Text the URL parser would read in a way a person does not see: spaces, control characters and
 * backslashes, which some parsers take for slashes.
 */
const HIDDEN_TEXT = /[\s\p{Cc}\\]/u;

/**
 * The host as a reader skims it: lowercase, with the digits and letters that pass for others
 * replaced by them (`0` for `o`, `1` and `I`, which the parser lowercases to `i`, for `l`, `rn` for
 * `m`, `vv` for `w`), and hyphens and underscores read as dots.
 */
export function hostSkeleton(host: string): string {
  return host.toLowerCase()
    .replaceAll("0", "o")
    .replaceAll("1", "l")
    .replaceAll("i", "l")
    .replaceAll("rn", "m")
    .replaceAll("vv", "w")
    .replaceAll(/[-_]/g, ".");
}

/**
 * True when `host` reads like a known provider's domain without being it or a host under it.
 */
export function imitatesProvider(host: string): boolean {
  const skeleton = hostSkeleton(host);
  return KNOWN_PROVIDER_DOMAINS.some((domain) => {
    const genuine = host === domain || host.endsWith(`.${domain}`);
    return !genuine && skeleton.includes(hostSkeleton(domain));
  });
}

/**
 * The URL the text reads as, or the refusal of text that is not one or holds what a person
 * cannot see.
 */
function parseAddress(text: unknown): URL | EndpointRefusal {
  if (typeof text !== "string" || text.length === 0 || text.length > MAX_ENDPOINT_LENGTH) {
    return {
      problem: "malformed",
      message: `an endpoint is an address of 1 to ${MAX_ENDPOINT_LENGTH} characters`,
    };
  }
  if (HIDDEN_TEXT.test(text) || !URL.canParse(text)) {
    return { problem: "malformed", message: "the endpoint is not a web address" };
  }
  if (ENCODED_STEP.test(text) || DOT_SEGMENT.test(text)) {
    return {
      problem: "malformed",
      message: "the endpoint holds a dot segment or an encoded dot, slash or backslash",
    };
  }
  return new URL(text);
}

/**
 * The refusal of a host that is not plain ASCII or that imitates a known provider, or null.
 */
function hostRefusal(url: URL): EndpointRefusal | null {
  // The URL parser turns letters from other scripts into `xn--` labels, so a look-alike letter
  // shows up here as one.
  const labels = url.hostname.split(".");
  if (labels.some((label) => label.startsWith("xn--")) || url.hostname.endsWith(".")) {
    return {
      problem: "look_alike_host",
      message: "the endpoint's host holds letters outside plain ASCII, which can imitate another " +
        "host",
    };
  }
  if (!HOST_NAME.test(url.hostname)) {
    return { problem: "malformed", message: "the endpoint's host is not a host name" };
  }
  if (imitatesProvider(url.hostname)) {
    return {
      problem: "look_alike_host",
      message: `${url.hostname} reads like a storage provider's domain but is not one of its hosts`,
    };
  }
  return null;
}

/**
 * The refusal of the parts of an address an endpoint never holds: a scheme other than `https`
 * (plain `http` only to this machine), credentials, a query, a fragment and, where the rules say,
 * a path. Null when it holds none.
 */
function partsRefusal(url: URL, loopback: boolean, rules: EndpointRules): EndpointRefusal | null {
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    return {
      problem: "not_https",
      message: "an endpoint is an https address; plain http reaches only this computer",
    };
  }
  if (url.username !== "" || url.password !== "") {
    return {
      problem: "credentials_in_url",
      message: "the endpoint holds a user name or password; give credentials apart from the " +
        "address",
    };
  }
  if (url.search !== "" || url.hash !== "") {
    return {
      problem: "query_or_fragment",
      message: "the endpoint holds a query or a fragment, which an endpoint never has",
    };
  }
  if (!rules.allowPath && url.pathname !== "/") {
    return { problem: "has_path", message: "this endpoint is a host alone, with no path" };
  }
  return null;
}

/**
 * Reads an endpoint a person gave: its address, with a path that ends in `/`, and whether it is
 * this machine; or the refusal naming the problem, which never repeats the address.
 */
export function readRemoteEndpoint(
  text: unknown,
  rules: EndpointRules,
): { readonly url: URL; readonly loopback: boolean } | EndpointRefusal {
  const url = parseAddress(text);
  if (!(url instanceof URL)) return url;
  const host = hostRefusal(url);
  if (host !== null) return host;
  const loopback = LOOPBACK_HOSTS.has(url.hostname);
  const parts = partsRefusal(url, loopback, rules);
  if (parts !== null) return parts;
  if (!url.pathname.endsWith("/")) url.pathname = `${url.pathname}/`;
  return { url, loopback };
}

/**
 * The host and port an address is reached at, as Deno's network permission names them. A port
 * left out is the scheme's own, so a fence never holds a host with every port.
 */
export function hostAndPort(url: URL): string {
  const port = url.port === "" ? (url.protocol === "https:" ? "443" : "80") : url.port;
  return `${url.hostname}:${port}`;
}
