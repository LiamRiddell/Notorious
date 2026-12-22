/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * The history worker: timelines, comparisons and replay frames, each session on its own
 * read-only copy of a board's history (docs/architecture/core.md, History and replay). It has
 * no file access and never talks to a board worker, so live editing never waits on it; the
 * core hands it each board's history as bytes. Besides the core's pings it takes the
 * `replay.*` requests in `@notorious/protocol` (replay.ts), read field by field.
 */
import { isReplayRequestType, readMessageId, serveWorker } from "@notorious/protocol";
import { ReplayHost } from "./replayHost.ts";

const host = new ReplayHost((reply) => self.postMessage(reply));

serveWorker("history", self, (data) => {
  if (!isReplayRequestType(data)) return false;
  host.receive(data, readMessageId(data));
  return true;
});
