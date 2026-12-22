/**
 * @module
 * A thread's pulses (#1436): a task shorter than PULSE_MS sends nothing, a longer one sends a
 * working notice once it has run that long and one every PULSE_MS after, each task counts
 * afresh, and a thread nobody serves sends nothing. Hostile: a clock that runs backwards or
 * jumps, and a pulse with nowhere to go.
 */
import { assert, assertEquals } from "@std/assert";
import {
  pulse,
  PULSE_MS,
  sendPulsesTo,
  serveWorker,
  type WorkerReply,
  type WorkerScope,
  type WorkingNotice,
} from "../module.ts";

/**
 * A clock that moves `stepMs` each time it is read, as a loop doing that much work per pulse.
 */
function steppingClock(stepMs: number): () => number {
  let now = 0;
  return () => (now += stepMs);
}

/**
 * Runs `run` with pulses posted to a list, timed by `now`; answers what was posted.
 */
function pulsesOf(now: () => number, run: () => void): WorkingNotice[] {
  const posted: WorkingNotice[] = [];
  sendPulsesTo((notice) => posted.push(notice), now);
  try {
    run();
  } finally {
    sendPulsesTo(null);
  }
  return posted;
}

/**
 * Calls `pulse` `count` times in one task.
 */
function pulses(count: number): void {
  for (let i = 0; i < count; i++) pulse();
}

Deno.test("pulse: a task shorter than PULSE_MS sends nothing", () => {
  assertEquals(pulsesOf(steppingClock(1), () => pulses(PULSE_MS - 1)), []);
});

Deno.test("pulse: a long task says it is working once it has run PULSE_MS, then every PULSE_MS", () => {
  // Pulses a millisecond apart: notices at 500, 1,000 and 1,500 ms into a 2,000 ms task.
  const posted = pulsesOf(steppingClock(1), () => pulses(4 * PULSE_MS));
  assertEquals(posted, [{ type: "working" }, { type: "working" }, { type: "working" }]);
});

Deno.test("pulse: each task counts afresh, so two short tasks send nothing", async () => {
  const posted: WorkingNotice[] = [];
  sendPulsesTo((notice) => posted.push(notice), steppingClock(1));
  try {
    pulses(PULSE_MS - 100);
    // The task ends: its microtasks run before this test goes on.
    await Promise.resolve();
    pulses(PULSE_MS - 100);
    assertEquals(posted, []);
  } finally {
    sendPulsesTo(null);
  }
});

Deno.test("pulse: a thread nobody serves sends nothing, however long it works", () => {
  sendPulsesTo(null);
  // Nothing to post to: the pulses are a clock read each, and no error.
  pulses(10_000);
});

Deno.test("hostile: a clock that runs backwards sends nothing, and one that jumps sends one each", () => {
  assertEquals(pulsesOf(steppingClock(-1_000), () => pulses(100)), []);
  // A clock that leaps a minute per read: at most one notice per pulse, never a burst.
  assertEquals(pulsesOf(steppingClock(60_000), () => pulses(5)).length, 4);
});

Deno.test("pulse: a served worker posts its working notices through its scope", () => {
  const posted: (WorkerReply | WorkingNotice)[] = [];
  const scope: WorkerScope = {
    onmessage: null,
    onmessageerror: null,
    postMessage: (message) => void posted.push(message),
  };
  serveWorker("board", scope);
  try {
    // A real task of a little over PULSE_MS, pulsing as it goes.
    const started = performance.now();
    while (performance.now() - started < PULSE_MS + 150) pulse();
    assert(posted.length >= 1, `posted ${posted.length} notices`);
    assert(posted.every((message) => message.type === "working"));
  } finally {
    sendPulsesTo(null);
  }
});
