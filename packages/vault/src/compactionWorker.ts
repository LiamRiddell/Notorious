/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * The compaction worker (ADR-0414 §6, #1765): started by the vault worker for one compaction, it
 * reads the document's files from the one message it is sent, rebuilds the state
 * (compactionRebuild.ts), answers it and is stopped, so the memory the CRDT took goes with it. It
 * may read only its own code: the vault worker reads and writes the files.
 */
import { serveWorker } from "@notorious/protocol";
import { check } from "@notorious/validation";
import { ArgumentError, toNotoriousError, toWire } from "@notorious/validation/errors";
import { COMPACTION_REQUEST } from "./compactionMessages.ts";
import { rebuildState } from "./compactionRebuild.ts";

/**
 * Answers one request, or the error that stopped it in its wire form; false for a message that
 * is not a compaction request, which the shared channel answers.
 */
function handleCompaction(data: unknown): boolean {
  if (typeof data !== "object" || data === null || !("type" in data)) return false;
  if (data.type !== "compaction.rebuild") return false;
  // The worker's life (ADR-0451) is the shared channel's: busy while this message runs.
  try {
    const request = check(COMPACTION_REQUEST, data, "request");
    if (!request.ok) {
      throw new ArgumentError({
        code: "argument.invalid",
        message:
          `a compaction request did not read: ${request.problem.path} ${request.problem.message}`,
      });
    }
    const rebuilt = rebuildState(request.value);
    // The state is handed over, not copied: a large document's is tens of megabytes.
    const buffer = rebuilt.state.buffer;
    const transfer = buffer instanceof ArrayBuffer ? [buffer] : [];
    self.postMessage({ type: "compaction.rebuilt", ...rebuilt }, transfer);
  } catch (error) {
    self.postMessage({
      type: "compaction.failed",
      error: toWire(toNotoriousError(error, "vault-worker")),
    });
  }
  return true;
}

serveWorker("compaction", self, (data) => handleCompaction(data));
