/**
 * @module
 * Testing a storage backend for the core (#1424, ADR-0333). The core worker reaches no network
 * beyond this computer, so when the person tests a backend the shell host starts a probe worker
 * for that one test, fenced to the backend's one host and port (`storageFence`, the same
 * `host:port` the sync worker's grant names for it) and nothing else, and hands back how it went.
 * The host never fetches; it only starts workers, and each gets one host.
 *
 * The credentials travel in the core's message to the host and the host's message to the worker,
 * and no further. They are never kept, logged or put in a reply, and the outcome's reason is one
 * sentence of the adapter's, which holds no credential.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Core
 *   participant Host as Shell host
 *   participant Worker as Probe worker
 *   Core->>Host: storage.probe (the backend, its credentials)
 *   Host->>Worker: start, net: the backend's host:port only
 *   Host->>Worker: storage.probe
 *   Worker-->>Host: storage.probed (ok, or offline or refused with one sentence)
 *   Host->>Worker: close
 *   Host-->>Core: the outcome
 * ```
 */
import {
  PROBE_TIMEOUT_MS,
  PROBE_UNREACHABLE,
  readProbeOutcome,
  type RunningThread,
  startThread,
  type StorageProber,
  type ThreadSpecification,
} from "@notorious/core";
import {
  STORAGE_PROBE,
  storageFence,
  type StorageProbe,
  type StorageProbeOutcome,
} from "@notorious/protocol";
import { check } from "@notorious/validation";
import { NotoriousError, UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";

/**
 * The probe worker's module.
 */
export const STORAGE_PROBE_WORKER_URL: URL = new URL("./storageProbeWorker.ts", import.meta.url);

/**
 * The outcome of a test that could not be made at all.
 */
const UNREACHABLE: StorageProbeOutcome = { ok: false, state: "offline", reason: PROBE_UNREACHABLE };

/**
 * The probe worker for one test: it may reach `fence` and read nothing but its own code.
 */
export function storageProbeThread(fence: string): ThreadSpecification {
  return {
    role: "storage-probe",
    module: STORAGE_PROBE_WORKER_URL,
    access: () => ({ read: [], write: [], net: [fence] }),
  };
}

/**
 * True when this process may reach a host beyond this computer, so it can start a worker that
 * does.
 */
export function probesAvailable(): boolean {
  return Deno.permissions.querySync({ name: "net", host: "example.com" }).state === "granted";
}

/**
 * Starts the probe worker fenced to `fence`; the tests pass their own.
 */
export type ProbeStarter = (fence: string) => Promise<RunningThread>;

/**
 * The backends as the host tests them: each test in its own fenced worker, one at a time. A test
 * never rejects.
 */
export class StorageProbeFetcher implements StorageProber {
  readonly available: boolean;
  readonly #start: ProbeStarter;
  #turns: Promise<void> = Promise.resolve();

  constructor(available: boolean = probesAvailable(), start?: ProbeStarter) {
    this.available = available;
    this.#start = start ??
      ((fence) => startThread(storageProbeThread(fence), { vault: "", searchIndex: "" }));
  }

  /**
   * How a test of `backend` went, or the backend being unreachable.
   */
  probe(backend: StorageProbe, timeoutMs: number = PROBE_TIMEOUT_MS): Promise<StorageProbeOutcome> {
    if (!this.available) return Promise.resolve(UNREACHABLE);
    // The core read the backend through its schema; the host reads it again, as any input.
    const read = check(STORAGE_PROBE, backend);
    const fence = read.ok ? storageFence(read.value.kind, read.value.endpoint) : null;
    if (!read.ok || fence === null) {
      return Promise.resolve({
        ok: false,
        state: "refused",
        reason: "The backend's address is not one Notorious reaches.",
      });
    }
    const run = this.#turns.then(() => this.#ask(fence, read.value, timeoutMs));
    this.#turns = run.then(() => {});
    return run;
  }

  async #ask(
    fence: string,
    backend: StorageProbe,
    timeoutMs: number,
  ): Promise<StorageProbeOutcome> {
    let thread: RunningThread | undefined;
    try {
      thread = await this.#start(fence);
      const reply = await thread.channel.call(
        { type: "storage.probe", backend },
        [],
        timeoutMs,
      );
      return readProbeOutcome(reply["outcome"]);
    } catch (error) {
      // Any failure of the thread is answered as unreachable, and on purpose its error is neither
      // logged nor kept: it can hold the request, credentials among it. The thread and its channel
      // fail with typed errors; anything else is a fault, logged by its kind alone.
      if (!(error instanceof NotoriousError)) logError(probeThreadFault(error));
      return UNREACHABLE;
    } finally {
      thread?.channel.close();
    }
  }
}

/**
 * The log entry of a probe thread failing in a way it never should: the kind of what it threw and
 * nothing else, since its message or cause can hold the credentials.
 */
export function probeThreadFault(thrown: unknown): UnexpectedError {
  const kind = thrown instanceof Error ? thrown.name : typeof thrown;
  return new UnexpectedError({
    message: "the storage probe thread failed in a way it never should",
    part: "shell",
    context: { kind: kind.slice(0, 40) },
  });
}
