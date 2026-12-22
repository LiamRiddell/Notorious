/**
 * Fetching a video link's title and thumbnail (#182, ADR-0268): the two requests it makes, what it
 * sends, and everything it refuses (other hosts, redirects, wrong types, oversized, slow and
 * malformed answers, pictures that are not what they say), against a stand-in for `fetch`.
 */
import {
  ArgumentError,
  IOError,
  LimitExceededError,
  TimeoutError,
  UnauthorizedError,
} from "@notorious/validation/errors";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { decodeBase64 } from "@std/encoding";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  MAX_EMBED_ANSWER_BYTES,
  MAX_EMBED_PICTURE_BYTES,
  MAX_EMBED_TITLE,
} from "@notorious/protocol";
import { fetchEmbedPreview, mediaType, type PreviewFetch } from "../src/embedPreviewFetch.ts";
import { handleEmbedPreviewMessage } from "../src/embedPreviewHandler.ts";
import { jpegOf, pngOf } from "./embedKit.ts";

const VIDEO = "dQw4w9WgXcQ";
const PICTURE = "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg";

/**
 * A response with `body` and these headers.
 */
function reply(
  body: BodyInit | null,
  type: string | null,
  extra: Record<string, string> = {},
  status = 200,
): Response {
  const headers = new Headers(extra);
  if (type !== null) headers.set("content-type", type);
  return new Response(body, { status, headers });
}

interface Call {
  readonly url: string;
  readonly options: RequestInit;
}

/**
 * A fetch that answers by address and records what it was asked.
 */
function standIn(answers: Record<string, () => Response | Promise<Response>>) {
  const calls: Call[] = [];
  const fetcher: PreviewFetch = (url, options) => {
    calls.push({ url, options });
    const answer = answers[new URL(url).hostname];
    return answer === undefined
      ? Promise.reject(new TypeError("no route"))
      : Promise.resolve(answer());
  };
  return { fetcher, calls };
}

const GOOD_JSON = JSON.stringify({ title: "Never gonna", thumbnail_url: PICTURE });

function goodAnswers(overrides: Record<string, () => Response> = {}) {
  return {
    "www.youtube.com": () => reply(GOOD_JSON, "application/json; charset=UTF-8"),
    "i.ytimg.com": () => reply(jpegOf(480, 360), "image/jpeg"),
    ...overrides,
  };
}

Deno.test("embed preview fetch: asks the oEmbed address, then the thumbnail it names", async () => {
  const { fetcher, calls } = standIn(goodAnswers());
  const preview = await fetchEmbedPreview("youtube", VIDEO, fetcher);
  assertEquals(preview.title, "Never gonna");
  assertEquals(preview.picture?.type, "image/jpeg");
  assertEquals([preview.picture?.width, preview.picture?.height], [480, 360]);
  assertEquals(calls.map((call) => new URL(call.url).hostname), [
    "www.youtube.com",
    "i.ytimg.com",
  ]);
  assertEquals(calls[0]?.url.startsWith("https://www.youtube.com/oembed?format=json&url="), true);
});

Deno.test("embed preview fetch: sends no cookies, credentials, referrer or redirect, and says who it is", async () => {
  const { fetcher, calls } = standIn(goodAnswers());
  await fetchEmbedPreview("youtube", VIDEO, fetcher);
  assertEquals(calls.length, 2);
  for (const { options } of calls) {
    assertEquals(options.method, "GET");
    assertEquals(options.redirect, "error");
    assertEquals(options.credentials, "omit");
    assertEquals(options.referrerPolicy, "no-referrer");
    assertEquals(options.cache, "no-store");
    const headers = new Headers(options.headers);
    assertEquals(headers.get("user-agent"), "Notorious");
    assertEquals(headers.has("cookie"), false);
    assertEquals(headers.has("authorization"), false);
    assert(options.signal instanceof AbortSignal);
  }
});

Deno.test("embed preview fetch: a thumbnail on another host is never requested", async () => {
  const hostile = [
    "https://evil.example/x.jpg",
    "http://i.ytimg.com/x.jpg",
    "https://127.0.0.1/x.jpg",
    "https://169.254.169.254/latest/meta-data/",
    "https://localhost:8080/x.jpg",
    "https://[::1]/x.jpg",
    "https://i.ytimg.com.evil.example/x.jpg",
    "https://user@i.ytimg.com/x.jpg",
    "file:///C:/Windows/win.ini",
    "data:image/png;base64,AAAA",
  ];
  for (const address of hostile) {
    const { fetcher, calls } = standIn(goodAnswers({
      "www.youtube.com": () =>
        reply(JSON.stringify({ title: "Kept", thumbnail_url: address }), "application/json"),
    }));
    const preview = await fetchEmbedPreview("youtube", VIDEO, fetcher);
    assertEquals(preview, { title: "Kept", picture: null }, address);
    assertEquals(calls.length, 1, `${address} was requested`);
  }
});

Deno.test("embed preview fetch: a redirect ends the preview whatever it points at", async () => {
  const { fetcher, calls } = standIn({
    "www.youtube.com": () => reply(null, null, { location: "http://169.254.169.254/" }, 302),
  });
  await assertRejects(() => fetchEmbedPreview("youtube", VIDEO, fetcher));
  assertEquals(calls.length, 1);
  // A fetch that followed one anyway is not believed.
  const followed = (): Response => {
    const response = reply(GOOD_JSON, "application/json");
    Object.defineProperty(response, "redirected", { value: true });
    return response;
  };
  await assertRejects(
    () => fetchEmbedPreview("youtube", VIDEO, standIn({ "www.youtube.com": followed }).fetcher),
    UnauthorizedError,
  );
  const elsewhere = (): Response => {
    const response = reply(GOOD_JSON, "application/json");
    Object.defineProperty(response, "url", { value: "https://evil.example/oembed" });
    return response;
  };
  await assertRejects(
    () => fetchEmbedPreview("youtube", VIDEO, standIn({ "www.youtube.com": elsewhere }).fetcher),
    UnauthorizedError,
  );
});

Deno.test("embed preview fetch: an answer that is not JSON, or an error, is no preview", async () => {
  const cases: Record<string, () => Response> = {
    html: () => reply("<html></html>", "text/html"),
    "no type": () => reply(GOOD_JSON, null),
    "json named by suffix only in the wrong family": () => reply(GOOD_JSON, "text/json"),
    "server error": () => reply(GOOD_JSON, "application/json", {}, 500),
    "not found": () => reply("{}", "application/json", {}, 404),
    "broken json": () => reply("{ not json", "application/json"),
    "invalid utf-8": () => reply(new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]), "application/json"),
    "an array": () => reply("[1,2]", "application/json"),
    "null": () => reply("null", "application/json"),
    "empty object": () => reply("{}", "application/json"),
    "empty body": () => reply("", "application/json"),
    "text only for the wrong fields": () => reply(`{"name":"x"}`, "application/json"),
  };
  for (const [name, answer] of Object.entries(cases)) {
    await assertRejects(
      () => fetchEmbedPreview("youtube", VIDEO, standIn({ "www.youtube.com": answer }).fetcher),
      Error,
      undefined,
      name,
    );
  }
});

Deno.test("embed preview fetch: a vendor JSON type is read", async () => {
  const { fetcher } = standIn(goodAnswers({
    "www.youtube.com": () => reply(GOOD_JSON, "application/vnd.oembed+json"),
  }));
  assertEquals((await fetchEmbedPreview("youtube", VIDEO, fetcher)).title, "Never gonna");
});

Deno.test("embed preview fetch: an oversized answer is refused, announced or not", async () => {
  const filler = "a".repeat(MAX_EMBED_ANSWER_BYTES + 1);
  const announced = standIn({
    "www.youtube.com": () =>
      reply("{}", "application/json", { "content-length": String(MAX_EMBED_ANSWER_BYTES + 1) }),
  });
  await assertRejects(
    () => fetchEmbedPreview("youtube", VIDEO, announced.fetcher),
    LimitExceededError,
  );
  const streamed = standIn({
    "www.youtube.com": () => reply(JSON.stringify({ title: filler }), "application/json"),
  });
  await assertRejects(
    () => fetchEmbedPreview("youtube", VIDEO, streamed.fetcher),
    LimitExceededError,
  );
});

Deno.test("embed preview fetch: an endless answer is let go as soon as it passes the limit", async () => {
  let pulled = 0;
  let canceled = false;
  const endless = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled++;
      controller.enqueue(new Uint8Array(8_192));
    },
    cancel() {
      canceled = true;
    },
  });
  const { fetcher } = standIn({ "www.youtube.com": () => reply(endless, "application/json") });
  await assertRejects(() => fetchEmbedPreview("youtube", VIDEO, fetcher), LimitExceededError);
  assertEquals(canceled, true);
  assert(pulled < 20, `read ${pulled} pieces`);
});

Deno.test("embed preview fetch: a slow answer ends at the time limit, in the body too", async () => {
  const never = () => new ReadableStream<Uint8Array>({ pull: () => new Promise(() => {}) });
  const slowBody = standIn({ "www.youtube.com": () => reply(never(), "application/json") });
  await assertRejects(
    () => fetchEmbedPreview("youtube", VIDEO, slowBody.fetcher, 50),
    TimeoutError,
  );
  // A fetch that never answers and ignores its signal still ends.
  const ignoring: PreviewFetch = () => new Promise<Response>(() => {});
  await assertRejects(() => fetchEmbedPreview("youtube", VIDEO, ignoring, 50), TimeoutError);
  // The limit covers both requests together: a slow picture ends the whole preview.
  const slowPicture = standIn(goodAnswers({
    "i.ytimg.com": () => reply(never(), "image/jpeg"),
  }));
  await assertRejects(
    () => fetchEmbedPreview("youtube", VIDEO, slowPicture.fetcher, 50),
    TimeoutError,
  );
});

Deno.test("embed preview fetch: a fetch that cannot connect is an honest refusal, not a crash", async () => {
  const failing: PreviewFetch = () => Promise.reject(new TypeError("connection refused"));
  await assertRejects(() => fetchEmbedPreview("youtube", VIDEO, failing), IOError);
  const hostile: PreviewFetch = () => Promise.reject("not even an error");
  await assertRejects(() => fetchEmbedPreview("youtube", VIDEO, hostile), IOError);
});

Deno.test("embed preview fetch: a picture that is not what it says leaves the title alone", async () => {
  const pictures: Record<string, () => Response> = {
    "html as a picture": () => reply("<html></html>", "image/jpeg"),
    "svg": () =>
      reply(`<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>`, "image/svg+xml"),
    "svg claiming jpeg": () =>
      reply(`<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>`, "image/jpeg"),
    "png claiming jpeg": () => reply(pngOf(10, 10), "image/jpeg"),
    "jpeg claiming png": () => reply(jpegOf(10, 10), "image/png"),
    "no type": () => reply(jpegOf(10, 10), null),
    "text type": () => reply(jpegOf(10, 10), "text/plain"),
    "too many pixels": () => reply(jpegOf(4_000, 10), "image/jpeg"),
    "zero size": () => reply(jpegOf(0, 10), "image/jpeg"),
    "empty": () => reply("", "image/jpeg"),
    "too large": () => reply(jpegOf(10, 10, MAX_EMBED_PICTURE_BYTES), "image/jpeg"),
    "not found": () => reply(jpegOf(10, 10), "image/jpeg", {}, 404),
  };
  for (const [name, answer] of Object.entries(pictures)) {
    const { fetcher } = standIn(goodAnswers({ "i.ytimg.com": answer }));
    const preview = await fetchEmbedPreview("youtube", VIDEO, fetcher);
    assertEquals(preview, { title: "Never gonna", picture: null }, name);
  }
});

Deno.test("embed preview fetch: a bitmap of each type the page can show is kept", async () => {
  const types: Array<[string, Uint8Array<ArrayBuffer>]> = [
    ["image/png", pngOf(64, 32)],
    ["image/jpeg", jpegOf(64, 32)],
  ];
  for (const [type, bytes] of types) {
    const { fetcher } = standIn(goodAnswers({ "i.ytimg.com": () => reply(bytes, type) }));
    const preview = await fetchEmbedPreview("youtube", VIDEO, fetcher);
    assertEquals(preview.picture?.type, type);
    assertEquals(preview.picture?.bytes.length, bytes.length);
  }
});

Deno.test("embed preview fetch: titles are plain text, whatever they hold", async () => {
  const title = `<script>alert(1)</script>\u202e\u0000 ${"x".repeat(400)}`;
  const { fetcher } = standIn({
    "www.youtube.com": () => reply(JSON.stringify({ title }), "application/json"),
  });
  const preview = await fetchEmbedPreview("youtube", VIDEO, fetcher);
  assert(preview.title.startsWith("<script>alert(1)</script> x"));
  assertEquals(Array.from(preview.title).length <= MAX_EMBED_TITLE, true);
  assertEquals(preview.title.includes("\u202e"), false);
  assertEquals(preview.picture, null);
});

Deno.test("embed preview fetch: a hostile body cannot reach the prototype or the picture host", async () => {
  const bodies = [
    `{"__proto__":{"thumbnail_url":"https://i.ytimg.com/x.jpg"},"title":"Kept"}`,
    `{"constructor":{"prototype":{"title":"polluted"}},"title":"Kept"}`,
    ...PROTOTYPE_WORDS.map((word) => `{"${word}":"x","title":"Kept"}`),
  ];
  for (const body of bodies) {
    const { fetcher, calls } = standIn({
      "www.youtube.com": () => reply(body, "application/json"),
    });
    const preview = await fetchEmbedPreview("youtube", VIDEO, fetcher);
    assertEquals(preview, { title: "Kept", picture: null });
    assertEquals(calls.length, 1);
  }
  assertEquals(Reflect.get({}, "title"), undefined);
});

Deno.test("embed preview fetch: a video id of the wrong shape asks for nothing at all", async () => {
  const { fetcher, calls } = standIn(goodAnswers());
  for (
    const id of ["", "short", "dQw4w9WgXcQ&x=y", "../../x", "https://evil.example/", "dQw4w9WgXc\n"]
  ) {
    await assertRejects(() => fetchEmbedPreview("youtube", id, fetcher), ArgumentError);
  }
  assertEquals(calls.length, 0);
});

Deno.test("embed preview fetch: Vimeo and Loom ask their own hosts only", async () => {
  const vimeo = standIn({
    "vimeo.com": () =>
      reply(
        JSON.stringify({
          title: "A film",
          thumbnail_url: "https://i.vimeocdn.com/video/1_640.jpg",
        }),
        "application/json",
      ),
    "i.vimeocdn.com": () => reply(pngOf(640, 360), "image/png"),
  });
  const film = await fetchEmbedPreview("vimeo", "76979871", vimeo.fetcher);
  assertEquals(film.title, "A film");
  assertEquals(vimeo.calls.map((call) => new URL(call.url).hostname), [
    "vimeo.com",
    "i.vimeocdn.com",
  ]);
  const loom = standIn({
    "www.loom.com": () =>
      reply(
        JSON.stringify({ title: "A walkthrough", thumbnail_url: "https://cdn.loom.com/a.png" }),
        "application/json",
      ),
    "cdn.loom.com": () => reply(pngOf(640, 360), "image/png"),
  });
  const walk = await fetchEmbedPreview("loom", "0123456789abcdef0123456789abcdef", loom.fetcher);
  assertEquals(walk.title, "A walkthrough");
  // A picture host of another provider is not this provider's.
  const crossed = standIn({
    "vimeo.com": () =>
      reply(
        JSON.stringify({ title: "A film", thumbnail_url: "https://i.ytimg.com/vi/x/hq.jpg" }),
        "application/json",
      ),
  });
  assertEquals(
    (await fetchEmbedPreview("vimeo", "76979871", crossed.fetcher)).picture,
    null,
  );
  assertEquals(crossed.calls.length, 1);
});

Deno.test("embed preview fetch: the media type is read without its parameters, in lower case", () => {
  assertEquals(mediaType(reply("", "Application/JSON; charset=utf-8")), "application/json");
  assertEquals(mediaType(reply(null, null)), "");
});

Deno.test("embed preview worker message: answers with base64 and only for messages of its own", async () => {
  const { fetcher } = standIn(goodAnswers());
  const sent: unknown[] = [];
  const done = new Promise<void>((resolve) =>
    handleEmbedPreviewMessage(
      { type: "embed.preview.fetch", id: 7, provider: "youtube", video: VIDEO },
      (post) => {
        sent.push(post);
        resolve();
      },
      fetcher,
    )
  );
  await done;
  const message = sent[0];
  assert(typeof message === "object" && message !== null, "one reply");
  assertEquals(Reflect.get(message, "type"), "embed.preview.fetched");
  assertEquals(Reflect.get(message, "id"), 7);
  assertEquals(Reflect.get(message, "title"), "Never gonna");
  const picture = Reflect.get(message, "picture");
  assertEquals(decodeBase64(String(Reflect.get(picture, "data"))).length, 36);
  assertEquals(handleEmbedPreviewMessage({ type: "ping", id: 1 }, () => {}), false);
  assertEquals(handleEmbedPreviewMessage(null, () => {}), false);
});

Deno.test("embed preview worker message: a malformed or foreign request is refused by name, never fetched", () => {
  const { fetcher, calls } = standIn(goodAnswers());
  const bad: unknown[] = [
    { type: "embed.preview.fetch", id: 1, provider: "evil", video: VIDEO },
    { type: "embed.preview.fetch", id: 1, provider: "youtube", video: "../x" },
    { type: "embed.preview.fetch", id: 1, provider: "youtube", video: "x".repeat(200) },
    { type: "embed.preview.fetch", id: -1, provider: "youtube", video: VIDEO },
    { type: "embed.preview.fetch", id: 1, provider: "youtube" },
    { type: "embed.preview.fetch", id: 1, provider: "youtube", video: VIDEO, url: "https://x" },
    { type: "embed.preview.fetch", id: 1, provider: "__proto__", video: VIDEO },
    { type: "embed.preview.fetch", id: 1, provider: "vimeo", video: VIDEO },
  ];
  for (const message of bad) {
    const sent: Array<{ type: string }> = [];
    assertEquals(handleEmbedPreviewMessage(message, (post) => sent.push(post), fetcher), true);
    assertEquals(sent.map((post) => post.type), ["error"], JSON.stringify(message));
  }
  assertEquals(calls.length, 0);
});
