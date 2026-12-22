/**
 * Fetching exchange rates on the shell host (ratesThread.ts, ADR-0073): the rates worker may
 * reach the one rates host and nothing else, each fetch runs in a worker of its own that is
 * closed after it, and a fetch asked for while one runs shares it. The worker's own code runs
 * for real below, fenced away from the rates host, where it must refuse honestly.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { fromFileUrl } from "@std/path";
import { readMessageId, WorkerChannel, type WorkerLike } from "@notorious/protocol";
import { RATES_HOST } from "@notorious/solve-engine";
import { type RunningThread, startThread, threadPermissions } from "@notorious/core";
import { RATES_THREAD, ratesAvailable, RatesFetcher } from "../ratesThread.ts";
import { NotSupportedError } from "@notorious/validation/errors";

/**
 * A stand-in for the rates worker's thread: it answers every call with `reply` once `wait`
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
      specification: RATES_THREAD,
      channel: new WorkerChannel(worker),
    };
    return Promise.resolve(thread);
  };
  return { start, counts };
}

Deno.test("rates thread: the rates worker may reach the rates host and read only its own code", () => {
  const permissions = threadPermissions(RATES_THREAD, { vault: "C:/vault", searchIndex: "C:/x" });
  assertEquals(permissions.net, [RATES_HOST]);
  assertEquals(permissions.write, false);
  assertEquals(permissions.ffi, false);
  assertEquals(permissions.run, false);
  assertEquals(permissions.env, false);
  assertEquals(permissions.sys, false);
  const read = permissions.read;
  assert(Array.isArray(read));
  assert(!read.some((path) => String(path).includes("vault")), "never the vault");
  assert(
    read.some((path) => String(path).endsWith(fromFileUrl(new URL("..", RATES_THREAD.module)))),
  );
});

Deno.test("rates thread: a fetch runs in a worker of its own, closed after, and returns its rates", async () => {
  const rates = { format: 1, base: "EUR", day: "2026-10-06", fetchedAt: 1, rates: { USD: 1.1 } };
  const { start, counts } = standIn({ type: "rates.fetched", rates });
  const fetcher = new RatesFetcher(true, start);
  assertEquals(await fetcher.latest(), rates);
  assertEquals(counts, { started: 1, closed: 1, asked: [{ type: "rates.fetch", id: 1 }] });
  // A second fetch gets a worker of its own.
  await fetcher.latest();
  assertEquals([counts.started, counts.closed], [2, 2]);
});

Deno.test("rates thread: a fetch asked for while one runs shares it", async () => {
  let release: () => void = () => {};
  const wait = new Promise<void>((resolve) => release = resolve);
  const { start, counts } = standIn({ type: "rates.fetched", rates: null }, wait);
  const fetcher = new RatesFetcher(true, start);
  const first = fetcher.latest();
  const second = fetcher.latest();
  release();
  assertEquals(await Promise.all([first, second]), [null, null]);
  assertEquals(counts.started, 1);
});

Deno.test("rates thread: a failed fetch is refused with its reason and its worker closed", async () => {
  const { start, counts } = standIn({
    type: "error",
    code: "handler_failed",
    message: "the rates service answered 503",
  });
  const fetcher = new RatesFetcher(true, start);
  await assertRejects(() => fetcher.latest(), Error, "the rates service answered 503");
  assertEquals(counts.closed, 1);
  // A worker that never answers is given up on, and closed too.
  const silent = standIn({ type: "rates.fetched", rates: null }, new Promise(() => {}));
  await assertRejects(() => new RatesFetcher(true, silent.start).latest(20), Error, "no reply");
  assertEquals(silent.counts.closed, 1);
});

Deno.test("rates thread: without the rates host's grant, nothing is started and the fetch says why", async () => {
  // The test run is not granted the rates host, as a build without it is not.
  assertEquals(ratesAvailable(), false);
  const { start, counts } = standIn({ type: "rates.fetched", rates: null });
  const fetcher = new RatesFetcher(false, start);
  await assertRejects(() => fetcher.latest(), NotSupportedError, "can't be fetched here");
  assertEquals(counts.started, 0);
  // Asking for the rates host anyway is refused by the runtime, never granted.
  await assertRejects(() => startThread(RATES_THREAD, { vault: "", searchIndex: "" }));
});

Deno.test("rates thread: the real rates worker, fenced away from the rates host, says it cannot reach it", async () => {
  // The same worker, granted only this computer: its request for the rates is refused.
  const fenced = { ...RATES_THREAD, access: () => ({ read: [], write: [], net: ["127.0.0.1"] }) };
  const thread = await startThread(fenced, { vault: "", searchIndex: "" });
  try {
    await assertRejects(
      () => thread.channel.call({ type: "rates.fetch" }, [], 10_000),
      Error,
      "the rates service could not be reached",
    );
    // Anything else is refused by name.
    await assertRejects(() => thread.channel.call({ type: "solve.evaluate" }, [], 10_000));
  } finally {
    thread.channel.close();
  }
});
