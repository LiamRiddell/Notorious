/**
 * @module
 * The spare board worker and a worker's own failure (#1445): the pool keeps one worker started
 * and idle, so a worker that fails is replaced by one already running; a spare that cannot start
 * or fails while it waits is let go and never loops; closing waits for a spare still starting;
 * and `failWorkerOf` ends a worker as its own failure would, leaving the restart to the
 * supervisor and its backoff. The workers here are stand-ins, so every start is counted and can
 * be held; `boardRecovery.test.ts` in `benchmarks` proves the recovery on the real workers.
 */
import { assert, assertEquals } from "@std/assert";
import { eventually, present } from "#test-kit";
import { WorkerChannel, type WorkerLike } from "@notorious/protocol";
import { IOError, type NotoriousError } from "@notorious/validation/errors";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { BoardPool } from "../src/boardPool.ts";
import { SUPERVISION, Supervisor, type SupervisorClock } from "../src/supervisor.ts";
import { THREAD_SPECIFICATIONS } from "../src/threads.ts";

const BOARD = present(THREAD_SPECIFICATIONS.find((thread) => thread.role === "board"));

/**
 * A board worker that answers nothing, and says when it was ended.
 */
class QuietWorker implements WorkerLike {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  ended = false;
  postMessage(): void {}
  terminate(): void {
    this.ended = true;
  }
  /**
   * Fails as the runtime reports a worker that died.
   */
  fail(): void {
    this.onerror?.(new ErrorEvent("error", { message: "stand-in failure", cancelable: true }));
  }
}

/**
 * Starts stand-in workers, counting each start: a start whose number (from 0) is in `held` waits
 * until `release` is called, and one in `failing` is refused.
 */
class Starts {
  readonly workers: QuietWorker[] = [];
  readonly held = new Set<number>();
  readonly failing = new Set<number>();
  readonly #waiting: (() => void)[] = [];

  readonly start = async () => {
    const index = this.workers.length;
    const worker = new QuietWorker();
    this.workers.push(worker);
    if (this.held.has(index)) await new Promise<void>((resolve) => this.#waiting.push(resolve));
    if (this.failing.has(index)) {
      throw new IOError({ code: "worker.failed", message: `stand-in start ${index} failed` });
    }
    return { specification: BOARD, channel: new WorkerChannel(worker) };
  };

  /**
   * Lets every held start finish.
   */
  release(): void {
    for (const resolve of this.#waiting.splice(0)) resolve();
  }

  worker(index: number): QuietWorker {
    return present(this.workers[index], `worker ${index}`);
  }
}

/**
 * A clock the test moves by hand, for the supervisor's own timers.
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
   * Moves the clock on by `ms`, running every task that falls due.
   */
  advance(ms: number): void {
    const end = this.time + ms;
    for (;;) {
      const next = this.#tasks.filter((task) => task.live && task.at <= end)
        .sort((first, second) => first.at - second.at)[0];
      if (next === undefined) break;
      next.live = false;
      this.time = next.at;
      next.run();
    }
    this.time = end;
  }
}

Deno.test("spare: the pool starts a spare beside its workers, and a restart takes it without waiting for a start", async () => {
  const starts = new Starts();
  const pool = await BoardPool.start(1, starts.start);
  try {
    assertEquals(await pool.spareReady(), true);
    assertEquals(starts.workers.length, 2);
    // The next start, the new spare, is held: the restart is done all the same.
    starts.held.add(2);
    assertEquals(await pool.restartWorkerOf("board"), []);
    assertEquals(starts.workers.length, 3);
    assertEquals([starts.worker(0).ended, starts.worker(1).ended], [true, false]);
    assertEquals(await Promise.race([pool.spareReady(), Promise.resolve("waiting")]), "waiting");
    starts.release();
    assertEquals(await pool.spareReady(), true);
  } finally {
    await pool.close();
  }
  assert(starts.workers.every((worker) => worker.ended), "a worker was left running");
});

Deno.test("spare: a pool told to keep none starts its workers alone, and a restart starts one", async () => {
  const starts = new Starts();
  const pool = await BoardPool.start(2, starts.start, { spare: false });
  try {
    assertEquals(starts.workers.length, 2);
    assertEquals(await pool.spareReady(), false);
    await pool.restartWorkerOf("board");
    assertEquals(starts.workers.length, 3);
    assertEquals(await pool.spareReady(), false);
  } finally {
    await pool.close();
  }
});

Deno.test("hostile: a spare that cannot start is logged, and a restart starts a worker of its own", async () => {
  const starts = new Starts();
  starts.failing.add(1);
  const logged: string[] = [];
  const restore = routeErrorLog((line) => logged.push(line));
  const pool = await BoardPool.start(1, starts.start);
  try {
    assertEquals(await pool.spareReady(), false);
    assert(logged.some((line) => line.includes("stand-in start 1 failed")), logged.join("\n"));
    // The failed spare is not started again on its own: nothing loops.
    assertEquals(starts.workers.length, 2);
    await pool.restartWorkerOf("board");
    // A fresh worker for the slot, then a new spare.
    assertEquals(starts.workers.length, 4);
    assertEquals([starts.worker(2).ended, starts.worker(3).ended], [false, false]);
    assertEquals(await pool.spareReady(), true);
  } finally {
    await pool.close();
    restore();
  }
});

Deno.test("hostile: a spare that fails while it waits is let go, and never put in a slot", async () => {
  const starts = new Starts();
  const pool = await BoardPool.start(1, starts.start);
  try {
    assertEquals(await pool.spareReady(), true);
    starts.worker(1).fail();
    assertEquals(await pool.spareReady(), false);
    assertEquals(starts.workers.length, 2);
    await pool.restartWorkerOf("board");
    // The dead spare was skipped: the slot has a worker started for it, and a new spare waits.
    assertEquals(starts.workers.length, 4);
    assertEquals(starts.worker(2).ended, false);
    assertEquals(await pool.spareReady(), true);
  } finally {
    await pool.close();
  }
});

Deno.test("spare: closing the pool while its spare starts waits for it and leaves nothing running", async () => {
  const starts = new Starts();
  starts.held.add(1);
  const pool = await BoardPool.start(1, starts.start);
  let closed = false;
  const closing = pool.close().then(() => (closed = true));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assertEquals(closed, false);
  starts.release();
  await closing;
  assert(starts.workers.every((worker) => worker.ended), "the spare was left running");
});

Deno.test("hostile: a restart that finishes after the pool closed keeps nothing running", async () => {
  const starts = new Starts();
  const pool = await BoardPool.start(1, starts.start, { spare: false });
  starts.held.add(1);
  const restarting = pool.restartWorkerOf("board").then(() => null, (error) => error);
  await eventually(() => starts.workers.length === 2, "the restart's start");
  const closing = pool.close();
  starts.release();
  await closing;
  const refused = await restarting;
  assert(refused instanceof Error && refused.message.includes("stopped while one started"));
  assert(starts.workers.every((worker) => worker.ended), "a worker was left running");
});

Deno.test("fail: a worker failed by hand is the supervisor's to restart after its backoff, counted once", async () => {
  const starts = new Starts();
  const pool = await BoardPool.start(1, starts.start);
  const clock = new FakeClock();
  const logged: NotoriousError[] = [];
  const supervisor = new Supervisor(clock, (error) => logged.push(error));
  const crashes: string[] = [];
  supervisor.onCrash((_error, did) => crashes.push(did));
  const lost: (readonly string[])[] = [];
  pool.onLost((boards) => lost.push(boards));
  try {
    await pool.spareReady();
    pool.supervise(supervisor, () => clock.now());
    pool.failWorkerOf("board");
    // A second failure of the worker already ended changes nothing.
    pool.failWorkerOf("board");
    assertEquals(starts.worker(0).ended, true);
    assertEquals(crashes, ["restart-worker"]);
    assertEquals(lost, []);
    clock.advance(SUPERVISION.firstBackoffMs - 1);
    assertEquals(lost, []);
    clock.advance(1);
    await eventually(() => lost.length === 1, "the restart");
    assertEquals(lost, [[]]);
    assertEquals(starts.worker(1).ended, false);
    assertEquals(logged, []);
  } finally {
    supervisor.close();
    await pool.close();
  }
});

Deno.test("fail: with no supervisor, a worker failed by hand is restarted at once", async () => {
  const starts = new Starts();
  const pool = await BoardPool.start(1, starts.start);
  const lost: (readonly string[])[] = [];
  pool.onLost((boards) => lost.push(boards));
  try {
    pool.failWorkerOf("board");
    await eventually(() => lost.length === 1, "the restart");
    assertEquals(starts.worker(0).ended, true);
  } finally {
    await pool.close();
  }
});

Deno.test("hostile: failing a worker of a closed pool, or under any board name, never throws or starts one", async () => {
  const starts = new Starts();
  const pool = await BoardPool.start(1, starts.start, { spare: false });
  const lost: (readonly string[])[] = [];
  pool.onLost((boards) => lost.push(boards));
  for (const board of ["", "__proto__", "constructor", "x".repeat(100_000)]) {
    pool.failWorkerOf(board);
    await eventually(() => lost.length === 1, `the restart for ${board.slice(0, 20)}`);
    lost.length = 0;
  }
  await pool.close();
  const started = starts.workers.length;
  pool.failWorkerOf("board");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assertEquals([starts.workers.length, lost.length], [started, 0]);
});
