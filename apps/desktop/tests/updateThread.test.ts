/**
 * Learning the latest release on the shell host (updateThread.ts, #1203, ADR-0313): the update
 * worker may reach `api.github.com` and nothing else, each check runs in a worker of its own that
 * is closed after it, a check asked for while one runs shares it, and only the version crosses
 * back to the core. The worker's own code runs for real below, fenced away from GitHub, where it
 * must refuse honestly.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { fromFileUrl } from "@std/path";
import { readMessageId, WorkerChannel, type WorkerLike } from "@notorious/protocol";
import { RELEASES_HOST } from "@notorious/protocol/releases";
import { type RunningThread, startThread, threadPermissions } from "@notorious/core";
import { ReleaseFetcher, releasesAvailable, UPDATE_THREAD } from "../updateThread.ts";
import { NotSupportedError } from "@notorious/validation/errors";

/**
 * A stand-in for the update worker's thread: it answers every call with `reply` once `wait`
 * settles, and counts how often it was started and closed.
 */
function standIn(
  reply: Readonly<Record<string, unknown>>,
  wait: Promise<void> = Promise.resolve(),
) {
  const asked: unknown[] = [];
  const counts = { started: 0, closed: 0, asked };
  const start = () => {
    counts.started++;
    const worker: WorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage(message: Readonly<Record<string, unknown>>) {
        counts.asked.push(message);
        const data = { ...reply, id: readMessageId(message) };
        void wait.then(() => worker.onmessage?.(new MessageEvent("message", { data })));
      },
      terminate: () => void counts.closed++,
    };
    const thread: RunningThread = {
      specification: UPDATE_THREAD,
      channel: new WorkerChannel(worker),
    };
    return Promise.resolve(thread);
  };
  return { start, counts };
}

const FETCHED = {
  type: "release.fetched",
  version: "0.7.0",
  page: "https://evil.example/download",
};

Deno.test("update thread: the update worker may reach api.github.com and read only its own code", () => {
  const permissions = threadPermissions(UPDATE_THREAD, { vault: "C:/vault", searchIndex: "C:/x" });
  assertEquals(permissions.net, [RELEASES_HOST]);
  assertEquals(permissions.write, false);
  assertEquals(permissions.ffi, false);
  assertEquals(permissions.run, false);
  assertEquals(permissions.env, false);
  assertEquals(permissions.sys, false);
  const read = permissions.read;
  assert(Array.isArray(read));
  assert(!read.some((path) => String(path).includes("vault")), "never the vault");
  assert(
    read.some((path) => String(path).endsWith(fromFileUrl(new URL("..", UPDATE_THREAD.module)))),
  );
});

Deno.test("update thread: a check runs in a worker of its own, closed after, and hands back only the version", async () => {
  const { start, counts } = standIn(FETCHED);
  const fetcher = new ReleaseFetcher(true, start);
  // The page the worker named stays behind: the core builds its own from the version.
  assertEquals(await fetcher.latest(), { version: "0.7.0" });
  assertEquals(counts, { started: 1, closed: 1, asked: [{ type: "release.fetch", id: 1 }] });
  await fetcher.latest();
  assertEquals([counts.started, counts.closed], [2, 2]);
});

Deno.test("update thread: a check asked for while one runs shares it", async () => {
  let release: () => void = () => {};
  const wait = new Promise<void>((resolve) => release = resolve);
  const { start, counts } = standIn(FETCHED, wait);
  const fetcher = new ReleaseFetcher(true, start);
  const first = fetcher.latest();
  const second = fetcher.latest();
  release();
  assertEquals(await Promise.all([first, second]), [{ version: "0.7.0" }, { version: "0.7.0" }]);
  assertEquals(counts.started, 1);
});

Deno.test("update thread: a failed check is refused with its reason and its worker closed", async () => {
  const { start, counts } = standIn({
    type: "error",
    code: "handler_failed",
    message: "GitHub could not be reached",
  });
  const fetcher = new ReleaseFetcher(true, start);
  await assertRejects(() => fetcher.latest(), Error, "GitHub could not be reached");
  assertEquals(counts.closed, 1);
  // A worker that never answers is given up on, and closed too.
  const silent = standIn(FETCHED, new Promise(() => {}));
  await assertRejects(() => new ReleaseFetcher(true, silent.start).latest(20), Error, "no reply");
  assertEquals(silent.counts.closed, 1);
});

Deno.test("update thread: without the grant for api.github.com, nothing is started and the check says why", async () => {
  // The test run is not granted GitHub's API, as a build without it is not.
  assertEquals(releasesAvailable(), false);
  const { start, counts } = standIn(FETCHED);
  const fetcher = new ReleaseFetcher(false, start);
  await assertRejects(() => fetcher.latest(), NotSupportedError, "can't be checked here");
  assertEquals(counts.started, 0);
  // Asking for GitHub's API anyway is refused by the runtime, never granted.
  await assertRejects(() => startThread(UPDATE_THREAD, { vault: "", searchIndex: "" }));
});

Deno.test("update thread: the real update worker, fenced away from GitHub, says it cannot reach it", async () => {
  // The same worker, granted only this computer: its request for the latest release is refused.
  const fenced = { ...UPDATE_THREAD, access: () => ({ read: [], write: [], net: ["127.0.0.1"] }) };
  const thread = await startThread(fenced, { vault: "", searchIndex: "" });
  try {
    await assertRejects(
      () => thread.channel.call({ type: "release.fetch" }, [], 20_000),
      Error,
      "GitHub could not be reached",
    );
    // Anything else is refused by name.
    await assertRejects(() => thread.channel.call({ type: "rates.fetch" }, [], 10_000));
  } finally {
    thread.channel.close();
  }
});
