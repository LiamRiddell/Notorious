/**
 * @module
 * Syncing a vault to a storage backend for the core (#1423, ADR-0333). The core worker reaches no
 * network beyond this computer, so the shell host starts one sync worker per vault and backend,
 * fenced to that vault's folder, its record folder in the app data folder and the backend's one
 * host and port, and nothing else. The worker runs its passes on its own timers; the host hands
 * it the vault's sync key and the backend's settings once, at start, asks for a pass after the
 * vault saves, hears each status, and stops it when the vault closes.
 *
 * The backend's settings are read through their schema, and the fence worked out from them,
 * before any worker starts, so a refused endpoint never reaches a thread with a network. The key
 * and the secrets travel in the start message alone and are never kept here or put in a status.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Core
 *   participant Host as Shell host
 *   participant Worker as Sync worker
 *   participant Backend as Bucket or WebDAV server
 *   Core->>Host: sync this vault (folder, backend, key)
 *   Host->>Worker: start, fenced to the vault folder, its record and the backend's host
 *   Host->>Worker: sync.start
 *   Worker->>Backend: probe, list, create, read (sealed files only)
 *   Worker-->>Host: sync.status, as it changes
 *   Core->>Host: the vault saved
 *   Host->>Worker: sync.run (push)
 *   Host->>Worker: sync.stop, then close
 * ```
 */
import { join } from "@std/path";
import { type RunningThread, startThread, type ThreadSpecification } from "@notorious/core";
import {
  backendFence,
  SYNC_BACKEND,
  SYNC_RAN,
  SYNC_STATUS_NOTICE,
  SYNC_WORKER_URL,
  type SyncPassKind,
  type SyncStatus,
  type SyncTiming,
} from "@notorious/sync";
import { check, read } from "@notorious/validation";
import { ArgumentError } from "@notorious/validation/errors";
import { loggedFallback } from "@notorious/validation/errorReports";

/**
 * How long the worker has to take its start message: opening the folders and the key, before any
 * network.
 */
export const SYNC_START_TIMEOUT_MS = 30_000;

/**
 * How long one asked-for pass may take before the host stops waiting for its answer: a first full
 * pass of a large vault over a slow connection. The worker goes on either way.
 */
export const SYNC_PASS_TIMEOUT_MS = 30 * 60_000;

/**
 * How long a stop waits for the pass running to end before the worker is closed all the same. A
 * pass cut off loses nothing: every file is created whole or not at all, and the next pass copies
 * what this one did not reach.
 */
export const SYNC_STOP_TIMEOUT_MS = 10_000;

/**
 * An id the app gives a vault or a backend: letters, digits, `_` and `-`, as a folder name.
 */
const FOLDER_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Where this device keeps its record of a vault's sync with a backend:
 * `<app data>/sync/<vault id>/<backend id>`. Throws `ArgumentError` for an id that is not a plain
 * folder name, so no id can reach outside the app data folder.
 */
export function syncRecordFolder(appData: string, vaultId: string, backendId: string): string {
  for (const [argument, id] of [["vaultId", vaultId], ["backendId", backendId]] as const) {
    if (!FOLDER_ID.test(id)) {
      throw new ArgumentError({
        message: "a vault or backend id is letters, digits, _ and - only",
        context: { argument },
      });
    }
  }
  return join(appData, "sync", vaultId, backendId);
}

/**
 * The folders a sync worker may read and write: the vault's, and its record folder.
 */
export interface SyncFolders {
  readonly vault: string;
  readonly records: string;
}

/**
 * The sync worker for one vault and backend: it may read and write the vault folder and its record
 * folder, and reach `fence` (the backend's host and port) and nothing else.
 */
export function syncThread(folders: SyncFolders, fence: string): ThreadSpecification {
  return {
    role: "sync",
    module: SYNC_WORKER_URL,
    access: () => ({
      read: [folders.vault, folders.records],
      write: [folders.vault, folders.records],
      net: [fence],
    }),
  };
}

/**
 * True when this process may reach `fence`, so it can start a worker that does.
 */
export function syncAvailable(fence: string): boolean {
  return Deno.permissions.querySync({ name: "net", host: fence }).state === "granted";
}

/**
 * What the host starts a vault's sync with.
 */
export interface SyncRequest extends SyncFolders {
  /**
   * The backend: `{ kind: "s3" | "webdav", options }`, read through `SYNC_BACKEND` here.
   */
  readonly backend: unknown;
  /**
   * The vault's 32-byte sync key, from the key store.
   */
  readonly key: Uint8Array;
  readonly timing?: SyncTiming;
  /**
   * The sync worker's end of the port to the vault worker its warden asks on (ADR-0444), which
   * the core made; handed on in the start message and never read here.
   */
  readonly warden?: MessagePort;
}

/**
 * Starts the sync worker; the tests pass their own.
 */
export type SyncStarter = (specification: ThreadSpecification) => Promise<RunningThread>;

/**
 * One vault's sync worker, as the host runs it.
 */
export class VaultSyncThread {
  readonly #thread: RunningThread;
  #status: SyncStatus | null = null;

  private constructor(thread: RunningThread) {
    this.#thread = thread;
  }

  /**
   * Reads the backend, starts its worker fenced to its folders and host, and hands it the start
   * message. Each status the worker tells is read through its schema and given to `onStatus`.
   * Throws a `ValidationError` or `StorageEndpointError` for a backend refused before any worker
   * starts, and the worker's typed error when it refuses to start.
   */
  static async start(
    request: SyncRequest,
    onStatus: (status: SyncStatus) => void,
    starter: SyncStarter = (specification) =>
      startThread(specification, { vault: "", searchIndex: "" }),
  ): Promise<VaultSyncThread> {
    const backend = read(SYNC_BACKEND, request.backend, "backend");
    const fence = backendFence(backend);
    // The worker reaches no folder but its two, so the host makes the record folder for it.
    await Deno.mkdir(request.records, { recursive: true });
    const thread = await starter(syncThread(request, fence));
    const running = new VaultSyncThread(thread);
    thread.channel.onNotice((data) => {
      const notice = check(SYNC_STATUS_NOTICE, data, "sync.status");
      if (!notice.ok) return;
      running.#status = notice.value.status;
      onStatus(notice.value.status);
    });
    try {
      const { vault, records, key, timing, warden } = request;
      await thread.channel.call(
        {
          type: "sync.start",
          vault,
          records,
          backend,
          key,
          ...(timing === undefined ? {} : { timing }),
        },
        warden === undefined ? [] : [warden],
        SYNC_START_TIMEOUT_MS,
      );
    } catch (error) {
      thread.channel.close();
      throw error;
    }
    return running;
  }

  /**
   * The latest status the worker told, or null before its first.
   */
  get status(): SyncStatus | null {
    return this.#status;
  }

  /**
   * Asks for a pass as soon as the one running ends, and answers the status after it: a push after
   * the vault saved, a full pass when the person asks to sync now.
   */
  async run(kind: SyncPassKind): Promise<SyncStatus> {
    const reply = await this.#thread.channel.call(
      { type: "sync.run", kind },
      [],
      SYNC_PASS_TIMEOUT_MS,
    );
    return read(SYNC_RAN, reply, "sync.ran").status;
  }

  /**
   * Stops the worker once the pass running ends, and closes it. A worker that does not answer
   * within `SYNC_STOP_TIMEOUT_MS` is closed all the same.
   */
  async stop(): Promise<void> {
    await this.#thread.channel
      .call({ type: "sync.stop" }, [], SYNC_STOP_TIMEOUT_MS)
      .catch((error: unknown) => loggedFallback(error, null, "shell"));
    this.#thread.channel.close();
  }
}
