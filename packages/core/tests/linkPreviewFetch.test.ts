/**
 * @module
 * The link preview worker's fetch (ADR-0433), each refusal by name, over stand-in connections: a
 * connection whose peer is not public is closed before a byte of the request is sent; a request
 * carries no cookie, referrer or credential; redirects off the host, to http or past the cap are
 * refused; heads, pages and pictures past their limits are refused; a page that is not HTML and a
 * picture whose bytes are not the format it says are refused; and the worker's messages are read
 * through a schema and their addresses checked before any connection.
 */
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { MAX_EMBED_PICTURE_BYTES } from "@notorious/protocol";
import { MAX_PREVIEW_HEAD_BYTES, MAX_PREVIEW_PAGE_BYTES } from "@notorious/protocol/linkPreview";
import {
  fetchPageTags,
  fetchPreviewPicture,
  getOnce,
  type PreviewConnect,
  type PreviewConnection,
  readHead,
  tlsConnect,
} from "../src/linkPreviewFetch.ts";
import {
  failureReason,
  handleLinkPreviewMessage,
  type LinkPreviewReply,
} from "../src/linkPreviewHandler.ts";

/**
 * A 1 by 1 PNG.
 */
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (char) => char.charCodeAt(0),
);

/**
 * What a stand-in host saw: each request's text, by host.
 */
interface Seen {
  readonly requests: string[];
  readonly hosts: string[];
  handshakes: number;
  /**
   * Bytes written before TLS was started: always none.
   */
  plainBytes: number;
}

/**
 * A stand-in network: each host answers with its bytes from `answers` (one answer per connection,
 * in turn) from the peer address `peers` names, public by default.
 */
function network(
  answers: Record<string, Uint8Array[]>,
  peers: Record<string, string> = {},
): { connect: PreviewConnect; seen: Seen } {
  const seen: Seen = { requests: [], hosts: [], handshakes: 0, plainBytes: 0 };
  // Each connection plays its host's next answer back, a thousand bytes a read.
  const connect: PreviewConnect = (host) => {
    seen.hosts.push(host);
    const answer = answers[host]?.shift() ?? new Uint8Array();
    let at = 0;
    let secured = false;
    // What the fetch writes is kept, so a test can see that nothing was sent.
    const connection: PreviewConnection = {
      peer: peers[host] ?? "93.184.216.34",
      read: (buffer) => {
        if (at >= answer.length) return Promise.resolve(null);
        const count = Math.min(buffer.length, answer.length - at, 1000);
        buffer.set(answer.subarray(at, at + count));
        at += count;
        return Promise.resolve(count);
      },
      // As a real connection: nothing may be read or written in the clear before TLS starts.
      write: (bytes) => {
        if (!secured) seen.plainBytes += bytes.length;
        seen.requests.push(new TextDecoder().decode(bytes));
        return Promise.resolve(bytes.length);
      },
      secure: () => {
        seen.handshakes++;
        secured = true;
        return Promise.resolve();
      },
      close: () => {},
    };
    return Promise.resolve(connection);
  };
  return { connect, seen };
}

/**
 * An HTTP/1.1 answer as bytes.
 */
function answer(
  status: string,
  headers: Record<string, string>,
  body: Uint8Array | string = "",
): Uint8Array {
  const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
  const head = [
    `HTTP/1.1 ${status}`,
    ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`),
    "",
    "",
  ]
    .join("\r\n");
  const whole = new Uint8Array(head.length + bytes.length);
  whole.set(new TextEncoder().encode(head));
  whole.set(bytes, head.length);
  return whole;
}

const PAGE = `<html><head><meta property="og:title" content="Ferry times">
<meta property="og:description" content="Every sailing"><meta property="og:image" content="https://cdn.example.net/cover.png"></head></html>`;

Deno.test("link preview: a page's tags, asked with no cookie, referrer or credential", async () => {
  const { connect, seen } = network({
    "example.com": [
      answer("200 OK", {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Length": `${PAGE.length}`,
      }, PAGE),
    ],
  });
  // The tags come back read as text, the picture's address checked.
  const tags = await fetchPageTags("https://example.com/ferries?day=1#top", connect);
  assertEquals(tags, {
    title: "Ferry times",
    description: "Every sailing",
    picture: "https://cdn.example.net/cover.png",
  });
  // The request itself: the path and query only, and none of the headers a browser would add.
  const request = seen.requests.join("");
  assert(request.startsWith("GET /ferries?day=1 HTTP/1.1\r\nHost: example.com\r\n"), request);
  for (const header of ["cookie", "referer", "authorization", "origin"]) {
    assertFalse(request.toLowerCase().includes(`${header}:`), header);
  }
  assertFalse(request.includes("#top"), "the fragment never leaves");
});

Deno.test("link preview: a host whose address is inside gets no request at all", async () => {
  // The name is public; the address the connection reached is not, as after DNS rebinding.
  for (
    const peer of [
      "127.0.0.1",
      "10.0.0.5",
      "192.168.1.1",
      "169.254.169.254",
      "::1",
      "fd00:ec2::254",
      "::ffff:127.0.0.1",
    ]
  ) {
    const { connect, seen } = network({
      "example.com": [answer("200 OK", { "Content-Type": "text/html" }, PAGE)],
    }, {
      "example.com": peer,
    });
    await assertRejects(
      () => fetchPageTags("https://example.com/", connect),
      Error,
      "not a public address",
    );
    assertEquals(seen.requests, [], `${peer}: nothing sent`);
    assertEquals(seen.handshakes, 0, `${peer}: no handshake`);
  }
});

Deno.test("link preview: an address that is not a preview address connects nowhere", async () => {
  const { connect, seen } = network({});
  for (
    const href of [
      "http://example.com/",
      "https://localhost/",
      "https://127.0.0.1/",
      "https://example.com:8443/",
      "javascript:alert(1)",
    ]
  ) {
    await assertRejects(() => fetchPageTags(href, connect), Error, "may not be fetched");
  }
  assertEquals(seen.hosts, []);
});

Deno.test("link preview: redirects stay on the host, stay https and stop at three", async () => {
  const hop = (location: string) =>
    answer("302 Found", { Location: location, "Content-Length": "0" });
  // Two hops on the same host are followed to the page.
  const same = network({
    "example.com": [
      hop("/a"),
      hop("https://example.com/b"),
      answer("200 OK", { "Content-Type": "text/html" }, PAGE),
    ],
  });
  assertEquals((await fetchPageTags("https://example.com/", same.connect)).title, "Ferry times");
  for (
    const location of [
      "https://evil.example/",
      "http://example.com/",
      "https://127.0.0.1/",
      "https://example.com:444/",
      "",
    ]
  ) {
    const off = network({ "example.com": [hop(location)] });
    await assertRejects(() => fetchPageTags("https://example.com/", off.connect), Error);
    assertEquals(off.seen.hosts, ["example.com"], `${location}: no second connection`);
  }
  // Five hops stop after the fourth connection: the first and three redirects.
  const loop = network({ "example.com": [hop("/1"), hop("/2"), hop("/3"), hop("/4"), hop("/5")] });
  await assertRejects(
    () => fetchPageTags("https://example.com/", loop.connect),
    Error,
    "redirects too often",
  );
  assertEquals(loop.seen.hosts.length, 4);
});

Deno.test("link preview: heads, pages and chunks past their limits are refused", async () => {
  const big = (headers: Record<string, string>, body: string) =>
    network({ "example.com": [answer("200 OK", headers, body)] });
  const announced = big({
    "Content-Type": "text/html",
    "Content-Length": `${MAX_PREVIEW_PAGE_BYTES + 1}`,
  }, "");
  await assertRejects(
    () => fetchPageTags("https://example.com/", announced.connect),
    Error,
    "larger than a preview",
  );
  // A host that says nothing of its length is counted as it sends.
  const unannounced = big({ "Content-Type": "text/html" }, "x".repeat(MAX_PREVIEW_PAGE_BYTES + 10));
  await assertRejects(
    () => fetchPageTags("https://example.com/", unannounced.connect),
    Error,
    "larger than a preview",
  );
  const chunk = `${(MAX_PREVIEW_PAGE_BYTES + 1).toString(16)}\r\n${"x".repeat(10)}`;
  const chunked = big({ "Content-Type": "text/html", "Transfer-Encoding": "chunked" }, chunk);
  await assertRejects(
    () => fetchPageTags("https://example.com/", chunked.connect),
    Error,
    "larger than a preview",
  );
  // A head past its limit, a coding previews do not read and a length that is no number.
  const head = big({ "X-Long": "h".repeat(MAX_PREVIEW_HEAD_BYTES + 10) }, "");
  await assertRejects(
    () => fetchPageTags("https://example.com/", head.connect),
    Error,
    "larger than a preview",
  );
  const gzip = big({ "Content-Type": "text/html", "Transfer-Encoding": "gzip" }, "x");
  await assertRejects(() => fetchPageTags("https://example.com/", gzip.connect), Error, "coding");
  const lying = big({ "Content-Type": "text/html", "Content-Length": "-1" }, "x");
  await assertRejects(
    () => fetchPageTags("https://example.com/", lying.connect),
    Error,
    "no number",
  );
});

Deno.test("link preview: a chunked page reads whole, and an answer that is not HTTP is refused", async () => {
  const body = `${PAGE.length.toString(16)}\r\n${PAGE}\r\n0\r\n\r\n`;
  const chunked = network({
    "example.com": [
      answer("200 OK", { "Content-Type": "text/html", "Transfer-Encoding": "chunked" }, body),
    ],
  });
  assertEquals(
    (await fetchPageTags("https://example.com/", chunked.connect)).description,
    "Every sailing",
  );
  const junk = network({ "example.com": [new TextEncoder().encode("SSH-2.0-OpenSSH\r\n\r\n")] });
  await assertRejects(() => fetchPageTags("https://example.com/", junk.connect), Error, "not HTTP");
  const closed = network({
    "example.com": [new TextEncoder().encode("HTTP/1.1 200 OK\r\nContent-Length: 50\r\n\r\nshort")],
  });
  await assertRejects(
    () => fetchPageTags("https://example.com/", closed.connect),
    Error,
    "closed early",
  );
  assertEquals(readHead("HTTP/1.0 404 Not Found\r\nA: 1\r\na: 2").headers.get("a"), "1");
});

Deno.test("link preview: only an HTML page, and only a picture that is the format it says", async () => {
  const json = network({
    "example.com": [answer("200 OK", { "Content-Type": "application/json" }, "{}")],
  });
  await assertRejects(
    () => fetchPageTags("https://example.com/", json.connect),
    Error,
    "something else",
  );
  const missing = network({ "example.com": [answer("404 Not Found", { "Content-Length": "0" })] });
  await assertRejects(() => fetchPageTags("https://example.com/", missing.connect), Error, "404");
  // A real PNG reads; a PNG that says it is a JPEG, an SVG and an oversized picture do not.
  const good = network({
    "cdn.example.net": [
      answer("200 OK", { "Content-Type": "image/png", "Content-Length": `${PNG.length}` }, PNG),
    ],
  });
  const picture = await fetchPreviewPicture("https://cdn.example.net/cover.png", good.connect);
  assertEquals([picture.type, picture.width, picture.height], ["image/png", 1, 1]);
  const liar = network({
    "cdn.example.net": [answer("200 OK", { "Content-Type": "image/jpeg" }, PNG)],
  });
  await assertRejects(
    () => fetchPreviewPicture("https://cdn.example.net/x.jpg", liar.connect),
    Error,
    "not the format",
  );
  const svg = network({
    "cdn.example.net": [
      answer("200 OK", { "Content-Type": "image/svg+xml" }, "<svg onload=alert(1)>"),
    ],
  });
  await assertRejects(
    () => fetchPreviewPicture("https://cdn.example.net/x.svg", svg.connect),
    Error,
    "something else",
  );
  const huge = network({
    "cdn.example.net": [
      answer("200 OK", {
        "Content-Type": "image/png",
        "Content-Length": `${MAX_EMBED_PICTURE_BYTES + 1}`,
      }),
    ],
  });
  await assertRejects(
    () => fetchPreviewPicture("https://cdn.example.net/x.png", huge.connect),
    Error,
    "larger than a preview",
  );
});

Deno.test("link preview worker: messages read through a schema, addresses checked before any connection", async () => {
  const replies: LinkPreviewReply[] = [];
  const { connect, seen } = network({});
  assertFalse(handleLinkPreviewMessage({ type: "other" }, (reply) => replies.push(reply), connect));
  for (
    const message of [
      { type: "link.preview.page", id: 1 },
      { type: "link.preview.page", id: -1, href: "https://example.com/" },
      { type: "link.preview.page", id: 2, href: "x".repeat(3_000) },
      { type: "link.preview.page", id: 3, href: "http://example.com/" },
      { type: "link.preview.picture", id: 4, href: "https://169.254.169.254/latest" },
    ]
  ) {
    assert(handleLinkPreviewMessage(message, (reply) => replies.push(reply), connect));
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(replies.length, 5);
  assert(
    replies.every((reply) => "type" in reply && reply.type === "error"),
    JSON.stringify(replies),
  );
  assertEquals(seen.hosts, [], "no connection for a refused message");
});

Deno.test("link preview: a real inside listener receives no byte, not even a ClientHello (review M1)", async () => {
  // A plain TCP listener on this computer stands for an inside device on port 443.
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const { port } = listener.addr;
  const received = (async () => {
    const conn = await listener.accept();
    const buffer = new Uint8Array(4096);
    let total = 0;
    for (let count = await conn.read(buffer); count !== null; count = await conn.read(buffer)) {
      total += count;
    }
    conn.close();
    return total;
  })();
  // The URL names `localhost`: the code under test connects to it and refuses it by its peer. The test
  // run may dial 127.0.0.1 only, so the connector dials that for the name.
  const viaLoopback: PreviewConnect = (host) =>
    tlsConnect(port)(host === "localhost" ? "127.0.0.1" : host);
  await assertRejects(
    () => getOnce(new URL("https://localhost/"), viaLoopback, "text/html", 1024),
    Error,
    "not a public address",
  );
  assertEquals(await received, 0, "the listener saw the connection close with nothing sent");
  listener.close();
});

Deno.test("link preview: a GIF is no page picture, and a failure is answered in fixed words (review L2, L5)", async () => {
  // A valid 1 by 1 GIF is refused for a page preview: its frames may declare any size.
  const gif = Uint8Array.from(
    atob("R0lGODlhAQABAIAAAP///wAAACwAAAAAAQABAAACAkQBADs="),
    (char) => char.charCodeAt(0),
  );
  const served = network({
    "cdn.example.net": [answer("200 OK", { "Content-Type": "image/gif" }, gif)],
  });
  await assertRejects(
    () => fetchPreviewPicture("https://cdn.example.net/x.gif", served.connect),
    Error,
    "something else",
  );
  // The system's own words never cross back: each kind of failure has one fixed sentence.
  const leaky = new Error("connection refused at 10.0.0.7:443 (os error 10061) C:\Users\sam");
  assertEquals(failureReason(leaky), "the site could not be reached");
  for (
    const error of [leaky, new TypeError("x"), "text", null, undefined, { message: "10.0.0.1" }]
  ) {
    assertFalse(/10\.0|Users|os error/.test(failureReason(error)), String(error));
  }
});
