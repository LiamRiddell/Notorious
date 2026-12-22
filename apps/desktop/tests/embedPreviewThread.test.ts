/**
 * Fetching a video link's preview on the shell host (embedPreviewThread.ts, ADR-0268): each
 * preview worker may reach one provider's two hosts and nothing else, runs for one fetch and is
 * closed after it, a request that is not a listed video's starts nothing, and a few run at a time.
 * The worker's own code runs for real below, fenced away from the providers, where it must
 * refuse honestly.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { fromFileUrl } from "@std/path";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  EMBED_PREVIEW_SOURCES,
  readMessageId,
  WorkerChannel,
  type WorkerLike,
} from "@notorious/protocol";
import { type RunningThread, startThread, threadPermissions } from "@notorious/core";
import {
  EmbedPreviewFetcher,
  MAX_PREVIEW_WORKERS,
  previewsAvailable,
  previewThread,
} from "../embedPreviewThread.ts";
import { ArgumentError, NotSupportedError } from "@notorious/validation/errors";

const VIDEO = "dQw4w9WgXcQ";

/**
 * A stand-in for the preview worker's thread: it answers every call with `reply` once `wait`
 * settles, and counts how often it was started and closed.
 */
function standIn(
  reply: Readonly<Record<string, unknown>>,
  wait: Promise<void> = Promise.resolve(),
) {
  const started: string[] = [];
  const asked: unknown[] = [];
  const counts = { started, closed: 0, asked, open: 0, most: 0 };
  // Each start is a fake worker: it records the message it is sent and answers it after `wait`.
  const start = (provider: "youtube" | "vimeo" | "loom") => {
    counts.started.push(provider);
    counts.open++;
    counts.most = Math.max(counts.most, counts.open);
    const worker: WorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage(message: Readonly<Record<string, unknown>>) {
        counts.asked.push(message);
        const data = { ...reply, id: readMessageId(message) };
        void wait.then(() => worker.onmessage?.(new MessageEvent("message", { data })));
      },
      terminate: () => {
        counts.closed++;
        counts.open--;
      },
    };
    const thread: RunningThread = {
      specification: previewThread(provider),
      channel: new WorkerChannel(worker),
    };
    return Promise.resolve(thread);
  };
  return { start, counts };
}

Deno.test("preview thread: each worker may reach its provider's two hosts and read only its own code", () => {
  for (const provider of ["youtube", "vimeo", "loom"] as const) {
    const permissions = threadPermissions(previewThread(provider), {
      vault: "C:/vault",
      searchIndex: "C:/x",
    });
    const source = EMBED_PREVIEW_SOURCES[provider];
    assertEquals(permissions.net, [source.api, ...source.pictures]);
    assertEquals(permissions.write, false);
    assertEquals(permissions.ffi, false);
    assertEquals(permissions.run, false);
    assertEquals(permissions.env, false);
    assertEquals(permissions.sys, false);
    const read = permissions.read;
    assert(Array.isArray(read));
    assert(!read.some((path) => String(path).includes("vault")), "never the vault");
    assert(
      read.some((path) =>
        String(path).endsWith(fromFileUrl(new URL("..", previewThread(provider).module)))
      ),
    );
  }
});

Deno.test("preview thread: no worker holds another provider's host, a numeric host, a port or a wildcard", () => {
  const all = new Set<string>();
  for (const provider of ["youtube", "vimeo", "loom"] as const) {
    const permissions = threadPermissions(previewThread(provider), { vault: "", searchIndex: "" });
    const net = permissions.net;
    assert(Array.isArray(net));
    for (const host of net) {
      assert(/^[a-z0-9.-]+$/.test(String(host)), String(host));
      assert(String(host).includes("."), String(host));
      all.add(String(host));
    }
    assertEquals(net.length, 2);
  }
  assertEquals([...all].sort(), [
    "cdn.loom.com",
    "i.vimeocdn.com",
    "i.ytimg.com",
    "vimeo.com",
    "www.loom.com",
    "www.youtube.com",
  ]);
});

Deno.test("preview thread: a fetch runs in a worker of its own, closed after, and returns the title and thumbnail", async () => {
  const reply = { type: "embed.preview.fetched", title: "A video", picture: null };
  const { start, counts } = standIn(reply);
  const fetcher = new EmbedPreviewFetcher(true, start);
  assertEquals(await fetcher.fetch("youtube", VIDEO), { title: "A video", picture: null });
  assertEquals(counts.started, ["youtube"]);
  assertEquals(counts.closed, 1);
  assertEquals(counts.asked, [
    { type: "embed.preview.fetch", provider: "youtube", video: VIDEO, id: 1 },
  ]);
  await fetcher.fetch("vimeo", "76979871");
  assertEquals(counts.started, ["youtube", "vimeo"]);
  assertEquals(counts.closed, 2);
});

Deno.test("preview thread: a request that is not a listed video's starts no worker", async () => {
  const { start, counts } = standIn({ type: "embed.preview.fetched", title: "x", picture: null });
  const fetcher = new EmbedPreviewFetcher(true, start);
  const bad: Array<[string, string]> = [
    ["youtube", ""],
    ["youtube", "short"],
    ["youtube", "../../x"],
    ["youtube", `${VIDEO}&url=https://evil.example`],
    ["youtube", "x".repeat(500)],
    ["vimeo", VIDEO],
    ["loom", VIDEO],
    ["evil", VIDEO],
    ...PROTOTYPE_WORDS.map((word): [string, string] => [word, VIDEO]),
  ];
  for (const [provider, video] of bad) {
    // The host is handed whatever the core sent, so the call is made without the provider's type.
    await assertRejects(
      () => Reflect.apply(fetcher.fetch, fetcher, [provider, video]),
      ArgumentError,
      "not a video",
    );
  }
  assertEquals(counts.started, []);
});

Deno.test("preview thread: only a few workers run at once and the rest wait their turn", async () => {
  let release: () => void = () => {};
  const wait = new Promise<void>((resolve) => release = resolve);
  const { start, counts } = standIn(
    { type: "embed.preview.fetched", title: "x", picture: null },
    wait,
  );
  const fetcher = new EmbedPreviewFetcher(true, start);
  const asks = Array.from(
    { length: MAX_PREVIEW_WORKERS * 3 },
    (_, i) => fetcher.fetch("vimeo", String(1000 + i)),
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
  assertEquals(counts.started.length, MAX_PREVIEW_WORKERS);
  release();
  await Promise.all(asks);
  assertEquals(counts.started.length, MAX_PREVIEW_WORKERS * 3);
  assertEquals(counts.most, MAX_PREVIEW_WORKERS);
  assertEquals(counts.closed, MAX_PREVIEW_WORKERS * 3);
});

Deno.test("preview thread: a failed fetch is refused with its reason and its worker closed, and a silent one is given up on", async () => {
  const failed = standIn({
    type: "error",
    code: "handler_failed",
    message: "the host answered 503",
  });
  await assertRejects(
    () => new EmbedPreviewFetcher(true, failed.start).fetch("youtube", VIDEO),
    Error,
    "the host answered 503",
  );
  assertEquals(failed.counts.closed, 1);
  const silent = standIn(
    { type: "embed.preview.fetched", title: "x", picture: null },
    new Promise(() => {}),
  );
  await assertRejects(
    () => new EmbedPreviewFetcher(true, silent.start).fetch("youtube", VIDEO, 20),
    Error,
    "no reply",
  );
  assertEquals(silent.counts.closed, 1);
  // A worker that fails does not keep its place: the next fetch still runs.
  const ok = standIn({ type: "embed.preview.fetched", title: "x", picture: null });
  const fetcher = new EmbedPreviewFetcher(true, ok.start);
  for (let i = 0; i < MAX_PREVIEW_WORKERS + 2; i++) await fetcher.fetch("youtube", VIDEO);
  assertEquals(ok.counts.closed, MAX_PREVIEW_WORKERS + 2);
});

Deno.test("preview thread: without the network grant, nothing is started and the fetch says why", async () => {
  // The test run is not granted the providers' hosts, as a build without the grant is not.
  assertEquals(previewsAvailable(), false);
  const { start, counts } = standIn({ type: "embed.preview.fetched", title: "x", picture: null });
  const fetcher = new EmbedPreviewFetcher(false, start);
  await assertRejects(
    () => fetcher.fetch("youtube", VIDEO),
    NotSupportedError,
    "can't be fetched here",
  );
  assertEquals(counts.started, []);
  // Asking for a provider's hosts anyway is refused by the runtime, never granted.
  await assertRejects(() => startThread(previewThread("youtube"), { vault: "", searchIndex: "" }));
});

Deno.test("preview thread: the real preview worker, fenced away from the providers, says it cannot reach them", async () => {
  // The same worker, granted only this computer: its requests are refused.
  const fenced = {
    ...previewThread("youtube"),
    access: () => ({ read: [], write: [], net: ["127.0.0.1"] }),
  };
  const thread = await startThread(fenced, { vault: "", searchIndex: "" });
  try {
    await assertRejects(
      () =>
        thread.channel.call(
          { type: "embed.preview.fetch", provider: "youtube", video: VIDEO },
          [],
          10_000,
        ),
      Error,
      "could not be reached",
    );
    // A request that is not a listed video's, or is not the worker's message, is refused by name.
    await assertRejects(
      () =>
        thread.channel.call(
          { type: "embed.preview.fetch", provider: "youtube", video: "../x" },
          [],
          10_000,
        ),
      Error,
      "not a video id",
    );
    await assertRejects(() => thread.channel.call({ type: "solve.evaluate" }, [], 10_000));
  } finally {
    thread.channel.close();
  }
});
