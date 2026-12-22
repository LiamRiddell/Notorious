/**
 * @module
 * A board worker busy with one long task is left to finish it (#1436): the supervisor pings it,
 * no pong comes for three seconds, but the worker said it was working meanwhile, so it is not
 * restarted and is pinged again a second later. A worker silent the whole time is restarted as
 * before. The pings run on a fake clock and wait the real three seconds a ping waits.
 */
import { assertEquals } from "@std/assert";
import { present } from "#test-kit";
import { WorkerChannel, type WorkerLike, type WorkerRequest } from "@notorious/protocol";
import type { NotoriousError } from "@notorious/validation/errors";
import { BoardPool } from "../src/boardPool.ts";
import { SUPERVISION, Supervisor, type SupervisorClock } from "../src/supervisor.ts";
import { THREAD_SPECIFICATIONS } from "../src/threads.ts";

const BOARD = present(THREAD_SPECIFICATIONS.find((thread) => thread.role === "board"));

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

/**
 * A board worker that never answers a ping; while `working`, it says it is working every
 * 200 ms after each ping, as a worker applying 10,000 calls pulses.
 */
class BusyWorker implements WorkerLike {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  pings = 0;
  readonly #timers = new Set<ReturnType<typeof setInterval>>();
  constructor(readonly working: boolean) {}
  postMessage(message: WorkerRequest): void {
    if (message.type !== "ping") return;
    this.pings += 1;
    if (!this.working) return;
    const timer = setInterval(() => {
      this.onmessage?.(new MessageEvent("message", { data: { type: "working" } }));
    }, 200);
    this.#timers.add(timer);
  }
  terminate(): void {
    for (const timer of this.#timers) clearInterval(timer);
    this.#timers.clear();
  }
}

/**
 * Supervises a pool of one fake board worker, with no spare, through one ping and its three
 * seconds of wait; answers the worker, how many workers were started and what the supervisor
 * logged.
 */
async function superviseOnePing(working: boolean) {
  const workers: BusyWorker[] = [];
  const pool = await BoardPool.start(1, () => {
    const worker = new BusyWorker(working);
    workers.push(worker);
    return Promise.resolve({ specification: BOARD, channel: new WorkerChannel(worker) });
  }, { spare: false });
  const clock = new FakeClock();
  const logged: NotoriousError[] = [];
  const supervisor = new Supervisor(clock, (error) => logged.push(error));
  try {
    pool.supervise(supervisor, () => clock.now());
    clock.advance(SUPERVISION.pingMs);
    // The ping waits its real three seconds, then the supervisor decides.
    await new Promise((resolve) => setTimeout(resolve, SUPERVISION.silentMs + 400));
    clock.advance(SUPERVISION.pingMs);
    await new Promise((resolve) => setTimeout(resolve, 50));
    return { first: present(workers[0], "the first worker"), started: workers.length, logged };
  } finally {
    supervisor.close();
    await pool.close();
  }
}

Deno.test("supervision: a board worker that says it is working is not restarted, and pinged again", async () => {
  const { first, started, logged } = await superviseOnePing(true);
  assertEquals(logged.map((error) => error.code), []);
  assertEquals(started, 1);
  assertEquals(first.pings, 2);
});

Deno.test("supervision: a board worker silent for three seconds is restarted, as before", async () => {
  const { started, logged } = await superviseOnePing(false);
  assertEquals(logged.map((error) => error.code), ["worker.silent"]);
  assertEquals(started, 2);
});
