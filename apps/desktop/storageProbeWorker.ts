/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * The storage probe worker (#1424, ADR-0333): started by the shell host to test one storage
 * backend, it may reach that backend's one host and port and nothing else, and reads no file but
 * code. It opens the backend through its adapter and answers how that went (storageProbe.ts).
 */
import { serveWorker } from "@notorious/protocol";
import { handleProbeMessage } from "./storageProbe.ts";

serveWorker(
  "storage-probe",
  self,
  (data) => handleProbeMessage(data, (reply) => self.postMessage(reply)),
);
