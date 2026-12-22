/// <reference lib="dom" />
/**
 * @module
 * Starts the real Solve worker in the browser for the harness's stand-in (solveStandIn.ts): the
 * same module the core starts for a `solve` thread, `packages/solve-engine/src/worker.ts`, bundled
 * by Storybook's Vite as a module worker, and reached through the core's own `WorkerChannel`. The
 * worker takes no file, network or native access in the browser either. Kept apart from the
 * stand-in because only a page can start a browser worker; the unit tests give the stand-in a
 * channel of their own.
 */
import { WorkerChannel } from "@notorious/protocol";
import type { SolveChannel } from "@notorious/solve-engine";

/**
 * Starts one Solve worker and answers the channel the pool talks to it through.
 */
export function spawnSolveWorker(): Promise<SolveChannel> {
  const worker = new Worker(
    new URL("../../packages/solve-engine/src/worker.ts", import.meta.url),
    { type: "module", name: "solve" },
  );
  return Promise.resolve(new WorkerChannel(worker, "solve-worker"));
}
