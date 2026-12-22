/**
 * The core's side of a vault's compactions (ADR-0414 addendum, #1765): each request the vault worker
 * sends over the port is checked, rebuilt in the order asked and answered by its id; a failed
 * rebuild is answered in its wire form, and what does not read, an oversized list included, is
 * dropped without a rebuild or a crash.
 */
import { assert, assertEquals } from "@std/assert";
import { ownField } from "@notorious/validation";
import { IOError } from "@notorious/validation/errors";
import type { Rebuild } from "@notorious/vault";
import { serveCompactions } from "../src/compactionHost.ts";

const STATE = (marker: number) => ({
  state: new Uint8Array([marker]),
  route: "canonical" as const,
  unreadable: [],
  included: [],
  heldByBest: [],
});

/**
 * The next message `port` hears.
 */
function nextMessage(port: MessagePort): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    port.onmessage = (event: MessageEvent) => resolve(event.data);
  });
}

/**
 * A request for `id` with one chunk.
 */
const request = (id: number, chunk = 7) => ({
  type: "compaction.request",
  id,
  snapshots: [],
  claimed: [],
  chunks: [new Uint8Array([chunk])],
});

Deno.test("compaction host: a request is rebuilt and answered by its id, in the order asked", async () => {
  const { port1, port2 } = new MessageChannel();
  const seen: number[] = [];
  const rebuild: Rebuild = async (files) => {
    const marker = files.chunks[0]?.[0] ?? 0;
    // The first request takes longest, so only the chain keeps the answers in order.
    await new Promise((done) => setTimeout(done, marker === 1 ? 40 : 1));
    seen.push(marker);
    return STATE(marker);
  };
  const stop = serveCompactions(port1, rebuild);
  const answers: Record<string, unknown>[] = [];
  port2.onmessage = (event: MessageEvent) => answers.push(event.data);
  port2.postMessage(request(1, 1));
  port2.postMessage(request(2, 2));
  for (let tries = 0; tries < 100 && answers.length < 2; tries++) {
    await new Promise((done) => setTimeout(done, 10));
  }
  assertEquals(seen, [1, 2]);
  assertEquals(answers.map((answer) => answer["id"]), [1, 2]);
  stop();
  port2.close();
});

Deno.test("compaction host: a failed rebuild is answered in its wire form, and the next request still runs", async () => {
  const { port1, port2 } = new MessageChannel();
  let calls = 0;
  const rebuild: Rebuild = () => {
    calls++;
    return calls === 1
      ? Promise.reject(new IOError({ code: "compaction.failed", message: "it failed" }))
      : Promise.resolve(STATE(2));
  };
  const stop = serveCompactions(port1, rebuild);
  const first = nextMessage(port2);
  port2.postMessage(request(1));
  const failed = await first;
  assertEquals(ownField(failed["reply"], "type"), "compaction.failed");
  const second = nextMessage(port2);
  port2.postMessage(request(2));
  assertEquals(ownField((await second)["reply"], "type"), "compaction.rebuilt");
  stop();
  port2.close();
});

Deno.test("compaction host: a request that does not read, or asks for too much, is dropped and rebuilds nothing", async () => {
  const { port1, port2 } = new MessageChannel();
  let calls = 0;
  const stop = serveCompactions(port1, () => {
    calls++;
    return Promise.resolve(STATE(1));
  });
  const hostile: unknown[] = [
    null,
    "compaction",
    { type: "compaction.request" },
    { type: "compaction.request", id: -1, snapshots: [], claimed: [], chunks: [] },
    { type: "compaction.request", id: 1, snapshots: "x", claimed: [], chunks: [] },
    { ...request(1), chunks: Array.from({ length: 100_001 }, () => new Uint8Array(0)) },
    { ...request(1), chunks: ["/etc/passwd"] },
    { type: "__proto__", id: 1 },
  ];
  for (const message of hostile) port2.postMessage(message);
  await new Promise((done) => setTimeout(done, 200));
  assertEquals(calls, 0);
  // A good request after the hostile ones is served.
  const answered = nextMessage(port2);
  port2.postMessage(request(5));
  assertEquals((await answered)["id"], 5);
  assertEquals(calls, 1);
  stop();
  port2.close();
});

Deno.test("compaction host: once stopped it answers nothing more", async () => {
  const { port1, port2 } = new MessageChannel();
  const stop = serveCompactions(port1, () => Promise.resolve(STATE(1)));
  stop();
  let heard = false;
  port2.onmessage = () => heard = true;
  port2.postMessage(request(1));
  await new Promise((done) => setTimeout(done, 100));
  assert(!heard);
  port2.close();
});
