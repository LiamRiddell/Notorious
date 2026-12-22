/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * A served worker for the liveness tests (#1436): told `{ type: "busy", ms, pulses }`, it keeps
 * its thread busy for `ms` in one task, as a board worker applying 10,000 calls does, pulsing as
 * it goes when `pulses` is true, and answers `{ type: "rested", id }` once done.
 */
import { pulse, serveWorker } from "../../module.ts";

serveWorker("board", self, (data) => {
  if (typeof data !== "object" || data === null) return false;
  if (Reflect.get(data, "type") !== "busy") return false;
  const ms = Number(Reflect.get(data, "ms"));
  const pulses = Reflect.get(data, "pulses") === true;
  const started = performance.now();
  while (performance.now() - started < ms) {
    if (pulses) pulse();
  }
  self.postMessage({ type: "rested", id: Reflect.get(data, "id") });
  return true;
});
