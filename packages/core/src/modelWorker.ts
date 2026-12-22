/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * The model worker (#107, ADR-0213): started by the shell host for one call to a model, it may
 * reach that model's host and nothing else, and reads no file but its own code.
 */
import { serveWorker } from "@notorious/protocol";
import { handleModelMessage } from "./modelCall.ts";

serveWorker("model", self, (data) => handleModelMessage(data, (reply) => self.postMessage(reply)));
