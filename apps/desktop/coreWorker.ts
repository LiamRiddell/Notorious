/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * The core worker (#260): the app's core runs here, off the main thread, which keeps only the
 * window, the tray and the native dialogs. The shell host starts it with read and write access,
 * the network on 127.0.0.1 for agents, the two environment variables Solve's workers read, and
 * no native libraries, so the code that reads every agent's input cannot reach a system library
 * (coreHost.ts, coreService.ts). It is the app's file, not the core's, because it composes the
 * core with the plugin packages (`plugins/core.ts`, ADR-0364), which no core package may import.
 * It joins their model parts first (`workers/composedModel.ts`, ADR-0368), before any
 * module that reads a block, and hands the core the entries of the board-reading workers
 * (`plugins/boardWorkerUrl.ts`, `workers/workerUrls.ts`), each composed with the same parts.
 *
 * Every error the core leaves unhandled is captured (ADR-0321): it is logged, and the host is
 * told of it as a typed error in a `failed` message, just before the runtime ends the worker and
 * the host's watchdog takes over. Its long loops' pulses post a working notice, which the host
 * counts as the core being heard from (#1436).
 */
import "./workers/composedModel.ts";
import { captureErrors } from "@notorious/validation/errorReports";
import {
  adoptWorkerLife,
  idleIfStopped,
  markBusy,
  onRunaways,
  sendPulsesTo,
} from "@notorious/protocol";
import { CoreService } from "@notorious/core";
import { toWire } from "@notorious/validation/errors";
import { CORE_PLUGIN_PACKAGES } from "./plugins/core.ts";
import { BOARD_WORKER_URL } from "./plugins/boardWorkerUrl.ts";
import { APP_WORKER_ENTRIES } from "./workers/workerUrls.ts";

// The plugin packages' commands, and the board worker composed with the same commands, so their
// edits plan on the board (ADR-0364), and the other board-reading workers composed with the
// plugins' model parts (ADR-0368).
const service = new CoreService(
  (message, transfer) => self.postMessage(message, [...(transfer ?? [])]),
  undefined,
  { commands: CORE_PLUGIN_PACKAGES, boardWorker: BOARD_WORKER_URL, workers: APP_WORKER_ENTRIES },
);

// A long task of the core's own, such as reading 10,000 blocks, tells the host's watchdog the
// core is working while it cannot read a ping (#1436).
sendPulsesTo((notice) => self.postMessage(notice));

captureErrors(self, {
  part: "core",
  report: (error) =>
    self.postMessage({ type: "failed", message: error.message, error: toWire(error) }),
});

// More workers that would not stop than the core tolerates (ADR-0451): nothing inside the core can
// end them, so the host is told the core failed with `worker.runaways`, whose recovery is to
// restart the app, and the core ends.
onRunaways((error) => {
  self.postMessage({ type: "failed", message: error.message, error: toWire(error) });
  self.close();
});

self.onmessage = (event: MessageEvent) => {
  // The host's first message hands the core its life; each message after marks it busy until
  // its event loop turns again, so the host never starts a second core beside a busy one.
  if (adoptWorkerLife(event.data)) return;
  markBusy();
  try {
    service.receive(event.data);
  } finally {
    idleIfStopped();
  }
};
