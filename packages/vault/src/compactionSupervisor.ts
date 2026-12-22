/**
 * @module
 * The vault worker's side of the compaction worker (ADR-0414 §6, #1765): each compaction starts a
 * worker of its own, fenced to its own code, hands it the document's files, and stops it as soon
 * as it answers, fails or runs past its time. The vault worker never rebuilds a state itself, so a
 * compaction never holds its thread, and the memory the CRDT took leaves with the worker.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Vault as Vault worker
 *   participant Worker as Compaction worker
 *   Vault->>Worker: start, fenced to its code
 *   Vault->>Worker: the document's files
 *   alt rebuilt in time
 *     Worker-->>Vault: the state
 *   else failed, or silent past its time
 *     Vault->>Vault: compaction.failed or compaction.silent; nothing written
 *   end
 *   Vault->>Worker: stopped, every time
 * ```
 *
 * A run that fails writes nothing: the files stay as they were, every save stays acknowledged,
 * and the next run tries again.
 *
 * The runtime does not end a busy worker when it is told to stop (Deno 2.9.8: `terminate` leaves a
 * thread in a long loop running until it returns), so replacements never stack: each worker shares
 * its life with the vault worker (`@notorious/protocol`'s workerLife, ADR-0451), one stopped while
 * it still runs is kept in the vault worker's ledger of runaways, and while more run on than it
 * tolerates no worker starts (`worker.runaways`, whose recovery is to restart the app).
 */
import { check, type Infer } from "@notorious/validation";
import { IOError, TimeoutError } from "@notorious/validation/errors";
import { fromWire } from "@notorious/validation/errorReports";
import { assertMayStart, lifeMessage, newWorkerLife, stopWorker } from "@notorious/protocol";
import { COMPACTION_REPLY } from "./compactionMessages.ts";
import { type RebuildFiles, rebuildState, type RebuiltState } from "./compactionRebuild.ts";

/**
 * Rebuilds the state a snapshot of a document's files holds.
 */
export type Rebuild = (files: RebuildFiles) => Promise<RebuiltState>;

/**
 * The compaction worker's module.
 */
export const COMPACTION_WORKER_URL: URL = new URL("./compactionWorker.ts", import.meta.url);

/**
 * How long a compaction worker may take before it is stopped: far past the 2,000 ms a
 * 1,000,000-cell document is held to (`content.compact.1m-cells`), for a slow disk or a busy
 * machine, and short enough that a worker that never answers is stopped within the session.
 */
export const COMPACTION_TIMEOUT_MS = 120_000;

/**
 * How a compaction worker is started; a test names another module to break it on purpose.
 */
export interface CompactionWorkerOptions {
  readonly module?: URL;
  readonly timeoutMs?: number;
}

/**
 * A worker's permissions, as the runtime's worker options take them: read only the folders named,
 * and nothing else.
 */
export interface CompactionFence {
  readonly read: false;
  readonly write: false;
  readonly net: false;
  readonly env: false;
  readonly run: false;
  readonly ffi: false;
  readonly sys: false;
  readonly import: false;
}

/**
 * The fence of a compaction worker: no file at all, nothing to write, no network, no environment
 * and nothing to run (ADR-0414 addendum). Files go in and a snapshot comes out as messages, the
 * core starts the worker, and the vault worker writes every file.
 */
export function compactionPermissions(): CompactionFence {
  return {
    read: false,
    write: false,
    net: false,
    env: false,
    run: false,
    ffi: false,
    sys: false,
    import: false,
  };
}

/**
 * A rebuild in a compaction worker of its own, started for the run and stopped after it.
 */
export function rebuildInWorker(options: CompactionWorkerOptions = {}): Rebuild {
  const module = options.module ?? COMPACTION_WORKER_URL;
  const timeoutMs = options.timeoutMs ?? COMPACTION_TIMEOUT_MS;
  return (files) => runWorker(module, timeoutMs, files);
}

/**
 * A rebuild on the calling thread, for a caller that runs outside the vault worker: a tool that
 * compacts a vault on its own, or a test.
 */
export function rebuildHere(files: RebuildFiles): Promise<RebuiltState> {
  return Promise.resolve(rebuildState(files));
}

/**
 * Starts one worker, sends it `files` and settles with its answer; the worker is stopped however
 * the run ends (ADR-0451), and kept in the vault worker's ledger of runaways while it still runs.
 */
async function runWorker(
  module: URL,
  timeoutMs: number,
  files: RebuildFiles,
): Promise<RebuiltState> {
  // More workers that would not stop than the vault worker tolerates: none is started beside them.
  assertMayStart("vault-worker");
  const life = newWorkerLife();
  const worker = new Worker(module, {
    type: "module",
    name: "compaction",
    deno: { permissions: compactionPermissions() },
  });
  worker.postMessage(lifeMessage(life));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<RebuiltState>((resolve, reject) => {
      timer = setTimeout(() => reject(silent(timeoutMs)), timeoutMs);
      worker.onmessage = (event: MessageEvent) => {
        const answer = readAnswer(event.data);
        // The shared channel's own notices (pulses, a pong) are not the answer.
        if (answer === null) return;
        if (answer instanceof Error) reject(answer);
        else resolve(answer);
      };
      worker.onerror = (event: ErrorEvent) => {
        // Handled here, so the worker's failure never reaches the vault worker's own top level.
        event.preventDefault();
        reject(failed("the compaction worker stopped before it answered", event.message));
      };
      worker.onmessageerror = () =>
        reject(failed("the compaction worker's answer did not read", ""));
      worker.postMessage({ type: "compaction.rebuild", ...files });
    });
  } finally {
    clearTimeout(timer);
    // Asked to stop, then ended once idle; one that runs on past its grace is kept as a runaway,
    // and a second holds every new worker back. The answer does not wait on it.
    void stopWorker(life, () => worker.terminate(), { part: "vault-worker" });
  }
}

/**
 * The state a worker's message answers, the error it reports, or null for a message that is no
 * answer to the request.
 */
function readAnswer(data: unknown): RebuiltState | Error | null {
  if (typeof data !== "object" || data === null || !("type" in data)) return null;
  if (data.type !== "compaction.rebuilt" && data.type !== "compaction.failed") return null;
  const read = check(COMPACTION_REPLY, data, "answer");
  if (!read.ok) {
    return failed("the compaction worker answered what does not read", read.problem.path);
  }
  return readCompactionAnswer(read.value);
}

/**
 * The state a compaction worker's checked reply holds, or the error it reports in its wire form.
 */
export function readCompactionAnswer(answer: Infer<typeof COMPACTION_REPLY>): RebuiltState | Error {
  if (answer.type === "compaction.failed") return fromWire(answer.error, "vault-worker");
  return {
    state: answer.state,
    route: answer.route,
    unreadable: answer.unreadable,
    included: answer.included ?? [],
    heldByBest: answer.heldByBest ?? [],
  };
}

/**
 * A worker that stopped, or answered what does not read; `detail` is Deno's own text, kept out of
 * the context, which holds only safe facts.
 */
function failed(message: string, detail: string): IOError {
  return new IOError({
    code: "compaction.failed",
    message: detail === "" ? message : `${message}: ${detail.slice(0, 200)}`,
  });
}

/**
 * A worker stopped for running past its time.
 */
function silent(timeoutMs: number): TimeoutError {
  return new TimeoutError({
    code: "compaction.silent",
    message: `the compaction worker did not answer within ${timeoutMs} ms and was stopped`,
    context: { timeoutMs },
  });
}
