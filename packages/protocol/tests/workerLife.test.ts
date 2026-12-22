/**
 * A worker that won't stop is never stacked (workerLife.ts, ADR-0451), on real workers: a worker
 * spinning or allocating past its stop is ended all the same and kept as a runaway, one is
 * tolerated and a second refuses every new start with `worker.runaways` (recovery `restart-app`)
 * and tells the listeners; a loop of ours that pulses ends at the stop flag within the grace; a
 * runaway that finishes is let go. The hostile paths: lives of the wrong shape, forged life
 * messages, a listener that throws, a terminate that throws.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  isNotoriousError,
  LimitExceededError,
  UnexpectedError,
} from "@notorious/validation/errors";
import { routeErrorLog } from "@notorious/validation/errorReports";
import {
  adoptWorkerLife,
  assertMayStart,
  forgetRunaways,
  forgetWorkerLife,
  LIFE,
  LIFE_MESSAGE,
  lifeMessage,
  markBusy,
  newWorkerLife,
  onRunaways,
  runawayCount,
  stopRequested,
  stopWorker,
  throwIfStopRequested,
  WorkerChannel,
} from "../module.ts";

const RUNAWAY_WORKER = new URL("./fixtures/runawayWorker.ts", import.meta.url);

/**
 * A short grace, so the tests do not wait out the real one.
 */
const GRACE_MS = 100;

/**
 * A served worker with its life, and the messages it posts.
 */
function startRunaway() {
  const life = newWorkerLife();
  const worker = new Worker(RUNAWAY_WORKER, { type: "module" });
  const heard = new Map<string, unknown>();
  const waiters = new Map<string, (data: unknown) => void>();
  worker.onmessage = (event: MessageEvent) => {
    const type = typeOf(event.data);
    heard.set(type, event.data);
    waiters.get(type)?.(event.data);
  };
  worker.postMessage(lifeMessage(life));
  // The first message of `type` the worker posts, whether it came already or comes later.
  const told = (type: string) =>
    new Promise<unknown>((resolve) => {
      if (heard.has(type)) return resolve(heard.get(type));
      waiters.set(type, resolve);
    });
  return { life, worker, told };
}

/**
 * The type a message names, or nothing.
 */
function typeOf(data: unknown): string {
  if (typeof data !== "object" || data === null || !("type" in data)) return "";
  return typeof data.type === "string" ? data.type : "";
}

/**
 * Starts a worker on `task` for `ms`, and answers once it said it started.
 */
async function busyWorker(task: "spin" | "allocate" | "pulse", ms: number) {
  const started = startRunaway();
  started.worker.postMessage({ type: task, ms });
  await started.told("started");
  return started;
}

/**
 * Waits until `ready` holds, reading every 20 ms, for at most `ms`.
 */
async function until(ready: () => boolean, ms: number): Promise<boolean> {
  const end = performance.now() + ms;
  while (!ready() && performance.now() < end) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return ready();
}

/**
 * Runs `body` with the error log kept, and answers its lines.
 */
async function logged(body: () => Promise<void>): Promise<string[]> {
  const lines: string[] = [];
  const restore = routeErrorLog((line) => lines.push(line));
  try {
    await body();
  } finally {
    restore();
    forgetRunaways();
  }
  return lines;
}

Deno.test("life: an idle worker is ended at once and counts as no runaway", async () => {
  await logged(async () => {
    const { life, worker, told } = startRunaway();
    worker.postMessage({ type: "spin", ms: 0 });
    await told("started");
    assert(await until(() => Atomics.load(life, 0) === LIFE.IDLE, 2_000), "the worker went idle");
    assertEquals(
      await stopWorker(life, () => worker.terminate(), { part: "board-worker", graceMs: GRACE_MS }),
      "ended",
    );
    assertEquals(runawayCount(), 0);
  });
});

Deno.test("fault: a spinning worker runs past its stop, is ended anyway and kept as a runaway", async () => {
  const lines = await logged(async () => {
    const { life, worker } = await busyWorker("spin", 1_500);
    assertEquals(Atomics.load(life, 0), LIFE.BUSY);
    const outcome = await stopWorker(life, () => worker.terminate(), {
      part: "board-worker",
      graceMs: GRACE_MS,
    });
    assertEquals(outcome, "runaway");
    assertEquals(runawayCount(), 1);
    // One runaway is tolerated: a replacement may start beside it.
    assertMayStart("board-worker");
    // Once its loop returns, it says it is idle even though it was ended, and is let go.
    assert(await until(() => runawayCount() === 0, 5_000), "the runaway was let go");
  });
  assert(lines.some((line) => line.includes("worker.runaway")), "the runaway is logged");
});

Deno.test("fault: an allocating worker runs past its stop, and is kept as a runaway", async () => {
  await logged(async () => {
    const { life, worker } = await busyWorker("allocate", 1_500);
    const outcome = await stopWorker(life, () => worker.terminate(), {
      part: "content-worker",
      graceMs: GRACE_MS,
    });
    assertEquals(outcome, "runaway");
    assertEquals(runawayCount(), 1);
    assert(await until(() => runawayCount() === 0, 5_000), "the runaway was let go");
  });
});

Deno.test("fault: a second runaway refuses every new start and tells the listeners, never a third worker", async () => {
  await logged(async () => {
    const told: LimitExceededError[] = [];
    onRunaways((error) => told.push(error));
    // A listener that throws is logged and never stops the refusal.
    onRunaways(() => {
      throw new LimitExceededError({ code: "limit.exceeded", message: "a broken listener" });
    });
    const first = await busyWorker("spin", 2_000);
    const second = await busyWorker("allocate", 2_000);
    for (const { life, worker } of [first, second]) {
      await stopWorker(life, () => worker.terminate(), { part: "board-worker", graceMs: GRACE_MS });
    }
    assertEquals(runawayCount(), 2);
    const refused = assertThrows(() => assertMayStart("board-worker"), LimitExceededError);
    assertEquals(refused.code, "worker.runaways");
    assertEquals(refused.recovery, "restart-app");
    assertEquals(refused.severity, "fatal");
    assertEquals(refused.context, { runaways: 2, limit: 1 });
    assertEquals(told.length, 1);
    assert(await until(() => runawayCount() === 0, 6_000), "both runaways were let go");
    assertMayStart("board-worker");
  });
});

Deno.test("life: a loop of ours that pulses ends at the stop flag within the grace", async () => {
  await logged(async () => {
    const { life, worker, told } = await busyWorker("pulse", 5_000);
    const ended = told("pulse.ended");
    // The worker is ended once its last word is read, so a message in flight is not lost.
    const outcome = await stopWorker(life, () => {}, { part: "board-worker", graceMs: 3_000 });
    assertEquals(outcome, "ended", "a five second loop left BUSY at the stop, not at its end");
    assertEquals(runawayCount(), 0);
    assertEquals(await ended, { type: "pulse.ended", how: "worker.stop-requested" });
    worker.terminate();
  });
});

/**
 * A worker whose thread will not be ended by `terminate`, as one stuck in a library's long loop
 * is: the only way out is `end`, so whether the stop finds a runaway never depends on how fast
 * the machine ends a thread (#2985, #2928).
 */
class StubbornWorker extends Worker {
  override terminate(): void {}
  end(): void {
    super.terminate();
  }
}

Deno.test("life: a channel with a life closes through the stop, and says how it ended", async () => {
  await logged(async () => {
    const worker = new StubbornWorker(RUNAWAY_WORKER, { type: "module" });
    const life = newWorkerLife();
    const channel = new WorkerChannel(worker, "board-worker", life);
    await channel.ping(30_000);
    // The worker spins until the test lets it go, so on any machine however loaded the stop finds
    // it busy and the end is never the worker's own (#2985, #2928): there is no spin to outlast.
    const release = new Int32Array(new SharedArrayBuffer(4));
    try {
      // The worker says it started before it spins, so the BUSY read below is the spin's own and
      // never the ping's, which the worker may not have marked idle again yet.
      const started = new Promise<void>((resolve) =>
        worker.addEventListener("message", (event) => {
          if (typeOf(event.data) === "started") resolve();
        })
      );
      channel.post({ type: "hang", release: release.buffer });
      await started;
      assert(await until(() => Atomics.load(life, 0) === LIFE.BUSY, 30_000));
      channel.close();
      assertEquals(await channel.stopped, "runaway");
    } finally {
      // Let the spin go, so the thread ends and the runaway is let go.
      Atomics.store(release, 0, 1);
      worker.end();
    }
    assert(await until(() => runawayCount() === 0, 30_000));
  });
});

Deno.test("hostile: lives of the wrong shape and forged life messages are taken and ignored", () => {
  try {
    assertEquals(adoptWorkerLife({ type: "ping" }), false);
    assertEquals(adoptWorkerLife(null), false);
    assertEquals(adoptWorkerLife("worker.life"), false);
    // Forged lives are the life message all the same, so nothing else reads them, but share nothing.
    for (
      const forged of [
        { type: LIFE_MESSAGE },
        { type: LIFE_MESSAGE, life: new ArrayBuffer(8) },
        { type: LIFE_MESSAGE, life: new SharedArrayBuffer(4) },
        { type: LIFE_MESSAGE, life: { byteLength: 8 } },
        JSON.parse('{"type":"worker.life","__proto__":{"life":1}}'),
      ]
    ) {
      assertEquals(adoptWorkerLife(forged), true);
      markBusy();
      assertEquals(stopRequested(), false);
      throwIfStopRequested();
    }
    assertEquals(Object.prototype.hasOwnProperty.call(Object.prototype, "life"), false);
    // A life on a buffer that is not shared shares nothing: the message carries a fresh one.
    const unshared = lifeMessage(new Int32Array(2));
    assert(unshared.life instanceof SharedArrayBuffer);
  } finally {
    forgetWorkerLife();
  }
});

Deno.test("life: a thread whose stop was asked throws worker.stop-requested at its next check", () => {
  const life = newWorkerLife();
  try {
    assertEquals(adoptWorkerLife(lifeMessage(life)), true);
    throwIfStopRequested();
    Atomics.store(life, 1, 1);
    const error = assertThrows(() => throwIfStopRequested("board-worker"));
    assert(isNotoriousError(error, "worker.stop-requested"));
    assertEquals(error.severity, "refusal");
  } finally {
    forgetWorkerLife();
  }
});

Deno.test("hostile: a terminate that throws is logged, and the life still decides", async () => {
  const lines = await logged(async () => {
    const life = newWorkerLife();
    const outcome = await stopWorker(life, () => {
      throw new UnexpectedError({ code: "unexpected", message: "will not end", part: "core" });
    }, { part: "core", graceMs: GRACE_MS });
    assertEquals(outcome, "ended");
  });
  assert(lines.some((line) => line.includes("will not end")));
});
