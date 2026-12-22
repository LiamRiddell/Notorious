/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * The export worker: started for one export and fenced to the folder the person chose for it,
 * it writes the export's files there (exportWriter.ts) and answers the core's pings.
 */
import { serveWorker } from "@notorious/protocol";
import { handleExportMessage } from "./exportWriter.ts";

serveWorker(
  "export",
  self,
  (data) => handleExportMessage(data, (reply) => self.postMessage(reply)),
);
