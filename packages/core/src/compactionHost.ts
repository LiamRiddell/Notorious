/**
 * @module
 * The core's side of a vault's compactions (ADR-0414 addendum, #1765). The vault worker asks for
 * each rebuild over a port it was handed with `vault.start` (`rebuildOverPort` in `@notorious/vault`),
 * and the core starts the compaction worker for it, as it starts every worker, in its own thread's
 * graph and never in its own thread's work: the worker rebuilds, the core only forwards. The worker
 * keeps the fence it had (code only, no vault folder, no network, no environment, nothing to
 * write or run), the vault worker writes every file, and ADR-0451's life word and stop flag apply
 * to each worker the supervisor starts.
 *
 * Everything the vault worker sends is checked first: the count and size of the files, as the
 * compaction worker would check them. Nothing in a request is a path, so nothing is opened.
 */
import { check } from "@notorious/validation";
import { logFailure } from "@notorious/validation/errorReports";
import { IOError, toNotoriousError, toWire } from "@notorious/validation/errors";
import { COMPACTION_ASK, type Rebuild, rebuildInWorker } from "@notorious/vault";

/**
 * Serves compactions asked on `port` with `rebuild`, one at a time in the order asked. Answers a
 * function that stops serving and closes the port.
 */
export function serveCompactions(
  port: MessagePort,
  rebuild: Rebuild = rebuildInWorker(),
): () => void {
  let chain: Promise<void> = Promise.resolve();
  let open = true;
  port.onmessage = (event: MessageEvent) => {
    const read = check(COMPACTION_ASK, event.data, "compaction.request");
    if (!read.ok) {
      // A request that does not read has no id to answer; it is logged and dropped.
      logFailure(
        new IOError({ code: "compaction.failed", message: "a compaction request did not read" }),
        "core",
      );
      return;
    }
    const { id, snapshots, claimed, chunks } = read.value;
    chain = chain.then(async () => {
      if (!open) return;
      const reply = await answerOf(rebuild, { snapshots, claimed, chunks });
      if (open) port.postMessage({ type: "compaction.answer", id, reply });
    });
  };
  return () => {
    open = false;
    port.onmessage = null;
    port.close();
  };
}

/**
 * The reply to one request: the rebuilt state, or the error in its wire form.
 */
async function answerOf(rebuild: Rebuild, files: Parameters<Rebuild>[0]) {
  try {
    const state = await rebuild(files);
    return {
      type: "compaction.rebuilt" as const,
      state: state.state,
      route: state.route,
      unreadable: [...state.unreadable],
      included: [...state.included],
      heldByBest: [...state.heldByBest],
    };
  } catch (error) {
    return {
      type: "compaction.failed" as const,
      error: toWire(toNotoriousError(error, "vault-worker")),
    };
  }
}
