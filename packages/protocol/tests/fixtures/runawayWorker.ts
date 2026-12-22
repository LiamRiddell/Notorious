/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * A served worker that can be made to run away (workerLife.test.ts, ADR-0451): told `spin`, it
 * keeps its thread busy without a pulse for `ms`, as a long loop inside a library does; told
 * `allocate`, it allocates as it goes, bounded so the test's process is never at risk; told
 * `pulse`, it runs a loop of ours that pulses, which the stop flag ends. Each says `started`
 * first, and `pulse` says how it ended. Told `hang` with a shared `release` flag, it spins until the
 * test sets the flag (or a minute passes), so a test never races a spin that finishes on its own
 * and never leaves a thread spinning (#2985).
 */
import { isNotoriousError } from "@notorious/validation/errors";
import { pulse, serveWorker } from "../../module.ts";

/**
 * Keeps the thread busy for `ms`, allocating when `allocate` is set.
 */
function busy(ms: number, allocate: boolean): void {
  const until = Date.now() + ms;
  const kept: number[][] = [];
  while (Date.now() < until) {
    if (!allocate) continue;
    kept.push(new Array(1_000).fill(1));
    // Bounded: the memory is let go every 2,000 arrays, about 16 MB.
    if (kept.length > 2_000) kept.length = 0;
  }
}

/**
 * Spins until the first cell of `release` (a shared buffer the test holds) is set, or a minute
 * passes, so the thread is never left spinning when a test fails before it lets go.
 */
function hanging(release: unknown): void {
  const flag = release instanceof SharedArrayBuffer ? new Int32Array(release) : null;
  const until = Date.now() + 60_000;
  while (Date.now() < until && (flag === null || Atomics.load(flag, 0) === 0)) continue;
}

/**
 * Runs a loop of ours for `ms`, pulsing as it goes, and says how it ended.
 */
function pulsing(ms: number): void {
  const until = Date.now() + ms;
  try {
    while (Date.now() < until) pulse();
    self.postMessage({ type: "pulse.ended", how: "finished" });
  } catch (error) {
    // The stop its supervisor asked for is the one failure expected here.
    if (!isNotoriousError(error, "worker.stop-requested")) throw error;
    self.postMessage({ type: "pulse.ended", how: error.code });
  }
}

serveWorker("board", self, (data) => {
  if (typeof data !== "object" || data === null || !("type" in data)) return false;
  const ms = "ms" in data && typeof data.ms === "number" ? Math.min(data.ms, 10_000) : 0;
  if (!["spin", "allocate", "pulse", "hang"].includes(String(data.type))) return false;
  self.postMessage({ type: "started" });
  if (data.type === "hang") {
    hanging("release" in data ? data.release : null);
    return true;
  }
  if (data.type === "pulse") pulsing(ms);
  else busy(ms, data.type === "allocate");
  return true;
});
