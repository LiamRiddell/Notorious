/**
 * Asking GitHub for the latest release (#1203, ADR-0313): the one request the update worker
 * makes and what it sends, and everything it refuses (redirects, wrong types, errors, oversized,
 * slow and malformed answers, drafts and look-alike tags), against a stand-in for `fetch`; and
 * the worker's one message.
 */
import { FormatError, IOError, TimeoutError } from "@notorious/validation/errors";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { LATEST_RELEASE_ADDRESS, MAX_RELEASE_ANSWER_BYTES } from "@notorious/protocol/releases";
import type { PreviewFetch } from "../src/embedPreviewFetch.ts";
import { fetchLatestRelease, RELEASE_REFUSALS } from "../src/releaseFetch.ts";
import { handleReleaseMessage, type ReleaseReply } from "../src/updateHandler.ts";

/**
 * A response with `body`, the content type and these headers.
 */
function reply(
  body: BodyInit | null,
  type: string | null = "application/json; charset=utf-8",
  extra: Record<string, string> = {},
  status = 200,
): Response {
  const headers = new Headers(extra);
  if (type !== null) headers.set("content-type", type);
  return new Response(body, { status, headers });
}

/**
 * The API's answer for a published release tagged `tag`.
 */
function release(tag = "v0.7.0", changes: Record<string, unknown> = {}): string {
  return JSON.stringify({ tag_name: tag, draft: false, prerelease: false, ...changes });
}

/**
 * A fetch that answers every request with `answer` and records what it was asked.
 */
function standIn(answer: () => Response | Promise<Response>) {
  const calls: Array<{ readonly url: string; readonly options: RequestInit }> = [];
  const fetcher: PreviewFetch = (url, options) => {
    calls.push({ url, options });
    return Promise.resolve(answer());
  };
  return { fetcher, calls };
}

Deno.test("release fetch: asks the one address and reads the version and the page built from it", async () => {
  const { fetcher, calls } = standIn(() => reply(release()));
  assertEquals(await fetchLatestRelease(fetcher), {
    version: "0.7.0",
    page: "https://github.com/LiamRiddell/Notorious/releases/tag/v0.7.0",
  });
  assertEquals(calls.map((call) => call.url), [LATEST_RELEASE_ADDRESS]);
});

Deno.test("release fetch: sends no cookies, credentials, referrer or redirect, and says who it is", async () => {
  const { fetcher, calls } = standIn(() => reply(release()));
  await fetchLatestRelease(fetcher);
  const options = calls[0]?.options;
  assertEquals(options?.method, "GET");
  assertEquals(options?.redirect, "error");
  assertEquals(options?.credentials, "omit");
  assertEquals(options?.referrerPolicy, "no-referrer");
  assertEquals(new Headers(options?.headers).get("user-agent"), "Notorious");
  assertEquals(new Headers(options?.headers).get("authorization"), null);
});

Deno.test("release fetch: a 5 MB answer is refused, announced or not, and an endless one let go", async () => {
  const fiveMegabytes = "x".repeat(5 * 1024 * 1024);
  const announced = standIn(() =>
    reply("{}", "application/json", { "content-length": String(5 * 1024 * 1024) })
  );
  await assertRejects(() => fetchLatestRelease(announced.fetcher), IOError);
  const streamed = standIn(() => reply(release("v0.7.0", { body: fiveMegabytes })));
  await assertRejects(() => fetchLatestRelease(streamed.fetcher), IOError);
  // Just within the limit is read.
  const padding = "y".repeat(MAX_RELEASE_ANSWER_BYTES - release().length - 20);
  const near = standIn(() => reply(release("v0.7.0", { body: padding })));
  assertEquals((await fetchLatestRelease(near.fetcher)).version, "0.7.0");
  let pulled = 0;
  let canceled = false;
  const endless = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled++;
      controller.enqueue(new Uint8Array(65_536));
    },
    cancel() {
      canceled = true;
    },
  });
  await assertRejects(() => fetchLatestRelease(standIn(() => reply(endless)).fetcher));
  assertEquals(canceled, true);
  assert(pulled < 20, `read ${pulled} pieces`);
});

Deno.test("release fetch: an error, a redirect or an answer that is not JSON is refused", async () => {
  const answers: Array<() => Response> = [
    () => reply(release(), "application/json", {}, 404),
    () => reply("rate limited", "application/json", {}, 403),
    () => reply(release(), "text/html"),
    () => reply(release(), null),
    () => Response.redirect("https://evil.example/latest", 302),
  ];
  for (const answer of answers) {
    await assertRejects(() => fetchLatestRelease(standIn(answer).fetcher), IOError);
  }
});

Deno.test("release fetch: an answer that is not a published release is refused as unreadable", async () => {
  const bodies = [
    "not json",
    "",
    "[]",
    "null",
    release("v0.7.0-beta"),
    release("v\uff10.7.0"),
    release("v0.7.0", { draft: true }),
    release("v0.7.0", { prerelease: true }),
    JSON.stringify({ tag_name: "v0.7.0" }),
  ];
  for (const body of bodies) {
    await assertRejects(
      () => fetchLatestRelease(standIn(() => reply(body)).fetcher),
      FormatError,
      undefined,
      body,
    );
  }
  // Bytes that are not UTF-8 are not read as text at all.
  const broken = new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]);
  await assertRejects(
    () => fetchLatestRelease(standIn(() => reply(broken)).fetcher),
    FormatError,
    undefined,
  );
});

Deno.test("release fetch: offline, or a slow answer, is an honest refusal at the time limit", async () => {
  const offline: PreviewFetch = () => Promise.reject(new TypeError("dns error"));
  await assertRejects(() => fetchLatestRelease(offline), IOError);
  const never: PreviewFetch = () => new Promise<Response>(() => {});
  await assertRejects(() => fetchLatestRelease(never, 50), TimeoutError);
  const slowBody = new ReadableStream<Uint8Array>({ pull: () => new Promise(() => {}) });
  await assertRejects(
    () => fetchLatestRelease(standIn(() => reply(slowBody)).fetcher, 50),
    TimeoutError,
  );
});

Deno.test("release fetch: a hostile body reaches neither the prototype nor the page", async () => {
  for (const word of PROTOTYPE_WORDS) {
    const body = `{"${word}":{"tag_name":"v9.9.9"},"tag_name":"v0.7.0","draft":false,` +
      `"prerelease":false,"html_url":"https://evil.example"}`;
    const read = await fetchLatestRelease(standIn(() => reply(body)).fetcher);
    assertEquals(read.page, "https://github.com/LiamRiddell/Notorious/releases/tag/v0.7.0");
  }
  assertEquals(Object.hasOwn(Object.prototype, "tag_name"), false);
});

/**
 * The replies the update worker posts for `message`, once it has posted one.
 */
async function repliesTo(message: unknown, fetcher: PreviewFetch): Promise<ReleaseReply[]> {
  const sent: ReleaseReply[] = [];
  await new Promise<void>((resolve) => {
    const own = handleReleaseMessage(message, (post) => {
      sent.push(post);
      resolve();
    }, fetcher);
    if (!own) resolve();
  });
  return sent;
}

Deno.test("update worker message: answers the version and page, and only messages of its own", async () => {
  const { fetcher } = standIn(() => reply(release()));
  assertEquals(await repliesTo({ type: "release.fetch", id: 4 }, fetcher), [{
    type: "release.fetched",
    id: 4,
    version: "0.7.0",
    page: "https://github.com/LiamRiddell/Notorious/releases/tag/v0.7.0",
  }]);
  assertEquals(handleReleaseMessage({ type: "ping", id: 1 }, () => {}), false);
  assertEquals(handleReleaseMessage(null, () => {}), false);
  assertEquals(handleReleaseMessage("release.fetch", () => {}), false);
});

Deno.test("update worker message: a malformed request is refused by name and nothing is fetched", async () => {
  const { fetcher, calls } = standIn(() => reply(release()));
  const bad: unknown[] = [
    { type: "release.fetch", id: -1 },
    { type: "release.fetch", id: 1.5 },
    { type: "release.fetch" },
    { type: "release.fetch", id: 1, url: "https://evil.example/latest" },
    { type: "release.fetch", id: 1, repository: "someone/else" },
  ];
  for (const message of bad) {
    const sent = await repliesTo(message, fetcher);
    assertEquals(sent.map((post) => post.type), ["error"], JSON.stringify(message));
  }
  assertEquals(calls.length, 0);
});

Deno.test("update worker message: a failure says one of the fixed reasons, never the answer", async () => {
  const leaky: PreviewFetch = () => Promise.reject(new Error("token=secret at C:/Users/x"));
  const sent = await repliesTo({ type: "release.fetch", id: 2 }, leaky);
  const post = sent[0];
  assert(post !== undefined && post.type === "error", "an error reply");
  assertEquals(Reflect.get(post, "message"), RELEASE_REFUSALS.unreachable);
});
