/**
 * @module
 * The Solve pool the core starts (ADR-0397): its workers started on first use, each fenced like
 * every other thread.
 */
import { poolSize, SolvePool } from "@notorious/solve-engine";
import { ArgumentError } from "@notorious/validation/errors";
import { startThread, THREAD_SPECIFICATIONS } from "./threads.ts";

/**
 * The Solve pool, its workers started on first use, each fenced like every other thread.
 */
export function startSolvePool(): SolvePool {
  const specification = THREAD_SPECIFICATIONS.find((thread) => thread.role === "solve");
  if (specification === undefined) {
    throw new ArgumentError({ code: "worker.setup", message: "no solve thread is specified" });
  }
  // A Solve worker reads and writes nothing, so the paths it is given are never used.
  const spawn = async () =>
    (await startThread(specification, { vault: ".", searchIndex: "." })).channel;
  return new SolvePool(spawn, poolSize(navigator.hardwareConcurrency ?? 4));
}
