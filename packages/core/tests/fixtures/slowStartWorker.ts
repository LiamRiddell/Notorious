/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
// A worker whose code takes a while to load, as on a cold machine, before it answers.
// The delay is synchronous, as loading is: the ping waits in the queue meanwhile.
import { serveWorker } from "@notorious/protocol";

const until = Date.now() + 400;
while (Date.now() < until) {
  // Loading.
}
serveWorker("solve", self);
