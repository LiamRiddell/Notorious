/**
 * The supervisor (#267), on a fake clock: pings each second, restarts a failed or silent worker
 * after 100 ms doubling to 5 s, stops one that fails three times in a minute, and never loops.
 */
import { assert, assertEquals } from "@std/assert";
import { LimitExceededError } from "@notorious/validation/errors";
import {
  type Supervised,
  SUPERVISION,
  Supervisor,
  type SupervisorClock,
} from "../src/supervisor.ts";

/**
 * A clock the test moves by hand.
 */
class FakeClock implements SupervisorClock {
  time = 0;
  #tasks: { at: number; run: () => void; live: boolean }[] = [];

  now(): number {
    return this.time;
  }

  schedule(run: () => void, ms: number): () => void {
    const task = { at: this.time + ms, run, live: true };
    this.#tasks.push(task);
    return () => (task.live = false);
  }

  /**
   * Moves the clock on, running every task that falls due, and letting promises settle.
   */
  async advance(ms: number): Promise<void> {
    const end = this.time + ms;
    for (;;) {
      const next = this.#tasks.filter((task) => task.live && task.at <= end)
        .sort((first, second) => first.at - second.at)[0];
      if (next === undefined) break;
      next.live = false;
      this.time = next.at;
      next.run();
      for (let turn = 0; turn < 5; turn++) await Promise.resolve();
    }
    this.time = end;
  }
}

/**
 * A worker double whose health the test sets.
 */
function worker(name = "board worker 1") {
  const restarts: number[] = [];
  const state = { healthy: true, startable: true, pings: 0, restarts, stopped: false };
  const unit = (clock: FakeClock): Supervised => ({
    name,
    ping: () => {
      state.pings += 1;
      return state.healthy ? Promise.resolve() : Promise.reject(new Error("silent for 3 s"));
    },
    restart: () => {
      state.restarts.push(clock.now());
      return state.startable ? Promise.resolve() : Promise.reject(new Error("crashed on start"));
    },
    stop: () => (state.stopped = true),
  });
  return { state, unit };
}

Deno.test("supervisor: a healthy worker is pinged each second and never restarted", async () => {
  const clock = new FakeClock();
  const supervisor = new Supervisor(clock);
  const { state, unit } = worker();
  supervisor.watch(unit(clock));
  await clock.advance(10_000);
  assertEquals(state.pings, 10);
  assertEquals(state.restarts, []);
  supervisor.close();
});

Deno.test("supervisor: a silent worker restarts after 100 ms, then 200 ms, and is stopped at three", async () => {
  const clock = new FakeClock();
  const supervisor = new Supervisor(clock);
  const stopped: string[] = [];
  supervisor.onStopped((name) => stopped.push(name));
  const { state, unit } = worker();
  supervisor.watch(unit(clock));
  state.healthy = false;
  await clock.advance(1_000);
  await clock.advance(100);
  assertEquals(state.restarts, [1_100]);
  await clock.advance(1_000 + 200);
  assertEquals(state.restarts, [1_100, 2_300]);
  await clock.advance(5_000);
  // The third failure inside a minute stops it instead of a third restart.
  assertEquals(state.restarts.length, 2);
  assertEquals([state.stopped, stopped, supervisor.stopped], [true, ["board worker 1"], [
    "board worker 1",
  ]]);
  await clock.advance(60_000);
  assertEquals(state.restarts.length, 2, "a stopped worker is never restarted");
  supervisor.close();
});

Deno.test("supervisor: a restart refused for runaways stops the worker at once, never a third try (ADR-0451)", async () => {
  const clock = new FakeClock();
  const supervisor = new Supervisor(clock, () => {});
  const stopped: string[] = [];
  supervisor.onStopped((name) => stopped.push(name));
  const restarts: number[] = [];
  const state = { stopped: false };
  supervisor.watch({
    name: "board worker 1",
    ping: () => Promise.reject(new Error("silent for 3 s")),
    restart: () => {
      restarts.push(clock.now());
      return Promise.reject(
        new LimitExceededError({ code: "worker.runaways", message: "2 runaways still run" }),
      );
    },
    stop: () => (state.stopped = true),
  });
  await clock.advance(1_000 + 100);
  assertEquals(restarts, [1_100]);
  assertEquals([state.stopped, stopped], [true, ["board worker 1"]]);
  await clock.advance(60_000);
  assertEquals(restarts.length, 1, "nothing more is started beside the runaways");
  supervisor.close();
});

Deno.test("supervisor: a worker that crashes on every start is stopped, never loops", async () => {
  const clock = new FakeClock();
  const supervisor = new Supervisor(clock);
  const { state, unit } = worker();
  const report = supervisor.watch(unit(clock));
  state.startable = false;
  report();
  await clock.advance(30_000);
  assert(state.restarts.length <= SUPERVISION.maxFailures);
  assertEquals(state.stopped, true);
  supervisor.close();
});

Deno.test("supervisor: a reported failure is handled at once, and backoff resets after a quiet minute", async () => {
  const clock = new FakeClock();
  const supervisor = new Supervisor(clock);
  const { state, unit } = worker();
  const report = supervisor.watch(unit(clock));
  report();
  await clock.advance(100);
  assertEquals(state.restarts, [100]);
  report();
  await clock.advance(200);
  assertEquals(state.restarts, [100, 300]);
  // A quiet minute later, the next failure waits 100 ms again, and is the first in its window.
  await clock.advance(SUPERVISION.failureWindowMs + 1_000);
  report();
  await clock.advance(100);
  assertEquals(state.restarts.at(-1), clock.now());
  assertEquals(state.stopped, false);
  supervisor.close();
});

Deno.test("supervisor: one worker's failures never stop another", async () => {
  const clock = new FakeClock();
  const supervisor = new Supervisor(clock);
  const failing = worker("board worker 1");
  const healthy = worker("board worker 2");
  supervisor.watch(failing.unit(clock));
  supervisor.watch(healthy.unit(clock));
  failing.state.healthy = false;
  await clock.advance(20_000);
  assertEquals([failing.state.stopped, healthy.state.stopped], [true, false]);
  assertEquals(healthy.state.restarts, []);
  assert(healthy.state.pings >= 19);
  supervisor.close();
});

Deno.test("supervisor: the limits are core.md's", () => {
  assertEquals(SUPERVISION, {
    pingMs: 1_000,
    silentMs: 3_000,
    firstBackoffMs: 100,
    maxBackoffMs: 5_000,
    failureWindowMs: 60_000,
    maxFailures: 3,
  });
});
