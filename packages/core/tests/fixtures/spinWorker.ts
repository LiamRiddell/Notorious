/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * A served worker that can be starved or hung on purpose (starvedWorkerSupervision.test.ts,
 * ADR-0601): told `spin`, it keeps its thread busy, without a pulse, for `ms`, as a long task
 * does on a machine starved by another test run; it answers pings again once the task ends.
 */
import { serveWorker } from "@notorious/protocol";

/**
 * Keeps the thread busy for `ms`.
 */
function busy(ms: number): void {
  const until = Date.now() + ms;
  while (Date.now() < until) continue;
}

serveWorker("board", self, (data) => {
  if (typeof data !== "object" || data === null || !("type" in data)) return false;
  if (data.type !== "spin") return false;
  const ms = "ms" in data && typeof data.ms === "number" ? Math.min(data.ms, 20_000) : 0;
  self.postMessage({ type: "started" });
  busy(ms);
  return true;
});
