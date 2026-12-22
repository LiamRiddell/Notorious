/**
 * @module
 * Whether a thread is alive, as its supervisor asks (#1436): a pong answers it; a thread heard
 * from while the ping waited is working and alive; a thread silent the whole time is a timeout,
 * as before. A working notice is the channel's own and reaches no notice listener. Then with a
 * real thread: one busy for longer than the ping waits is alive while it pulses, and silent
 * when it does not. Hostile: a notice heard before the ping was sent, and a closed channel.
 */
import { delay } from "@notorious/common";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { ProtocolError, WorkerChannel, type WorkerLike, type WorkerRequest } from "../module.ts";
import { ownField } from "@notorious/validation";

/**
 * A worker double whose messages the test sends.
 */
class FakeWorker implements WorkerLike {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  readonly sent: WorkerRequest[] = [];
  postMessage(message: WorkerRequest): void {
    this.sent.push(message);
  }
  terminate(): void {}
  say(data: unknown): void {
    this.onmessage?.(new MessageEvent("message", { data }));
  }
}

const PERMISSIONS = {
  read: "restricted",
  write: "restricted",
  net: "restricted",
  env: "restricted",
  run: "restricted",
  ffi: "restricted",
  sys: "restricted",
} as const;

Deno.test("alive: a pong answers it", async () => {
  const worker = new FakeWorker();
  const channel = new WorkerChannel(worker);
  const alive = channel.alive(1_000);
  const id = ownField(worker.sent[0], "id");
  worker.say({ type: "pong", id, role: "board", protocol: 1, permissions: PERMISSIONS });
  const pong = await alive;
  assertEquals(pong?.role, "board");
  channel.close();
});

Deno.test("alive: a thread heard from while the ping waited is working, so alive", async () => {
  const worker = new FakeWorker();
  const channel = new WorkerChannel(worker);
  const notices: unknown[] = [];
  channel.onNotice((data) => notices.push(data));
  const alive = channel.alive(60);
  await delay(20);
  worker.say({ type: "working" });
  assertEquals(await alive, null);
  // The working notice is the channel's own: no notice listener hears it.
  assertEquals(notices, []);
  channel.close();
});

Deno.test("alive: a thread silent the whole time is a timeout, as before", async () => {
  const channel = new WorkerChannel(new FakeWorker());
  const error = await assertRejects(() => channel.alive(30), ProtocolError);
  assertEquals(error.reason, "timeout");
  channel.close();
});

Deno.test("hostile: a notice heard before the ping was sent says nothing of now", async () => {
  const worker = new FakeWorker();
  const channel = new WorkerChannel(worker);
  worker.say({ type: "working" });
  await delay(5);
  const error = await assertRejects(() => channel.alive(30), ProtocolError);
  assertEquals(error.reason, "timeout");
  channel.close();
});

Deno.test("hostile: a closed channel is refused as closed, never taken for working", async () => {
  const worker = new FakeWorker();
  const channel = new WorkerChannel(worker);
  worker.say({ type: "working" });
  channel.close();
  assertEquals((await assertRejects(() => channel.alive(30), ProtocolError)).reason, "closed");
});

const BUSY_WORKER = new URL("./fixtures/busyWorker.ts", import.meta.url);

/**
 * A real served thread, with its channel, closed after `run`.
 */
async function withBusyWorker(run: (channel: WorkerChannel) => Promise<void>): Promise<void> {
  const channel = new WorkerChannel(new Worker(BUSY_WORKER, { type: "module" }));
  try {
    // Started and served before the test begins.
    assertEquals((await channel.ping(30_000)).role, "board");
    await run(channel);
  } finally {
    channel.close();
  }
}

Deno.test("alive: a real thread busy for longer than the ping waits is alive while it pulses", async () => {
  await withBusyWorker(async (channel) => {
    const rested = channel.call({ type: "busy", ms: 1_500, pulses: true }, [], 30_000);
    assertEquals(await channel.alive(1_000), null);
    assertEquals((await rested)["type"], "rested");
    // Done with its task, it answers the next ping itself.
    assertEquals((await channel.alive(1_000))?.role, "board");
  });
});

Deno.test("alive: a real thread busy without a word for longer than the ping waits is silent", async () => {
  await withBusyWorker(async (channel) => {
    const rested = channel.call({ type: "busy", ms: 1_500, pulses: false }, [], 30_000);
    const error = await assertRejects(() => channel.alive(1_000), ProtocolError);
    assertEquals(error.reason, "timeout");
    assert((await rested)["type"] === "rested");
  });
});
