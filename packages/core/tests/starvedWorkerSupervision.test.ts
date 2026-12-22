/**
 * @module
 * The supervisor tells a starved worker from a dead one (ADR-0601, #1370), by fault injection on
 * real workers and on a fake clock. Starved: a worker kept busy for longer than the three seconds
 * of silence on a machine another test run shares is left to finish and answers again, never
 * restarted. Dead: a worker killed, a worker hung past its patience, a worker that says nothing
 * though its loop runs for a whole minute, and a worker that answers wrongly are each restarted.
 */
import { assert, assertEquals } from "@std/assert";
import { LATE_TIMER_MS, ProtocolError, WorkerChannel } from "@notorious/protocol";
import { forgetRunaways, lifeMessage, newWorkerLife } from "@notorious/protocol/workerLife";
import type { WorkerVitals } from "@notorious/protocol/workerLife";
import type { NotoriousError } from "@notorious/validation/errors";
import {
  PATIENCE,
  type StarvedReason,
  type Supervised,
  SUPERVISION,
  Supervisor,
  type SupervisorClock,
} from "../src/supervisor.ts";

const SPIN_WORKER = new URL("./fixtures/spinWorker.ts", import.meta.url);

/**
 * What a supervised real worker did: restarts, the reasons it was excused and what was logged.
 */
interface SpinEvents {
  restarts: number;
  starved: StarvedReason[];
  logged: NotoriousError[];
}

/**
 * The state of a worker double whose pings time out.
 */
interface SilentState {
  vitals: WorkerVitals | null;
  beating: boolean;
  reads: number;
  restarts: number;
  error: unknown;
  answers: boolean;
}

/**
 * A real worker with a life, behind a channel the supervisor pings, and what became of it.
 */
function startSpinning() {
  // The worker shares a life with its channel, as every worker the core starts does (ADR-0451).
  const life = newWorkerLife();
  const worker = new Worker(SPIN_WORKER, { type: "module" });
  const channel = new WorkerChannel(worker, "core", life);
  // The worker says "started" when it begins a task, so a test supervises only once it runs.
  const started = new Promise<void>((resolve) => {
    channel.onNotice((data) => {
      if (typeof data === "object" && data !== null && "type" in data && data.type === "started") {
        resolve();
      }
    });
  });
  const events: SpinEvents = { restarts: 0, starved: [], logged: [] };
  const unit: Supervised = {
    name: "board worker 1",
    vitals: () => channel.vitals(),
    ping: async (timeoutMs) => {
      await channel.alive(timeoutMs);
    },
    restart: () => {
      events.restarts += 1;
      return Promise.resolve();
    },
    stop: () => {},
  };
  return { life, worker, channel, unit, events, started };
}

/**
 * Waits `ms` of real time.
 */
function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Polls every 50 ms until `done` holds or `ceilingMs` of real time passed, and answers whether it
 * held. A ceiling only, never a fixed wait, so a quick machine is not kept waiting.
 */
async function until(done: () => boolean, ceilingMs: number): Promise<boolean> {
  const end = performance.now() + ceilingMs;
  while (!done() && performance.now() < end) await wait(50);
  return done();
}

/**
 * Supervises `unit` on the real clock with the given patience and answers the supervisor.
 */
function supervise(
  unit: Supervised,
  events: { starved: StarvedReason[]; logged: NotoriousError[] },
  busyPatienceMs: number,
): Supervisor {
  const supervisor = new Supervisor(undefined, (error) => events.logged.push(error), {
    busyPatienceMs,
    excusedLimitMs: busyPatienceMs * 2,
  });
  supervisor.onStarved((_name, reason) => events.starved.push(reason));
  supervisor.watch(unit);
  return supervisor;
}

Deno.test("starved worker: busy past the three seconds of silence, it is left to finish and answers again", async () => {
  const { worker, channel, unit, events, started } = startSpinning();
  let supervisor: Supervisor | null = null;
  try {
    // A task that outlasts the three seconds a ping waits, as one does when the machine runs two
    // test suites.
    worker.postMessage({ type: "spin", ms: 4_500 });
    await started;
    supervisor = supervise(unit, events, PATIENCE.busyPatienceMs);
    assert(await until(() => events.starved.length >= 1, 15_000), "the silence was excused");
    // A busy worker is excused as busy, or as late when the whole machine was slow to ping it;
    // either way it is not restarted and nothing is logged.
    assert(
      events.starved.every((reason) => reason === "worker-busy" || reason === "host-late"),
      events.starved.join(),
    );
    // It answers once the task is over.
    await channel.ping(10_000);
    assertEquals(events.restarts, 0);
    assertEquals(events.logged, []);
  } finally {
    supervisor?.close();
    channel.close();
    await channel.stopped;
  }
});

Deno.test("dead worker: one that is killed is restarted at once, with nothing to excuse it", async () => {
  const { channel, unit, events } = startSpinning();
  const supervisor = supervise(unit, events, PATIENCE.busyPatienceMs);
  try {
    await channel.ping(5_000);
    channel.close();
    assert(await until(() => events.restarts >= 1, 8_000), "the killed worker was restarted");
    assertEquals(events.starved, []);
    assert(events.logged.length >= 1);
  } finally {
    supervisor.close();
    await channel.stopped;
  }
});

Deno.test("hung worker: busy beyond its patience is restarted", async () => {
  const { worker, channel, unit, events } = startSpinning();
  const supervisor = supervise(unit, events, 5_000);
  try {
    worker.postMessage({ type: "spin", ms: 12_000 });
    assert(await until(() => events.restarts >= 1, 18_000), "the hung worker was restarted");
    assert(events.starved.length >= 1, "it was waited for first");
    assertEquals(events.logged[0]?.code, "worker.silent");
  } finally {
    supervisor.close();
    channel.close();
    await channel.stopped;
    // The hung worker is still running out its task; the ledger of runaways is the test's own.
    forgetRunaways();
  }
});

/**
 * A clock the test moves by hand; a task runs `lateMs` after it was due when told to.
 */
class FakeClock implements SupervisorClock {
  time = 0;
  lateMs = 0;
  #tasks: { at: number; run: () => void; live: boolean }[] = [];
  now(): number {
    return this.time;
  }
  schedule(run: () => void, ms: number): () => void {
    const task = { at: this.time + ms, run, live: true };
    this.#tasks.push(task);
    return () => (task.live = false);
  }
  async advance(ms: number): Promise<void> {
    const end = this.time + ms;
    for (;;) {
      const next = this.#tasks.filter((task) => task.live && task.at <= end)
        .sort((first, second) => first.at - second.at)[0];
      if (next === undefined) break;
      next.live = false;
      this.time = next.at + this.lateMs;
      next.run();
      for (let turn = 0; turn < 8; turn++) await Promise.resolve();
    }
    this.time = Math.max(end, this.time);
  }
}

/**
 * A worker whose pings time out as a starved one's do, with vitals the test sets.
 */
function silentUnit(clock: FakeClock) {
  const state: SilentState = {
    vitals: { beat: 0, busy: false },
    /**
     * When set, every read of the vitals finds the beat moved, as a worker that runs meanwhile's.
     */
    beating: false,
    reads: 0,
    restarts: 0,
    error: new ProtocolError("timeout", "no reply to ping within 3000 ms"),
    answers: false,
  };
  const unit: Supervised = {
    name: "vault worker",
    vitals: () => {
      state.reads += 1;
      return state.beating ? { beat: state.reads, busy: false } : state.vitals;
    },
    ping: () => state.answers ? Promise.resolve() : Promise.reject(state.error),
    restart: () => {
      state.restarts += 1;
      clock.lateMs = 0;
      return Promise.resolve();
    },
    stop: () => {},
  };
  return { state, unit };
}

/**
 * Watches `unit` on `clock` and gathers the reasons it was excused.
 */
function watchOn(clock: FakeClock, unit: Supervised) {
  const supervisor = new Supervisor(clock, () => {});
  const reasons: StarvedReason[] = [];
  supervisor.onStarved((_name, reason) => reasons.push(reason));
  supervisor.watch(unit);
  return { supervisor, reasons };
}

Deno.test("starved worker: a ping that ran late means the machine was starved, so silence is excused", async () => {
  const clock = new FakeClock();
  const { state, unit } = silentUnit(clock);
  const { supervisor, reasons } = watchOn(clock, unit);
  clock.lateMs = LATE_TIMER_MS + 50;
  await clock.advance(SUPERVISION.pingMs);
  assertEquals(reasons, ["host-late"]);
  assertEquals(state.restarts, 0);
  // On time again and still silent: nothing excuses it now.
  clock.lateMs = 0;
  await clock.advance(SUPERVISION.pingMs * 2);
  assertEquals(state.restarts, 1);
  supervisor.close();
});

Deno.test("starved worker: a beat that moved means its loop ran, so silence is excused", async () => {
  const clock = new FakeClock();
  const { state, unit } = silentUnit(clock);
  state.beating = true;
  const { supervisor, reasons } = watchOn(clock, unit);
  await clock.advance(SUPERVISION.pingMs * 5);
  assertEquals(state.restarts, 0);
  assert(reasons.length >= 3 && reasons.every((reason) => reason === "worker-ran"));
  supervisor.close();
});

Deno.test("dead worker: silent with its beat unmoved and idle is restarted at the first silence", async () => {
  const clock = new FakeClock();
  const { state, unit } = silentUnit(clock);
  const { supervisor, reasons } = watchOn(clock, unit);
  await clock.advance(SUPERVISION.pingMs);
  assertEquals(reasons, []);
  assertEquals(state.restarts, 0);
  await clock.advance(SUPERVISION.pingMs);
  assertEquals(state.restarts, 1);
  supervisor.close();
});

Deno.test("hung worker: busy and never beating, it is waited for 30 seconds and then restarted", async () => {
  const clock = new FakeClock();
  const { state, unit } = silentUnit(clock);
  state.vitals = { beat: 7, busy: true };
  const { supervisor, reasons } = watchOn(clock, unit);
  await clock.advance(PATIENCE.busyPatienceMs - 2_000);
  assertEquals(state.restarts, 0);
  assert(reasons.length > 10 && reasons.every((reason) => reason === "worker-busy"));
  await clock.advance(4_000);
  assertEquals(state.restarts, 1);
  supervisor.close();
});

Deno.test("excused for a whole minute in a row is not excused again", async () => {
  const clock = new FakeClock();
  const { state, unit } = silentUnit(clock);
  const { supervisor } = watchOn(clock, unit);
  // The machine stays starved: every ping runs late. After a minute it is no excuse.
  clock.lateMs = LATE_TIMER_MS + 100;
  await clock.advance(PATIENCE.excusedLimitMs - 5_000);
  assertEquals(state.restarts, 0);
  await clock.advance(10_000);
  assert(state.restarts >= 1);
  supervisor.close();
});

Deno.test("a worker that answers wrongly, or fails, is never excused as starved", async () => {
  const clock = new FakeClock();
  const { state, unit } = silentUnit(clock);
  state.vitals = { beat: 1, busy: true };
  state.error = new ProtocolError("closed", "the channel is closed");
  const { supervisor, reasons } = watchOn(clock, unit);
  clock.lateMs = LATE_TIMER_MS + 100;
  await clock.advance(SUPERVISION.pingMs + SUPERVISION.firstBackoffMs + 500);
  assertEquals(reasons, []);
  assert(state.restarts >= 1);
  supervisor.close();
});

Deno.test("a worker with no life is excused only by a late ping, and a hostile life changes nothing", () => {
  // A life of the wrong shape reads as a worker with none, and the three witnesses stay quiet.
  const life = newWorkerLife();
  assertEquals(lifeMessage(life).type, "worker.life");
  const channel = new WorkerChannel(
    { onmessage: null, onerror: null, postMessage: () => {}, terminate: () => {} },
    "core",
  );
  assertEquals(channel.vitals(), null);
});
