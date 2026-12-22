/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * The rates worker (ADR-0073): started by the shell host for one fetch of the latest exchange
 * rates, it may reach the rates host and nothing else, and reads no file but its own code.
 */
import { serveWorker } from "@notorious/protocol";
import { handleRatesMessage } from "./ratesFetch.ts";

serveWorker("rates", self, (data) => handleRatesMessage(data, (reply) => self.postMessage(reply)));
