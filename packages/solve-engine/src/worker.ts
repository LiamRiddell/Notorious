/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * A Solve worker in our own pool: it answers the core's pings and works out notes
 * (solveMessages.ts), with no file, network or native access.
 */
import { serveWorker } from "@notorious/protocol";
import { EngineCache, handleSolveMessage } from "./solveMessages.ts";

const cache = new EngineCache();

serveWorker(
  "solve",
  self,
  (data) => handleSolveMessage(cache, data, (reply) => self.postMessage(reply)),
);
