/**
 * @module
 * Fetching a web page's preview inside a link preview worker (ADR-0433): the worker is fenced to
 * one host, and this is the only code in it that reaches the network. It speaks HTTP/1.1 itself,
 * rather than through `fetch`, over a plain TCP connection whose peer address it checks before it
 * starts TLS, so a name that resolves to a loopback, private, link-local or metadata address, or
 * that answers a second lookup differently, receives no byte at all, not even a ClientHello
 * (`isPublicAddress`, security review M1). Everything else it reads is bounded and untrusted.
 *
 * - https only, on port 443, to the worker's one host; a redirect to any other host, scheme or
 *   port is refused, and at most `MAX_PREVIEW_REDIRECTS` are followed, each checked again.
 * - No cookies, no referrer, no credentials, no stored state: each request is built here with a
 *   fixed set of headers and nothing the person's other browsing holds.
 * - A response's head is at most `MAX_PREVIEW_HEAD_BYTES`, a page at most
 *   `MAX_PREVIEW_PAGE_BYTES`, a picture at most `MAX_EMBED_PICTURE_BYTES`; the whole fetch at most
 *   `EMBED_PREVIEW_TIMEOUT_MS`.
 * - A page must say it is HTML; a picture must say it is PNG, JPEG, WebP or GIF and its first bytes
 *   must be that format (`checkedPicture`); nothing fetched is ever run.
 */
import {
  ArgumentError,
  FormatError,
  IOError,
  LimitExceededError,
  NotSupportedError,
  TimeoutError,
  UnauthorizedError,
} from "@notorious/validation/errors";
import {
  EMBED_PICTURE_TYPES,
  EMBED_PREVIEW_TIMEOUT_MS,
  MAX_EMBED_PICTURE_BYTES,
} from "@notorious/protocol";
import {
  isPublicAddress,
  MAX_PREVIEW_HEAD_BYTES,
  MAX_PREVIEW_PAGE_BYTES,
  MAX_PREVIEW_REDIRECTS,
  type PageTags,
  previewTarget,
  readPageTags,
} from "@notorious/protocol/linkPreview";
import { checkedPicture, type FetchedPicture } from "./embedPreviewFetch.ts";

/**
 * A connection to a host on port 443: the address it reached, and its bytes each way.
 */
export interface PreviewConnection {
  /**
   * The peer address the connection reached, as an IP address.
   */
  readonly peer: string;
  read(buffer: Uint8Array): Promise<number | null>;
  write(bytes: Uint8Array): Promise<number>;
  /**
   * Starts TLS over the plain connection, verifying the host's certificate against its name. It is
   * called only after the peer was checked, so before it the connection has carried no byte at
   * all: no ClientHello reaches a refused peer (security review M1).
   */
  secure(): Promise<void>;
  close(): void;
}

/**
 * Opens a connection to `host` on port 443; the tests pass their own.
 */
export type PreviewConnect = (host: string) => Promise<PreviewConnection>;

/**
 * A response as read: its status, its headers by lowercased name and its body.
 */
export interface PreviewResponse {
  readonly status: number;
  readonly headers: ReadonlyMap<string, string>;
  readonly body: Uint8Array;
}

/**
 * Connections to a host's `port` as the app makes them: plain TCP first, whose peer the fetch
 * checks before anything is sent, then TLS started over it with the host's name for its
 * certificate (`Deno.startTls`). The worker's one `<host>:443` permission covers both.
 */
export function tlsConnect(port: number): PreviewConnect {
  return async (host) => {
    const tcp = await Deno.connect({ hostname: host, port });
    let current: Deno.Conn = tcp;
    return {
      peer: tcp.remoteAddr.hostname,
      read: (buffer) => current.read(buffer),
      write: (bytes) => current.write(bytes),
      secure: async () => {
        const tls = await Deno.startTls(tcp, { hostname: host });
        await tls.handshake();
        current = tls;
      },
      close: () => {
        try {
          current.close();
        } catch (error) {
          // A connection already closed by the peer is closed: nothing is left to let go.
          if (!(error instanceof Deno.errors.BadResource)) throw error;
        }
      },
    };
  };
}

/**
 * The connection the app makes: TCP to the host's port 443, checked, then TLS.
 */
export const TLS_CONNECT: PreviewConnect = tlsConnect(443);

/**
 * The request for `url`, as bytes: GET with a fixed set of headers, no cookie, no referrer, no
 * credential and the connection closed after the answer.
 */
export function requestBytes(url: URL, accept: string): Uint8Array {
  const path = `${url.pathname}${url.search}`;
  const lines = [
    `GET ${path === "" ? "/" : path} HTTP/1.1`,
    `Host: ${url.hostname}`,
    "User-Agent: Notorious link preview",
    `Accept: ${accept}`,
    "Accept-Encoding: identity",
    "Connection: close",
    "",
    "",
  ];
  return new TextEncoder().encode(lines.join("\r\n"));
}

/**
 * Reads `url` once over `connect`: refused before any request when the connection's peer is not a
 * public address, and bounded by `limit` body bytes.
 */
export async function getOnce(
  url: URL,
  connect: PreviewConnect,
  accept: string,
  limit: number,
): Promise<PreviewResponse> {
  const connection = await connect(url.hostname);
  try {
    // The peer is checked on the connection itself, after the name resolved: DNS rebinding and
    // names that point inside reach nothing, and no byte of the request is sent to them.
    if (!isPublicAddress(connection.peer)) {
      throw new UnauthorizedError({ message: "the link's host is not a public address" });
    }
    await connection.secure();
    await writeAll(connection, requestBytes(url, accept));
    return await readResponse(connection, limit);
  } finally {
    connection.close();
  }
}

/**
 * Writes every byte of `bytes`.
 */
async function writeAll(connection: PreviewConnection, bytes: Uint8Array): Promise<void> {
  let at = 0;
  while (at < bytes.length) at += await connection.write(bytes.subarray(at));
}

/**
 * Reads a response: its head to the blank line, at most `MAX_PREVIEW_HEAD_BYTES`, then its body by
 * its length, by its chunks or to the end, at most `limit` bytes.
 */
export async function readResponse(
  connection: PreviewConnection,
  limit: number,
): Promise<PreviewResponse> {
  const stream = new ByteReader(connection, MAX_PREVIEW_HEAD_BYTES + limit + 64 * 1024);
  const head = await stream.until(new Uint8Array([13, 10, 13, 10]), MAX_PREVIEW_HEAD_BYTES);
  const { status, headers } = readHead(new TextDecoder().decode(head));
  const encoding = (headers.get("transfer-encoding") ?? "").toLowerCase();
  if (encoding !== "" && encoding !== "chunked") {
    throw new NotSupportedError({ message: "the host answered in a coding previews do not read" });
  }
  const length = headers.get("content-length");
  if (encoding === "chunked") return { status, headers, body: await readChunks(stream, limit) };
  if (length !== undefined) {
    const size = /^[0-9]{1,12}$/.test(length) ? Number(length) : Number.NaN;
    if (!Number.isFinite(size)) {
      throw new FormatError({ message: "the answer's length is no number" });
    }
    if (size > limit) throw tooLarge(limit);
    return { status, headers, body: await stream.exactly(size) };
  }
  return { status, headers, body: await stream.rest(limit) };
}

/**
 * A response head read: its status and its headers by lowercased name, the first of each kept. A
 * head that is not HTTP/1.x is refused.
 */
export function readHead(text: string): { status: number; headers: Map<string, string> } {
  const [statusLine = "", ...lines] = text.split("\r\n");
  const status = /^HTTP\/1\.[01] ([1-5][0-9]{2})(?: .*)?$/.exec(statusLine)?.[1];
  if (status === undefined) throw new FormatError({ message: "the host's answer is not HTTP" });
  const headers = new Map<string, string>();
  for (const line of lines) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    if (!headers.has(name)) headers.set(name, line.slice(colon + 1).trim());
  }
  return { status: Number(status), headers };
}

/**
 * A chunked body, each chunk's size read and counted against `limit`.
 */
async function readChunks(stream: ByteReader, limit: number): Promise<Uint8Array> {
  const pieces: Uint8Array[] = [];
  let size = 0;
  for (let count = 0; count < 100_000; count++) {
    const line = new TextDecoder().decode(await stream.until(new Uint8Array([13, 10]), 128));
    const chunk = parseInt(line.split(";")[0]?.trim() ?? "", 16);
    if (!Number.isFinite(chunk) || chunk < 0) {
      throw new FormatError({ message: "a chunk's size is no number" });
    }
    if (chunk === 0) return joined(pieces, size);
    size += chunk;
    if (size > limit) throw tooLarge(limit);
    pieces.push(await stream.exactly(chunk));
    await stream.exactly(2);
  }
  throw new FormatError({ message: "the answer has too many chunks" });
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
 * `pieces` as one array of `size` bytes.
 */
function joined(pieces: readonly Uint8Array[], size: number): Uint8Array {
  const whole = new Uint8Array(size);
  let at = 0;
  for (const piece of pieces) {
    whole.set(piece, at);
    at += piece.byteLength;
  }
  return whole;
}

/**
 * Bytes read from a connection as they are asked for, never more than `budget` in all.
 */
class ByteReader {
  readonly #connection: PreviewConnection;
  readonly #budget: number;
  #buffer: Uint8Array = new Uint8Array(0);
  #read = 0;
  #ended = false;

  constructor(connection: PreviewConnection, budget: number) {
    this.#connection = connection;
    this.#budget = budget;
  }

  /**
   * Reads more from the connection into the buffer; false at its end.
   */
  async #more(): Promise<boolean> {
    if (this.#ended) return false;
    const chunk = new Uint8Array(16 * 1024);
    const count = await this.#connection.read(chunk);
    if (count === null) {
      this.#ended = true;
      return false;
    }
    this.#read += count;
    if (this.#read > this.#budget) throw tooLarge(this.#budget);
    this.#buffer = joined([this.#buffer, chunk.subarray(0, count)], this.#buffer.length + count);
    return true;
  }

  /**
   * The bytes up to `mark`, the mark taken off and left out, at most `max` before it.
   */
  async until(mark: Uint8Array, max: number): Promise<Uint8Array> {
    for (;;) {
      const at = indexOf(this.#buffer, mark);
      if (at > max) throw tooLarge(max);
      if (at >= 0) return this.#take(at, mark.length);
      if (this.#buffer.length > max) throw tooLarge(max);
      if (!(await this.#more())) {
        throw new IOError({ message: "the host closed early", part: "core" });
      }
    }
  }

  /**
   * Exactly `count` bytes.
   */
  async exactly(count: number): Promise<Uint8Array> {
    while (this.#buffer.length < count) {
      if (!(await this.#more())) {
        throw new IOError({ message: "the host closed early", part: "core" });
      }
    }
    return this.#take(count, 0);
  }

  /**
   * Every byte to the connection's end, at most `limit`.
   */
  async rest(limit: number): Promise<Uint8Array> {
    while (await this.#more()) {
      if (this.#buffer.length > limit) throw tooLarge(limit);
    }
    if (this.#buffer.length > limit) throw tooLarge(limit);
    return this.#take(this.#buffer.length, 0);
  }

  /**
   * Takes `count` bytes off the front, and `skip` more after them.
   */
  #take(count: number, skip: number): Uint8Array {
    const taken = this.#buffer.slice(0, count);
    this.#buffer = this.#buffer.slice(count + skip);
    return taken;
  }
}

/**
 * Where `mark` first starts in `bytes`, or -1.
 */
function indexOf(bytes: Uint8Array, mark: Uint8Array): number {
  outer: for (let at = 0; at + mark.length <= bytes.length; at++) {
    for (let each = 0; each < mark.length; each++) {
      if (bytes[at + each] !== mark[each]) continue outer;
    }
    return at;
  }
  return -1;
}

/**
 * Reads `href` following at most `MAX_PREVIEW_REDIRECTS` redirects, each to the same host, https
 * and port 443, checked as a preview address again; a 2xx answer only, its media type accepted by
 * `accepts`.
 */
export async function getFollowing(
  href: string,
  connect: PreviewConnect,
  accept: string,
  accepts: (type: string) => boolean,
  limit: number,
): Promise<{ readonly url: URL; readonly type: string; readonly body: Uint8Array }> {
  let url = previewTarget(href);
  if (url === null) {
    throw new ArgumentError({ message: "the link may not be fetched for a preview" });
  }
  const host = url.hostname;
  // Each hop is a new connection with its peer checked again; a redirect only names the next one.
  for (let hop = 0; hop <= MAX_PREVIEW_REDIRECTS; hop++) {
    const answer = await getOnce(url, connect, accept, limit);
    if (answer.status >= 300 && answer.status < 400) {
      url = redirected(url, answer.headers.get("location"), host);
      continue;
    }
    if (answer.status < 200 || answer.status >= 300) {
      throw new IOError({
        message: `the host answered ${answer.status}`,
        part: "core",
        context: { status: answer.status },
      });
    }
    // Only the media type counts, its parameters (a charset) set aside.
    const type = (answer.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ??
      "";
    if (!accepts(type)) {
      throw new NotSupportedError({ message: "the host answered something else than was asked" });
    }
    return { url, type, body: answer.body };
  }
  throw new LimitExceededError({
    message: "the link redirects too often",
    context: { limit: MAX_PREVIEW_REDIRECTS },
  });
}

/**
 * Where a redirect leads, checked as a preview address and kept to the same host, or refused.
 */
function redirected(from: URL, location: string | undefined, host: string): URL {
  if (location === undefined || location.trim() === "" || !URL.canParse(location, from)) {
    throw new FormatError({ message: "a redirect names no address" });
  }
  const next = previewTarget(new URL(location, from).href);
  if (next === null || next.hostname !== host) {
    throw new UnauthorizedError({ message: "a redirect leads off the link's host" });
  }
  return next;
}

/**
 * A page's preview tags: its title, description and picture address, read from its HTML.
 */
export function fetchPageTags(
  href: string,
  connect: PreviewConnect = TLS_CONNECT,
): Promise<PageTags> {
  // The page is read and its tags parsed inside the one deadline (security review M2).
  return withDeadline(
    getFollowing(
      href,
      connect,
      "text/html",
      (type) => type === "text/html" || type === "application/xhtml+xml",
      MAX_PREVIEW_PAGE_BYTES,
    ).then((page) =>
      readPageTags(new TextDecoder("utf-8", { fatal: false }).decode(page.body), page.url)
    ),
  );
}

/**
 * The picture types a page's preview may be: PNG, JPEG and WebP. GIF is left out, since a GIF's
 * frames may each declare a size past the one its header gives (security review L2).
 */
export const PAGE_PICTURE_TYPES = Object.freeze(
  EMBED_PICTURE_TYPES.filter((type) => type !== "image/gif"),
);

/**
 * A preview's picture: the bytes at `href` when they say they are PNG, JPEG or WebP and their
 * first bytes are that format, within the size and side limits; refused otherwise.
 */
export async function fetchPreviewPicture(
  href: string,
  connect: PreviewConnect = TLS_CONNECT,
): Promise<FetchedPicture> {
  const answer = await withDeadline(
    getFollowing(
      href,
      connect,
      PAGE_PICTURE_TYPES.join(", "),
      (type) => PAGE_PICTURE_TYPES.some((known) => known === type),
      MAX_EMBED_PICTURE_BYTES,
    ),
  );
  const picture = checkedPicture(answer.body, answer.type);
  if (picture === null || picture.type === "image/gif") {
    throw new FormatError({ message: "the picture is not the format it says" });
  }
  return picture;
}

/**
 * `work`, refused when it takes longer than `EMBED_PREVIEW_TIMEOUT_MS`.
 */
async function withDeadline<T>(
  work: Promise<T>,
  ms: number = EMBED_PREVIEW_TIMEOUT_MS,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new TimeoutError({ message: "the preview took too long", context: { ms } })),
      ms,
    );
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}
