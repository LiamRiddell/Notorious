/**
 * @module
 * The shell host's link preview fetcher (ADR-0433): each worker is fenced to its one host on port
 * 443 and reads only its own code; an address that is no preview address starts no worker; a page
 * and its picture are fetched by two workers fenced to their own hosts; a picture that fails
 * leaves the page; and at most three workers run at once.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { readMessageId, WorkerChannel, type WorkerLike } from "@notorious/protocol";
import { type RunningThread, threadPermissions } from "@notorious/core";
import {
  HOST_WINDOW_MS,
  LinkPreviewFetcher,
  linkPreviewThread,
  MAX_LINK_PREVIEW_WAITING,
  MAX_LINK_PREVIEW_WORKERS,
} from "../linkPreviewThread.ts";

/**
 * Stand-in workers: each answers its message with `reply(message)` after `wait`, and the hosts
 * they were started for are kept.
 */
function standIn(
  reply: (message: Readonly<Record<string, unknown>>) => Readonly<Record<string, unknown>>,
  wait: Promise<void> = Promise.resolve(),
) {
  const hosts: string[] = [];
  const counts = { hosts, open: 0, most: 0, closed: 0 };
  // Each start is a fake worker that answers its one message after `wait`.
  const start = (host: string) => {
    counts.hosts.push(host);
    counts.open++;
    counts.most = Math.max(counts.most, counts.open);
    const worker: WorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage(message: Readonly<Record<string, unknown>>) {
        const data = { ...reply(message), id: readMessageId(message) };
        void wait.then(() => worker.onmessage?.(new MessageEvent("message", { data })));
      },
      terminate: () => {
        counts.closed++;
        counts.open--;
      },
    };
    const thread: RunningThread = {
      specification: linkPreviewThread(host),
      channel: new WorkerChannel(worker),
    };
    return Promise.resolve(thread);
  };
  return { start, counts };
}

/**
 * A worker's answer: a page naming `picture`, or a picture's bytes.
 */
function answers(picture: string | null) {
  return (message: Readonly<Record<string, unknown>>) =>
    message["type"] === "link.preview.page"
      ? {
        type: "link.preview.page.fetched",
        title: "Ferry times",
        description: "Every sailing",
        picture,
      }
      : {
        type: "link.preview.picture.fetched",
        picture: { type: "image/png", width: 1, height: 1, data: "AA==" },
      };
}

Deno.test("link preview thread: each worker may reach its one host on port 443 and read only its own code", () => {
  const permissions = threadPermissions(linkPreviewThread("example.com"), {
    vault: "C:/vault",
    searchIndex: "C:/x",
  });
  assertEquals(permissions.net, ["example.com:443"]);
  assertEquals([
    permissions.write,
    permissions.ffi,
    permissions.run,
    permissions.env,
    permissions.sys,
  ], [
    false,
    false,
    false,
    false,
    false,
  ]);
  const read = permissions.read;
  assert(
    Array.isArray(read) && !read.some((path) => String(path).includes("vault")),
    "never the vault",
  );
});

Deno.test("link preview thread: a page and its picture, each in a worker fenced to its own host", async () => {
  const { start, counts } = standIn(answers("https://cdn.example.net/cover.png"));
  const fetcher = new LinkPreviewFetcher(true, start);
  const preview = await fetcher.fetch("https://example.com/ferries");
  assertEquals(counts.hosts, ["example.com", "cdn.example.net"]);
  assertEquals(counts.closed, 2, "each worker closed after its one fetch");
  assertEquals(preview, {
    title: "Ferry times",
    description: "Every sailing",
    picture: { type: "image/png", width: 1, height: 1, data: "AA==" },
  });
});

Deno.test("link preview thread: no worker for an address that may not be fetched, nor for a bad picture address", async () => {
  const { start, counts } = standIn(answers("https://127.0.0.1/a.png"));
  const fetcher = new LinkPreviewFetcher(true, start);
  for (
    const href of [
      "http://example.com/",
      "https://localhost/",
      "https://10.0.0.1/",
      "https://example.com:8443/",
      "__proto__",
    ]
  ) {
    await assertRejects(() => fetcher.fetch(href), Error, "may not be fetched");
  }
  assertEquals(counts.hosts, []);
  // A page naming an inside picture keeps its words; the picture's host is never reached.
  const preview = await fetcher.fetch("https://example.com/");
  assertEquals(counts.hosts, ["example.com"]);
  assertEquals(preview, { title: "Ferry times", description: "Every sailing", picture: null });
  await assertRejects(
    () => new LinkPreviewFetcher(false, start).fetch("https://example.com/"),
    Error,
    "can't be fetched here",
  );
});

Deno.test("link preview thread: a picture that fails leaves the page, and three workers at most run at once", async () => {
  const failing = standIn((message) =>
    message["type"] === "link.preview.page"
      ? answers("https://cdn.example.net/x.png")(message)
      : { type: "error", code: "handler_failed", message: "the picture is not the format it says" }
  );
  const kept = await new LinkPreviewFetcher(true, failing.start).fetch("https://example.com/");
  assertEquals(kept, { title: "Ferry times", description: "Every sailing", picture: null });
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const busy = standIn(answers(null), held);
  const fetcher = new LinkPreviewFetcher(true, busy.start);
  const all = Array.from({ length: 6 }, (_, at) => fetcher.fetch(`https://site${at}.example.com/`));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assertEquals(busy.counts.most, MAX_LINK_PREVIEW_WORKERS);
  release();
  await Promise.all(all);
  assertEquals(busy.counts.hosts.length, 6);
});

Deno.test("link preview thread: one fetch per address, one at a time per host, a few a minute, a bounded queue (review L4)", async () => {
  // The same address asked twice while it runs is one fetch.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const busy = standIn(answers(null), held);
  let now = 0;
  const fetcher = new LinkPreviewFetcher(true, busy.start, () => now);
  const twice = [
    fetcher.fetch("https://example.com/a"),
    fetcher.fetch("https://example.com/a#top"),
  ];
  // Two addresses on one host run one after the other, never together.
  const other = fetcher.fetch("https://example.com/b");
  await new Promise((resolve) => setTimeout(resolve, 10));
  assertEquals(busy.counts.most, 1, "one worker for the host at a time");
  release();
  await Promise.all([...twice, other]);
  assertEquals(
    busy.counts.hosts,
    ["example.com", "example.com"],
    "the shared address fetched once",
  );
  // Six a minute to one host; the seventh is refused, and the window moves on.
  const quick = new LinkPreviewFetcher(true, standIn(answers(null)).start, () => now);
  for (let at = 0; at < 6; at++) await quick.fetch(`https://busy.example/${at}`);
  await assertRejects(() => quick.fetch("https://busy.example/7"), Error, "too many previews");
  now += HOST_WINDOW_MS;
  assertEquals((await quick.fetch("https://busy.example/8")) !== null, true);
  // Past the slots and the waiting room, a fetch is refused rather than queued without end.
  let free = () => {};
  const stuck = standIn(answers(null), new Promise<void>((resolve) => (free = resolve)));
  const crowded = new LinkPreviewFetcher(true, stuck.start, () => now);
  const all = Array.from(
    { length: MAX_LINK_PREVIEW_WORKERS + MAX_LINK_PREVIEW_WAITING },
    (_, at) => crowded.fetch(`https://site${at}.example/`),
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
  await assertRejects(
    () => crowded.fetch("https://one-more.example/"),
    Error,
    "too many previews are waiting",
  );
  free();
  await Promise.all(all);
});
