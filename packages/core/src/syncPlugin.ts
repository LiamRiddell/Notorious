/**
 * @module
 * The Sync switch in Labs (#1544, ADR-0383): the open vaults sync to their storage backends only
 * while the sync plugin is on. The sync providers, their adapters, the backends this device keeps,
 * their credentials and the vaults' sync keys stay the core's, readable whatever the switch, so a
 * vault's backends are still there when the plugin is turned on again. What the switch governs is
 * whether anything is reached: with the plugin off `refresh` stops every sync and starts none, so
 * no sync worker runs and no request leaves the device, and the storage commands are not
 * registered, so no backend is added, tested, paused or removed and no key is shown.
 *
 * Turning the plugin on starts the syncs of every vault open now, as opening the vault does. A sync
 * worker compares both sides and copies only the files each side lacks, and every file it copies is
 * written once and never changed, so a change made while the plugin was off is sent once, and one
 * already sent is never sent again.
 *
 * ```mermaid
 * flowchart LR
 *   HOST["Plugin host"] -->|"sync turned on or off"| GATE["SyncPlugin.refresh"]
 *   OPEN["A vault opens or closes, a backend changes"] --> GATE
 *   GATE -->|"on"| SYNCS["StorageSyncs: start what should run"]
 *   GATE -->|"off"| STOP["StorageSyncs: stop every sync"]
 *   SYNCS -->|"storage.sync.start"| WORKER["Sync worker, fenced to its vault and one host"]
 * ```
 */
import { ADD_STORAGE_BACKEND, type StorageView } from "@notorious/protocol";
import type { PluginHost } from "@notorious/plugins";
import { ownField } from "@notorious/validation";
import { InvalidOperationError } from "@notorious/validation/errors";
import type { AppState } from "@notorious/vault";
import { loggedFallback } from "@notorious/validation/errorReports";
import { type KeptBackend, StorageBackends } from "./storageBackends.ts";
import type { StorageProber } from "./storageProbePort.ts";
import type { StorageSecrets } from "./storageSecrets.ts";
import { type HeardStatus, StorageSyncs, type SyncPort } from "./storageSync.ts";

/**
 * The plugin whose switch governs syncing.
 */
const SYNC_PLUGIN = "sync";

/**
 * What the sync gate is given: where backends are kept, the store for their secrets, the host's
 * prober and sync port, how ids are made, the plugins, the vaults open now and what to call when
 * a backend's status changed.
 */
export interface SyncPluginOptions {
  readonly state: AppState;
  readonly secrets: StorageSecrets;
  readonly prober?: StorageProber;
  readonly port: SyncPort;
  /**
   * A new port to an open vault's sync warden (ADR-0444), or null when it is not open.
   */
  readonly warden?: (vault: string) => Promise<MessagePort | null>;
  readonly newId: () => string;
  readonly host: PluginHost;
  /**
   * Each vault open now, by its id, with its folder.
   */
  readonly open: () => ReadonlyMap<string, string>;
  readonly changed: () => void;
}

/**
 * A vault a storage command acts on: its id, and whether it is being encrypted now.
 */
export interface SyncedVault {
  readonly id: string;
  readonly converting: boolean;
}

/**
 * The storage backends and their syncs, which run only while the sync plugin is on.
 */
export class SyncPlugin {
  readonly #options: SyncPluginOptions;
  readonly #backends: StorageBackends;
  readonly #syncs: StorageSyncs;
  readonly #stopFollowing: () => void;

  constructor(options: SyncPluginOptions) {
    this.#options = options;
    this.#backends = new StorageBackends({
      state: options.state,
      secrets: options.secrets,
      ...(options.prober === undefined ? {} : { prober: options.prober }),
      newId: options.newId,
    });
    this.#syncs = new StorageSyncs({
      backends: this.#backends,
      secrets: options.secrets,
      port: options.port,
      ...(options.warden === undefined ? {} : { warden: options.warden }),
      changed: options.changed,
    });
    this.#stopFollowing = this.#follow(options.host);
  }

  /**
   * Whether syncing is on now.
   */
  isOn(): boolean {
    return this.#options.host.isEnabled(SYNC_PLUGIN);
  }

  /**
   * The backends syncing now.
   */
  get running(): readonly string[] {
    return this.#syncs.running;
  }

  /**
   * Starts and stops the syncs to match the vaults open now and their backends while the plugin is
   * on, and stops every one while it is off. It never waits on the network and never rejects.
   */
  refresh(): Promise<void> {
    return this.#syncs.refresh(this.isOn() ? this.#options.open() : new Map());
  }

  /**
   * Every backend kept, across the vaults, whatever the switch.
   */
  kept(): Promise<readonly KeptBackend[]> {
    return this.#backends.kept();
  }

  /**
   * The vault's backends as the page is shown them, or null when they cannot be read; a failure
   * is logged and never stops the snapshot.
   */
  async view(vault: string): Promise<StorageView | null> {
    return await this.#backends.view(vault).catch((error) => loggedFallback(error, null, "core"));
  }

  /**
   * A status the sync worker of a backend told, as the host passes it on.
   */
  heard(backend: string, status: HeardStatus): void {
    this.#syncs.heard(backend, status);
  }

  /**
   * Runs one of the storage commands on `vault`: add, test, pause and remove a backend, or show
   * the vault's sync key, which is the one answer that is not the app. The schema has read the
   * input; adding reads it again for its typed fields. Answers the key, or null once the syncs
   * have followed the change.
   */
  async command(name: string, input: unknown, vault: SyncedVault): Promise<string | null> {
    const backends = this.#backends;
    const backend = String(ownField(input, "backend") ?? "");
    if (name === "app.storage.key.show") return await backends.syncKey(vault.id);
    if (name === "app.storage.add" && vault.converting) {
      throw new InvalidOperationError({
        message: "This vault is being encrypted. Add the backend once that is finished.",
      });
    }
    if (name === "app.storage.add") {
      await backends.add(vault.id, ADD_STORAGE_BACKEND.read(input, "input"));
    } else if (name === "app.storage.test") {
      await backends.test(vault.id, backend);
    } else if (name === "app.storage.pause") {
      await backends.setPaused(vault.id, backend, ownField(input, "paused") === true);
    } else {
      await backends.remove(vault.id, backend);
    }
    // A backend added, paused, carried on or removed starts or stops its sync.
    await this.refresh();
    return null;
  }

  /**
   * Stops every sync and stops following the switch, as the core closes.
   */
  async close(): Promise<void> {
    this.#stopFollowing();
    await this.#syncs.close();
  }

  /**
   * Follows the switch: each time the plugin is turned on or off, the syncs are refreshed, so
   * turning it on starts the open vaults' syncs and turning it off stops them all.
   */
  #follow(host: PluginHost): () => void {
    let on = this.isOn();
    return host.onChange(() => {
      const now = this.isOn();
      if (now === on) return;
      on = now;
      void this.refresh();
    });
  }
}
