/**
 * The core's threads never stack on runaways (ADR-0451): every thread the core starts (board,
 * content, vault, history, search, solve, export) goes through `startThread`, which refuses with
 * `worker.runaways` while the core holds more stopped workers still running than it tolerates,
 * and starts as before once they end. A thread started has a life, and closing its channel stops
 * it through that life. The workers that run away are stand-ins here (lives that stay busy); the
 * real spinning and allocating workers are workerLife.test.ts's and compactionSupervisor.test.ts's.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { LimitExceededError } from "@notorious/validation/errors";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { forgetRunaways, LIFE, newWorkerLife, runawayCount, stopWorker } from "@notorious/protocol";
import { EXPORT_THREAD, startThread, THREAD_SPECIFICATIONS } from "../src/threads.ts";
import { CONTENT_THREAD } from "../src/contentPool.ts";

/**
 * A stand-in for a worker that would not stop: its life stays busy until `end` is called.
 */
async function runaway(): Promise<() => void> {
  const life = newWorkerLife();
  Atomics.store(life, 0, LIFE.BUSY);
  assertEquals(await stopWorker(life, () => {}, { part: "board-worker", graceMs: 0 }), "runaway");
  return () => Atomics.store(life, 0, LIFE.IDLE);
}

Deno.test("threads: two runaways refuse every thread the core starts, and none starts beside them", async () => {
  const restore = routeErrorLog(() => {});
  try {
    const first = await runaway();
    const second = await runaway();
    assertEquals(runawayCount(), 2);
    for (const specification of [...THREAD_SPECIFICATIONS, CONTENT_THREAD, EXPORT_THREAD]) {
      const refused = await assertRejects(
        () => startThread(specification, { vault: ".", searchIndex: "." }),
        LimitExceededError,
      );
      assertEquals(refused.code, "worker.runaways", specification.role);
      assertEquals(refused.recovery, "restart-app");
    }
    // One ends: one is tolerated, so a thread starts again, with a life its close stops through.
    first();
    const board = THREAD_SPECIFICATIONS.find((specification) => specification.role === "board");
    assert(board !== undefined);
    const thread = await startThread(board, { vault: ".", searchIndex: "." });
    thread.channel.close();
    assertEquals(await thread.channel.stopped, "ended");
    second();
    assertEquals(runawayCount(), 0);
  } finally {
    restore();
    forgetRunaways();
  }
});
