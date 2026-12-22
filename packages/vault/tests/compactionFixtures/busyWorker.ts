/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * A compaction worker caught in a long rebuild (compactionSupervisor.test.ts, ADR-0451): served
 * like the real one, so its life says it is busy, it keeps its thread busy for twelve seconds
 * with no pulse, so a stop cannot end it (the allocating runaway is workerLife.test.ts's).
 */
import { serveWorker } from "@notorious/protocol";

serveWorker("compaction", self, (data) => {
  if (typeof data !== "object" || data === null || !("type" in data)) return false;
  if (data.type !== "compaction.rebuild") return false;
  const until = Date.now() + 12_000;
  // A busy loop, as a long rebuild inside the CRDT is: nothing returns to the event loop.
  while (Date.now() < until);
  return true;
});
