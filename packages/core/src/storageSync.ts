/**
 * @module
 * Keeping each open vault syncing to the backends the person added (#1424, ADR-0333). The core
 * decides which backends sync: every backend of a vault open in any window that is not paused, and
 * no other. Whenever that changes (a vault opens or closes, a backend is added, paused, carried on
 * or removed) `refresh` starts what should run and stops what should not, through the sync port:
 * the shell host starts one sync worker per vault and backend, fenced to that vault's folder, its
 * record folder and the backend's one host and port (apps/desktop/syncThread.ts, #1423), so the
 * hosts the sync workers may reach are exactly the hosts of the backends syncing now.
 *
 * Each backend's credentials and the vault's sync key are read from Credential Manager when its
 * sync starts and go to the host in that one message; they are kept nowhere in the core. Each
 * status the worker tells comes back through `heard`, and the page is told the app changed.
 *
 * ```mermaid
 * flowchart LR
 *   OPEN["A vault opens or closes, a backend changes"] --> REFRESH["refresh"]
 *   REFRESH -->|"not paused, vault open"| START["credentials and key from Credential Manager"]
 *   START -->|"storage.sync.start"| HOST["Shell host: a sync worker, net: the backend's host only"]
 *   REFRESH -->|"paused, removed, vault closed"| STOP["storage.sync.stop"]
 *   HOST -->|"storage.sync.status"| HEARD["heard: the backend's status"]
 *   HEARD --> PAGE["app.changed: Settings and the vault's sidebar"]
 * ```
 */
import {
  MAX_STORAGE_REASON,
  messageText,
  type StorageProbe,
  type StorageStatus,
} from "@notorious/protocol";
import { NotoriousError, NotSupportedError } from "@notorious/validation/errors";
import { logFailure } from "./failureLog.ts";
import { CREDENTIALS_MISSING, type KeptBackend, type StorageBackends } from "./storageBackends.ts";
import type { StorageSecrets } from "./storageSecrets.ts";

/**
 * What the host is given to start syncing a vault to a backend: the vault's id and folder, the
 * backend's id and settings with its credentials, and the vault's sync key in base64url.
 */
export interface SyncStartRequest {
  readonly vault: string;
  readonly folder: string;
  readonly backend: string;
  readonly settings: StorageProbe;
  readonly key: string;
}

/**
 * Where the core's syncs run: whether the host can start them at all, and starting and stopping
 * one vault's sync to one backend.
 */
export interface SyncPort {
  readonly available: boolean;
  /**
   * Starts syncing, handing the sync worker `warden`, its port to the vault worker (ADR-0444), when
   * there is one; rejects with the reason when the sync worker refuses to start.
   */
  start(request: SyncStartRequest, warden?: MessagePort | null): Promise<void>;
  /**
   * Stops syncing to a backend; a backend not syncing is not an error.
   */
  stop(backend: string): Promise<void>;
}

/**
 * The port of a core with no host to ask: nothing ever syncs, and a backend stays waiting.
 */
export const NO_SYNC: SyncPort = {
  available: false,
  start: () => Promise.reject(new NotSupportedError({ message: "Syncing is not available here." })),
  stop: () => Promise.resolve(),
};

/**
 * A status the sync worker told, as the host passes it on.
 */
export interface HeardStatus {
  readonly state: "syncing" | "synced" | "offline" | "refused";
  readonly reason: string | null;
  /**
   * When a pass last ended with both sides in step, in milliseconds since 1970; null before one.
   */
  readonly syncedAt: number | null;
}

/**
 * What the syncs are given.
 */
export interface StorageSyncsOptions {
  readonly backends: StorageBackends;
  readonly secrets: StorageSecrets;
  readonly port: SyncPort;
  /**
   * A new port to an open vault's sync warden (ADR-0444), or null when the vault is not open; a
   * sync started without one removes nothing from the backend.
   */
  readonly warden?: (vault: string) => Promise<MessagePort | null>;
  /**
   * Called when a backend's status changed, so the page is told.
   */
  readonly changed: () => void;
  readonly now?: () => Date;
}

/**
 * The syncs running now, by backend, and the one place that starts and stops them.
 */
export class StorageSyncs {
  readonly #options: StorageSyncsOptions;
  /**
   * The backends syncing now, each with the vault it syncs.
   */
  readonly #running = new Map<string, string>();
  #turns: Promise<void> = Promise.resolve();
  /**
   * True once the core closes: every refresh after it only stops, so a vault detached while the
   * core closes never starts the other vaults' syncs again.
   */
  #closed = false;

  constructor(options: StorageSyncsOptions) {
    this.#options = options;
  }

  /**
   * The backends syncing now.
   */
  get running(): readonly string[] {
    return [...this.#running.keys()].sort();
  }

  /**
   * Starts every backend that should sync and stops every one that should not, for the vaults open
   * now (`open`: each vault's id and folder). One refresh runs at a time; it never rejects.
   */
  refresh(open: ReadonlyMap<string, string>): Promise<void> {
    const run = this.#turns.then(() => this.#refresh(open));
    this.#turns = run.catch((error: unknown) => void logFailure(error));
    return this.#turns;
  }

  async #refresh(open: ReadonlyMap<string, string>): Promise<void> {
    const port = this.#options.port;
    const wanted = !this.#closed && port.available && this.#options.secrets.available
      ? (await this.#options.backends.kept()).filter((backend) =>
        !backend.paused && open.has(backend.vault)
      )
      : [];
    const wantedIds = new Set(wanted.map((backend) => backend.id));
    // What should no longer run stops first, so a backend moved between states never runs twice.
    for (const backend of [...this.#running.keys()]) {
      if (wantedIds.has(backend)) continue;
      this.#running.delete(backend);
      await port.stop(backend).catch((error: unknown) => void logFailure(error));
    }
    for (const backend of wanted) {
      if (this.#running.has(backend.id)) continue;
      await this.#start(backend, open.get(backend.vault) ?? "");
    }
  }

  /**
   * Starts syncing one backend: its credentials and the vault's key read now, and handed on in the
   * start message alone. A backend that cannot start says why as its status.
   */
  async #start(backend: KeptBackend, folder: string): Promise<void> {
    const secrets = this.#options.secrets;
    try {
      const credentials = await secrets.credentials(backend.id);
      const key = await secrets.syncKey(backend.vault);
      if (credentials === null || key === null) {
        this.#told(backend.id, { state: "refused", reason: CREDENTIALS_MISSING, syncedAt: null });
        return;
      }
      const { kind, endpoint, region, bucket } = backend;
      const warden = await (this.#options.warden?.(backend.vault) ?? Promise.resolve(null));
      const request = {
        vault: backend.vault,
        folder,
        backend: backend.id,
        settings: { kind, endpoint, region, bucket, ...credentials },
        key,
      };
      // A port the host never took is closed, so the vault worker's end is let go.
      await this.#options.port.start(request, warden).catch((error: unknown) => {
        warden?.close();
        throw error;
      });
      this.#running.set(backend.id, backend.vault);
      this.#told(backend.id, { state: "syncing", reason: null, syncedAt: null });
    } catch (error) {
      // A refusal of ours says why in its own words; anything else is logged and said as offline.
      const typed = error instanceof NotoriousError;
      if (!typed) logFailure(error);
      this.#told(backend.id, {
        state: typed ? "refused" : "offline",
        reason: typed ? error.message : null,
        syncedAt: null,
      });
    }
  }

  /**
   * A status the sync worker of `backend` told. A backend that no longer syncs is not told, so a
   * status arriving late never undoes a pause or a removal.
   */
  heard(backend: string, status: HeardStatus): void {
    if (!this.#running.has(backend)) return;
    this.#told(backend, status);
  }

  /**
   * Stops every sync, as the core closes.
   */
  async close(): Promise<void> {
    this.#closed = true;
    await this.refresh(new Map());
  }

  #told(backend: string, heard: HeardStatus): void {
    const reason = heard.reason === null ? "" : messageText(heard.reason, MAX_STORAGE_REASON);
    // The worker's own time is believed only when it is a time at all.
    const synced = heard.syncedAt === null ? Number.NaN : new Date(heard.syncedAt).getTime();
    const at = Number.isFinite(synced)
      ? new Date(synced).toISOString()
      : (this.#options.now?.() ?? new Date()).toISOString();
    const status: StorageStatus = { state: heard.state, reason: reason === "" ? null : reason, at };
    this.#options.backends.setStatus(backend, status);
    this.#options.changed();
  }
}
