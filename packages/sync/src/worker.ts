/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * The sync worker (#1423, ADR-0333): started by the shell host for one vault and one backend, it
 * may read and write that vault's folder and its record folder in the app data folder, and reach
 * the backend's one host and nothing else. It answers the host's pings and the messages in
 * syncMessages.ts.
 */
import { serveWorker } from "@notorious/protocol";
import { SyncWorkerState } from "./syncMessages.ts";
import { workerOpeners } from "./workerOpeners.ts";

const state = new SyncWorkerState(workerOpeners(), (reply) => self.postMessage(reply));

serveWorker("sync", self, (data, ports) => state.handle(data, ports));
