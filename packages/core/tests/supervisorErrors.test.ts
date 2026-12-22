/**
 * @module
 *
 * The supervisor's typed errors (ADR-0321), by fault injection on a fake clock: a worker broken
 * over and over has every failure logged as a NotoriousError with what it threw as the cause, a
 * worker stopped for good is logged as `worker.stopped`, and a log that throws stops nothing.
 */
import { assert, assertEquals } from "@std/assert";
import { isNotoriousError, type NotoriousError } from "@notorious/validation/errors";
import { ProtocolError } from "@notorious/protocol";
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

Deno.test("a worker broken again and again is logged typed each time, then stopped", async () => {
  const clock = new FakeClock();
  const logged: NotoriousError[] = [];
  const supervisor = new Supervisor(clock, (error) => logged.push(error));
  let breaks = 0;
  let stopped = false;
  const unit: Supervised = {
    name: "vault worker 1",
    ping: () => {
      breaks += 1;
      return Promise.reject(new ProtocolError("timeout", `no reply to ping ${breaks}`));
    },
    restart: () => Promise.resolve(),
    stop: () => (stopped = true),
  };
  supervisor.watch(unit);
  // Every ping times out, so the worker is broken again after each restart until it is stopped.
  await clock.advance(SUPERVISION.failureWindowMs - 1);
  assert(stopped);
  assertEquals(breaks, SUPERVISION.maxFailures);
  const silent = logged.filter((error) => isNotoriousError(error, "worker.silent"));
  assertEquals(silent.length, SUPERVISION.maxFailures);
  assert(silent.every((error) => error.recovery === "restart-worker"));
  const last = logged.at(-1);
  assert(isNotoriousError(last, "worker.stopped"));
  assertEquals(last.severity, "fatal");
  assertEquals(last.context, { worker: "vault worker 1", failures: SUPERVISION.maxFailures });
  supervisor.close();
});

Deno.test("a worker that throws a plain value on start is logged as unexpected", async () => {
  const clock = new FakeClock();
  const logged: NotoriousError[] = [];
  const supervisor = new Supervisor(clock, (error) => logged.push(error));
  const unit: Supervised = {
    name: "board worker 2",
    ping: () => Promise.reject("not even an error"),
    restart: () => Promise.reject(new RangeError("crashed on start")),
    stop: () => {},
  };
  supervisor.watch(unit);
  await clock.advance(SUPERVISION.failureWindowMs - 1);
  assert(
    logged.some((error) => error.code === "unexpected" && error.cause === "not even an error"),
  );
  assert(logged.some((error) => error.message === "crashed on start"));
  assertEquals(supervisor.stopped, ["board worker 2"]);
  supervisor.close();
});

Deno.test("a log that throws never stops the supervisor restarting", async () => {
  const clock = new FakeClock();
  const supervisor = new Supervisor(clock, () => {
    throw new Error("the log is broken");
  });
  let healthy = false;
  let restarts = 0;
  supervisor.watch({
    name: "search worker",
    ping: () => healthy ? Promise.resolve() : Promise.reject(new Error("down")),
    restart: () => {
      restarts += 1;
      healthy = true;
      return Promise.resolve();
    },
    stop: () => {},
  });
  await clock.advance(5_000);
  assertEquals(restarts, 1);
  assertEquals(supervisor.stopped, []);
  supervisor.close();
});
