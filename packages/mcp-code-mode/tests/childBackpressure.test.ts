/**
 * @module
 * What the loader queues for a child is bounded (ADR-0490): a child busy in a synchronous stretch
 * reads nothing from its pipe, so answers written to it wait in the core's memory, and a script can
 * have many calls outstanding, each answered with a large reply. Past the bound the child is ended as
 * backlogged, which the run is answered as a child that stopped, and the queue is never allowed to
 * grow with it. A child that reads keeps the queue near empty.
 */
import { assert, assertEquals } from "@std/assert";
import {
  ChildProcess,
  DEFAULT_LIMITS,
  IsolateLoader,
  MAX_LINE_BYTES,
  MAX_QUEUED_BYTES,
  StartedIsolate,
} from "../module.ts";
import { faulty, until } from "./childFixtures.ts";

/**
 * A line of about `bytes` bytes, as a binding's answer is.
 */
function answerOf(bytes: number): string {
  return JSON.stringify({ type: "answer", id: 0, result: "x".repeat(bytes) });
}

Deno.test("child backpressure: the queue is bounded at 64 MB", () => {
  assertEquals(MAX_QUEUED_BYTES, 64 * 1024 * 1024);
});

Deno.test("child backpressure: a child that reads nothing is ended once its queue passes the bound, and nothing more is queued", async () => {
  // The stand-in wedges on its first message after ready, so it reads no more of its pipe.
  const child = ChildProcess.start(faulty("wedges"), MAX_LINE_BYTES, 4 * 1024 * 1024);
  const ends: string[] = [];
  child.onclose = (end) => ends.push(end.reason);
  try {
    child.postMessage(JSON.stringify({ type: "setup" }));
    await until(() => child.queuedBytes === 0, 20_000);
    // The wedging message, then answers a child busy in a loop never reads.
    child.postMessage(JSON.stringify({ type: "run" }));
    await new Promise((resolve) => setTimeout(resolve, 500));
    for (let sent = 0; sent < 20 && !child.closed; sent += 1) {
      child.postMessage(answerOf(1_000_000));
    }
    assertEquals(ends, ["backlogged"]);
    assert(child.closed);
    // Past the end nothing is queued and nothing is thrown.
    const queued = child.queuedBytes;
    child.postMessage(answerOf(1_000_000));
    assertEquals(child.queuedBytes, queued);
    await until(() => child.exited, 20_000);
  } finally {
    child.kill();
  }
});

Deno.test("child backpressure: a child that reads keeps its queue near empty, however many answers it is sent", async () => {
  const host = await StartedIsolate.start();
  try {
    let most = 0;
    for (let sent = 0; sent < 50; sent += 1) {
      // Answers for no call the child waits on are passed over; only the pipe is exercised.
      host.child.postMessage(answerOf(100_000));
      most = Math.max(most, host.child.queuedBytes);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await until(() => host.child.queuedBytes === 0, 20_000);
    assert(most < MAX_QUEUED_BYTES);
    assert(!host.child.closed);
  } finally {
    host.stop();
  }
});

Deno.test("child backpressure: a run with calls answered normally is unaffected", async () => {
  const loader = new IsolateLoader({ spares: 1 });
  try {
    const big = () => Promise.resolve({ ok: true as const, value: { text: "y".repeat(500_000) } });
    const result = await loader.run(
      "let n = 0; for (let i = 0; i < 20; i += 1) { const r = await notorious.a.b({ i }); n += r.text.length; } return n;",
      big,
      { key: "answers", limits: { ...DEFAULT_LIMITS, wallMs: 60_000 } },
    );
    assertEquals(result.returned, 10_000_000, JSON.stringify(result.error));
  } finally {
    await loader.close();
  }
});
