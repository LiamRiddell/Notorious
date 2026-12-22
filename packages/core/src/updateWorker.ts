/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * The update worker (#1203, ADR-0313): started by the shell host for one check of the latest
 * release, it may reach `api.github.com` and nothing else, and reads no file but its own code.
 */
import { serveWorker } from "@notorious/protocol";
import { handleReleaseMessage } from "./updateHandler.ts";

serveWorker(
  "update",
  self,
  (data) => handleReleaseMessage(data, (reply) => self.postMessage(reply)),
);
