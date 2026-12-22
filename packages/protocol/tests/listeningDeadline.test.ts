/**
 * @module
 * Deadlines counted in listening time (#1436): a timer on time expires, one that fired late
 * because the thread was busy waits again for as long as it was late and at most the deadline,
 * and a canceled deadline never expires. Then the real thing: a reply that reached a thread
 * while it was busy past the deadline is read, not refused as a timeout. Hostile: a deadline
 * that is no positive number, and a thread late on every timer.
 */
import { assertEquals } from "@std/assert";
import {
  type DeadlineClock,
  LATE_TIMER_MS,
  listeningDeadline,
  WorkerChannel,
  type WorkerLike,
  type WorkerRequest,
} from "../module.ts";

/**
 * A clock whose time the test sets, and whose timers fire when the test says.
 */
class TestClock implements DeadlineClock {
  time = 0;
  readonly timers: { run: () => void; ms: number; canceled: boolean }[] = [];
  now(): number {
    return this.time;
  }
  schedule(run: () => void, ms: number): () => void {
    const timer = { run, ms, canceled: false };
    this.timers.push(timer);
    return () => (timer.canceled = true);
  }
  /**
   * Fires the latest timer at `time`, as a thread that gets to it then.
   */
  fireAt(time: number): void {
    this.time = time;
    const timer = this.timers.at(-1);
    if (timer !== undefined && !timer.canceled) timer.run();
  }
}

Deno.test("deadline: a timer on time expires once, after the whole deadline", () => {
  const clock = new TestClock();
  let expired = 0;
  listeningDeadline(3_000, () => expired++, clock);
  assertEquals(clock.timers.map((timer) => timer.ms), [3_000]);
  clock.fireAt(3_010);
  assertEquals(expired, 1);
});

Deno.test("deadline: a timer late because the thread was busy waits again for as long as it was late", () => {
  const clock = new TestClock();
  let expired = 0;
  listeningDeadline(3_000, () => expired++, clock);
  // The thread was busy until 4,200 ms: 1,200 ms late, so it listens 1,200 ms more.
  clock.fireAt(4_200);
  assertEquals([expired, clock.timers.map((timer) => timer.ms)], [0, [3_000, 1_200]]);
  clock.fireAt(5_400);
  assertEquals(expired, 1);
});

Deno.test("deadline: a timer late by LATE_TIMER_MS or less expires at once", () => {
  const clock = new TestClock();
  let expired = 0;
  listeningDeadline(3_000, () => expired++, clock);
  clock.fireAt(3_000 + LATE_TIMER_MS);
  assertEquals([expired, clock.timers.length], [1, 1]);
});

Deno.test("deadline: waiting again never takes longer than the deadline itself", () => {
  const clock = new TestClock();
  listeningDeadline(1_000, () => {}, clock);
  clock.fireAt(60_000);
  assertEquals(clock.timers.map((timer) => timer.ms), [1_000, 1_000]);
});

Deno.test("deadline: a canceled deadline never expires, also once it waits again", () => {
  const clock = new TestClock();
  let expired = 0;
  const cancel = listeningDeadline(3_000, () => expired++, clock);
  clock.fireAt(5_000);
  cancel();
  clock.fireAt(10_000);
  assertEquals(expired, 0);
  assertEquals(clock.timers.map((timer) => timer.canceled), [false, true]);
});

Deno.test("hostile: a deadline that is no positive number expires on the first timer", () => {
  for (const deadline of [0, -5, Number.NaN]) {
    const clock = new TestClock();
    let expired = 0;
    listeningDeadline(deadline, () => expired++, clock);
    clock.fireAt(0);
    assertEquals(expired, 1, String(deadline));
  }
});

Deno.test("hostile: a thread late on every timer keeps listening while it is late, then expires", () => {
  const clock = new TestClock();
  let expired = 0;
  listeningDeadline(1_000, () => expired++, clock);
  // Three stalls in a row, each well past the deadline, then a timer on time.
  for (const time of [5_000, 10_000, 15_000]) clock.fireAt(time);
  assertEquals(expired, 0);
  clock.fireAt(16_000);
  assertEquals(expired, 1);
});

/**
 * A worker that answers each request with a message through a real port, so the answer waits
 * in the thread's queue as a worker's would.
 */
class PortWorker implements WorkerLike {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  readonly #channel = new MessageChannel();
  constructor() {
    this.#channel.port1.onmessage = (event) => this.onmessage?.(event);
  }
  postMessage(message: WorkerRequest): void {
    this.#channel.port2.postMessage({
      type: "pong",
      id: message.id,
      role: "board",
      protocol: 1,
      permissions: {
        read: "restricted",
        write: "restricted",
        net: "restricted",
        env: "restricted",
        run: "restricted",
        ffi: "restricted",
        sys: "restricted",
      },
    });
  }
  terminate(): void {
    this.#channel.port1.close();
    this.#channel.port2.close();
  }
}

Deno.test("deadline: a reply that came while the thread was busy past the deadline is read", async () => {
  const channel = new WorkerChannel(new PortWorker());
  try {
    const pong = channel.ping(100);
    // The thread is busy for well past the deadline while the answer waits in its queue.
    const started = performance.now();
    while (performance.now() - started < 100 + 3 * LATE_TIMER_MS) {
      // Busy, as a core reading 10,000 blocks is.
    }
    assertEquals((await pong).type, "pong");
  } finally {
    channel.close();
  }
});
