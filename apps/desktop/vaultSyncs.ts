/**
 * @module
 * The shell host's syncs (#1424, ADR-0333): the core asks for a vault's sync to one backend to
 * start or stop, and the host runs it as one sync worker (syncThread.ts, #1423), fenced to the
 * vault's folder, its record folder in the app data folder and the backend's one host and port.
 * So the hosts sync workers may reach at any moment are exactly the hosts of the backends the
 * person added, for the vaults open, that are not paused. Each status a worker tells is passed to
 * the core, which shows it.
 *
 * The backend's credentials and the vault's sync key arrive in the core's start message and go on
 * in the worker's, and are kept nowhere here. A second start of a backend already syncing (a core
 * started again after a failure) stops the first, so one backend never has two workers.
 *
 * ```mermaid
 * flowchart LR
 *   CORE["Core: storage.sync.start"] --> HOST["VaultSyncs"]
 *   HOST -->|"syncBackend: S3 or WebDAV options"| THREAD["VaultSyncThread: net, the backend's host:port"]
 *   THREAD -->|"each status"| BACK["storage.sync.status to the core"]
 *   CORE2["Core: storage.sync.stop"] --> HOST
 *   HOST -->|"stop, then close"| THREAD
 * ```
 */
import { decodeBase64Url } from "@std/encoding";
import type { StorageProbe } from "@notorious/protocol";
import type { SyncStatus } from "@notorious/sync";
import { loggedFallback } from "@notorious/validation/errorReports";
import { syncBackend } from "./storageProbe.ts";
import { probesAvailable } from "./storageProbeThread.ts";
import { syncRecordFolder, type SyncRequest, VaultSyncThread } from "./syncThread.ts";

/**
 * What the core asks to start: the vault and its folder, the backend and its settings with its
 * credentials, and the vault's sync key in base64url.
 */
export interface VaultSyncStart {
  readonly vault: string;
  readonly folder: string;
  readonly backend: string;
  readonly settings: StorageProbe;
  readonly key: string;
  /**
   * The port to the vault worker the sync's warden asks on (ADR-0444), which came with the core's
   * message as its one port.
   */
  readonly warden?: MessagePort;
}

/**
 * The message that tells the core a status a sync worker told, with the backend it is about.
 */
export interface SyncStatusMessage {
  readonly type: "storage.sync.status";
  readonly backend: string;
  readonly status: Pick<SyncStatus, "state" | "reason" | "syncedAt">;
}

/**
 * The message that tells the core a status a sync worker told: its state, its reason and when it
 * last synced, and nothing else the worker said.
 */
export function syncStatusMessage(backend: string, status: SyncStatus): SyncStatusMessage {
  const { state, reason, syncedAt } = status;
  return { type: "storage.sync.status", backend, status: { state, reason, syncedAt } } as const;
}

/**
 * The warden port of a start message from the core: its one port, or none.
 */
export function wardenOf(ports: readonly MessagePort[]): { readonly warden?: MessagePort } {
  const warden = ports[0];
  return ports.length === 1 && warden !== undefined ? { warden } : {};
}

/**
 * A running sync, as the host stops it.
 */
export interface RunningSync {
  stop(): Promise<void>;
}

/**
 * Starts one sync worker and hears its statuses; the tests pass their own.
 */
export type SyncLauncher = (
  request: SyncRequest,
  onStatus: (status: SyncStatus) => void,
) => Promise<RunningSync>;

/**
 * The syncs the host runs, one per backend.
 */
export class VaultSyncs {
  readonly available: boolean;
  readonly #launch: SyncLauncher;
  readonly #running = new Map<string, RunningSync>();

  constructor(available: boolean = probesAvailable(), launch?: SyncLauncher) {
    this.available = available;
    this.#launch = launch ?? ((request, onStatus) => VaultSyncThread.start(request, onStatus));
  }

  /**
   * The backends syncing now.
   */
  get running(): readonly string[] {
    return [...this.#running.keys()].sort();
  }

  /**
   * Starts syncing a vault to a backend in a sync worker of its own, its record kept under
   * `appFolder`, and tells `onStatus` each status the worker tells. A backend already syncing is
   * stopped first. Rejects with the worker's reason when it refuses to start.
   */
  async start(
    request: VaultSyncStart,
    appFolder: string,
    onStatus: (backend: string, status: SyncStatus) => void,
  ): Promise<void> {
    await this.stop(request.backend);
    const running = await this.#launch({
      vault: request.folder,
      records: syncRecordFolder(appFolder, request.vault, request.backend),
      backend: syncBackend(request.settings),
      key: decodeBase64Url(request.key),
      ...(request.warden === undefined ? {} : { warden: request.warden }),
    }, (status) => onStatus(request.backend, status));
    this.#running.set(request.backend, running);
  }

  /**
   * Stops syncing to a backend; one not syncing is not an error.
   */
  async stop(backend: string): Promise<void> {
    const running = this.#running.get(backend);
    if (running === undefined) return;
    this.#running.delete(backend);
    await running.stop().catch((error: unknown) => loggedFallback(error, undefined, "shell"));
  }

  /**
   * Stops every sync, as the app closes.
   */
  async closeAll(): Promise<void> {
    for (const backend of this.running) await this.stop(backend);
  }
}
