/**
 * @module
 * The storage backends of each vault on this device (#1424, ADR-0333), kept by the core. A
 * backend's kind, address, region and bucket, and whether it is paused, are app state on this
 * device (never in a vault, never synced); its credentials and the vault's sync key are in
 * Windows Credential Manager (storageSecrets.ts), apart from that state, so the list can be shown,
 * snapshotted and logged without a secret anywhere near it.
 *
 * Each backend shows where it stands (`StorageStatus`): waiting once added, reached after a test,
 * then syncing, synced, offline or refused with the backend's reason in one sentence as the sync
 * worker reports (`setStatus`), or paused. The sync worker's network permission for a vault is
 * the host and port of each backend the person added and has not paused (`grant`), and nothing
 * else.
 *
 * ```mermaid
 * flowchart LR
 *   ADD["add"] -->|"1 sync key, if none"| SECRETS{{StorageSecrets}}
 *   ADD -->|"2 credentials"| SECRETS
 *   ADD -->|"3 kind, address, bucket"| STATE[("app state: storageBackends")]
 *   TEST["test"] -->|credentials| SECRETS
 *   TEST -->|"storage.probe"| PROBER{{StorageProber}}
 *   PROBER --> STATUS["status, in memory"]
 *   REMOVE["remove"] -->|"1 credentials"| SECRETS
 *   REMOVE -->|"2 the entry"| STATE
 *   STATE --> VIEW["view: no secret"]
 *   STATE --> GRANT["grant: host:port of each running backend"]
 * ```
 */
import {
  type AddStorageBackend,
  MAX_ENDPOINT_LENGTH,
  MAX_STORAGE_BACKENDS,
  STORAGE_BACKEND_ID,
  STORAGE_KINDS,
  type StorageBackendView,
  type StorageKind,
  storageProblem,
  type StorageStatus,
  type StorageView,
  syncNetGrant,
} from "@notorious/protocol";
import { boolean, checkJson, list, nullable, object, oneOf, text } from "@notorious/validation";
import {
  ArgumentError,
  InvalidOperationError,
  IOError,
  LimitExceededError,
  NotFoundError,
} from "@notorious/validation/errors";
import { loggedFallback } from "@notorious/validation/errorReports";
import type { AppState } from "@notorious/vault";
import { logFailure } from "./failureLog.ts";
import { newSyncKey, StorageSecrets } from "./storageSecrets.ts";
import { NO_STORAGE_PROBER, type StorageProber } from "./storageProbePort.ts";

/**
 * The app state setting the backends of every vault are kept under.
 */
export const STORAGE_SETTING = "storageBackends";

/**
 * The most backends kept on this device across every vault.
 */
export const MAX_KEPT_BACKENDS = 64;

/**
 * The longest list value read back; a value past it reads as no backends.
 */
export const MAX_STORAGE_SETTING_LENGTH = 256_000;

/**
 * What a backend whose credentials are gone from Credential Manager says.
 */
export const CREDENTIALS_MISSING = "The backend's credentials are missing from Windows " +
  "Credential Manager. Remove it and add it again.";

/**
 * A backend as kept in app state: its vault, and what it is shown as, apart from its status.
 */
const KEPT_BACKEND = object({
  id: STORAGE_BACKEND_ID,
  vault: STORAGE_BACKEND_ID,
  kind: oneOf(STORAGE_KINDS),
  endpoint: text({ min: 1, max: MAX_ENDPOINT_LENGTH }),
  region: nullable(text({ min: 1, max: 64 })),
  bucket: nullable(text({ min: 3, max: 63 })),
  paused: boolean(),
});

/**
 * Every backend kept on this device.
 */
const KEPT_BACKENDS = list(KEPT_BACKEND, { max: MAX_KEPT_BACKENDS });

/**
 * A backend as kept, without its status, which lives in memory.
 */
export interface KeptBackend {
  readonly id: string;
  readonly vault: string;
  readonly kind: StorageKind;
  readonly endpoint: string;
  readonly region: string | null;
  readonly bucket: string | null;
  readonly paused: boolean;
}

/**
 * The backends as kept, read back whole: none for a value that is not the list's shape.
 */
export function readKeptBackends(value: unknown): readonly KeptBackend[] {
  if (typeof value !== "string" || value.length > MAX_STORAGE_SETTING_LENGTH) return [];
  const read = checkJson(KEPT_BACKENDS, value);
  if (!read.ok) return [];
  return read.value.map(({ id, vault, kind, endpoint, region, bucket, paused }) => ({
    id,
    vault,
    kind,
    endpoint,
    region,
    bucket,
    paused,
  }));
}

/**
 * What the backends are given: where they are kept, the store for their secrets, the prober for
 * a test, and how ids and times are made.
 */
export interface StorageBackendsOptions {
  readonly state: AppState;
  readonly secrets: StorageSecrets;
  readonly prober?: StorageProber;
  readonly newId: () => string;
  readonly now?: () => Date;
}

/**
 * The backends of every vault on this device, a secret never among them.
 */
export class StorageBackends {
  readonly #options: StorageBackendsOptions;
  readonly #statuses = new Map<string, StorageStatus>();
  /**
   * Whether each vault asked about has a sync key kept, as last learned.
   */
  readonly #keys = new Map<string, boolean>();
  #writes: Promise<void> = Promise.resolve();

  constructor(options: StorageBackendsOptions) {
    this.#options = options;
  }

  /**
   * Every backend kept, across the vaults.
   */
  async kept(): Promise<readonly KeptBackend[]> {
    const value = await this.#options.state.getSetting(STORAGE_SETTING)
      .catch((error) => loggedFallback(error, null, "core"));
    return readKeptBackends(value);
  }

  /**
   * A vault's storage as the page is shown it: no credential and no key.
   */
  async view(vault: string): Promise<StorageView> {
    const backends = (await this.kept()).filter((backend) => backend.vault === vault);
    return {
      available: this.#options.secrets.available,
      keyKept: await this.#keyKept(vault, backends.length > 0),
      backends: backends.slice(0, MAX_STORAGE_BACKENDS).map((backend) => this.#shown(backend)),
    };
  }

  /**
   * Whether a sync key is kept for the vault. Each request to Credential Manager starts a worker,
   * so the answer is asked once and remembered, and a vault with no backend is not asked at all:
   * the snapshot that every command answers never waits on Windows.
   */
  async #keyKept(vault: string, hasBackends: boolean): Promise<boolean> {
    const known = this.#keys.get(vault);
    if (known !== undefined) return known;
    if (!hasBackends || !this.#options.secrets.available) return false;
    const key = await this.#options.secrets.syncKey(vault)
      .catch((error) => loggedFallback(error, null, "core"));
    this.#keys.set(vault, key !== null);
    return key !== null;
  }

  /**
   * The sync worker's network permission for a vault: the host and port of each backend of it
   * that is not paused, and nothing else.
   */
  async grant(vault: string): Promise<readonly string[]> {
    return syncNetGrant((await this.kept()).filter((backend) => backend.vault === vault));
  }

  /**
   * Sets where syncing to a backend stands, as the sync worker reports it. A paused backend is
   * shown paused whatever arrives late (`#shown`).
   */
  setStatus(backend: string, status: StorageStatus): void {
    this.#statuses.set(backend, status);
  }

  #shown(backend: KeptBackend): StorageBackendView {
    const { id, kind, endpoint, region, bucket, paused } = backend;
    const status: StorageStatus = paused
      ? { state: "paused", reason: null, at: null }
      : this.#statuses.get(id) ?? { state: "waiting", reason: null, at: null };
    return { id, kind, endpoint, region, bucket, paused, status };
  }

  /**
   * Adds a backend to a vault. Refuses one that does not fit its kind, a repeat, one past the
   * most a vault keeps, a sync key that differs from the one kept, and any backend where
   * Credential Manager cannot be reached, each with a reason that holds no secret.
   */
  add(vault: string, input: AddStorageBackend): Promise<void> {
    return this.#change(async (kept) => {
      const problem = storageProblem(input);
      if (problem !== null) {
        throw new ArgumentError({ message: problem, context: { argument: "backend" } });
      }
      const own = kept.filter((backend) => backend.vault === vault);
      checkRoom(kept, own, input);
      await this.#keepSyncKey(vault, input.syncKey);
      const id = this.#options.newId();
      await this.#options.secrets.putCredentials(id, { user: input.user, secret: input.secret });
      const added: KeptBackend = {
        id,
        vault,
        kind: input.kind,
        endpoint: input.endpoint,
        region: input.kind === "s3" ? input.region ?? null : null,
        bucket: input.kind === "s3" ? input.bucket ?? null : null,
        paused: false,
      };
      try {
        await this.#save([...kept, added]);
      } catch (error) {
        // The entry was not kept, so its credentials must not be either.
        await this.#options.secrets.removeCredentials(id).catch((removing) => logFailure(removing));
        throw new IOError({ message: "Notorious could not keep the backend.", cause: error });
      }
      return [...kept, added];
    });
  }

  /**
   * Keeps the vault's sync key: the one copied from another device, or a new one when the vault
   * has none. A key that differs from the one kept is refused, since files sealed with one cannot
   * be opened with the other.
   */
  async #keepSyncKey(vault: string, given: string | undefined): Promise<void> {
    const secrets = this.#options.secrets;
    const kept = await secrets.syncKey(vault);
    if (given !== undefined && kept !== null && given !== kept) {
      throw new ArgumentError({
        message: "This vault already has another sync key on this device. Leave the sync key " +
          "empty, or remove the vault's backends first.",
        context: { argument: "syncKey" },
      });
    }
    if (kept === null) await secrets.putSyncKey(vault, given ?? newSyncKey());
    this.#keys.set(vault, true);
  }

  /**
   * Tests a backend from a worker fenced to its host, and sets its status to the outcome. A
   * paused backend is reached by nothing, so it is refused.
   */
  async test(vault: string, id: string): Promise<StorageStatus> {
    const backend = await this.#find(vault, id);
    if (backend.paused) {
      throw new InvalidOperationError({
        message: "The backend is paused. Carry on syncing to it before testing it.",
        context: { what: "backend" },
      });
    }
    // The credentials leave Credential Manager only here, for the probe worker, and a backend
    // whose credentials are gone is refused by name without reaching the network.
    const credentials = await this.#options.secrets.credentials(id);
    const at = (this.#options.now?.() ?? new Date()).toISOString();
    if (credentials === null) {
      return this.#settle(id, { state: "refused", reason: CREDENTIALS_MISSING, at });
    }
    const prober = this.#options.prober ?? NO_STORAGE_PROBER;
    const outcome = await prober.probe({
      kind: backend.kind,
      endpoint: backend.endpoint,
      region: backend.region,
      bucket: backend.bucket,
      user: credentials.user,
      secret: credentials.secret,
    });
    return this.#settle(
      id,
      outcome.ok
        ? { state: "reached", reason: null, at }
        : { state: outcome.state ?? "offline", reason: outcome.reason, at },
    );
  }

  #settle(id: string, status: StorageStatus): StorageStatus {
    this.#statuses.set(id, status);
    return status;
  }

  /**
   * Pauses syncing to a backend, or carries on. A paused backend leaves the network grant.
   */
  setPaused(vault: string, id: string, paused: boolean): Promise<void> {
    return this.#change(async (kept) => {
      await this.#find(vault, id, kept);
      // Carrying on starts from waiting: what was known before the pause is out of date.
      this.#statuses.delete(id);
      return kept.map((backend) => backend.id === id ? { ...backend, paused } : backend);
    });
  }

  /**
   * Removes a backend and its credentials. The credentials go first: if they cannot be deleted
   * the entry stays, so removing can be tried again and no secret is left with nothing to show it.
   */
  remove(vault: string, id: string): Promise<void> {
    return this.#change(async (kept) => {
      await this.#find(vault, id, kept);
      await this.#options.secrets.removeCredentials(id);
      this.#statuses.delete(id);
      return kept.filter((backend) => backend.id !== id);
    });
  }

  /**
   * The vault's sync key, for the person to copy to another device.
   */
  async syncKey(vault: string): Promise<string> {
    const key = await this.#options.secrets.syncKey(vault);
    if (key === null) {
      throw new NotFoundError({
        message: "This vault has no sync key on this device yet. Add a backend first.",
        context: { what: "sync key" },
      });
    }
    return key;
  }

  /**
   * The backend of `vault` with `id`, or a refusal naming it as not added.
   */
  async #find(vault: string, id: string, kept?: readonly KeptBackend[]): Promise<KeptBackend> {
    const backend = (kept ?? await this.kept()).find((entry) =>
      entry.id === id && entry.vault === vault
    );
    if (backend === undefined) {
      throw new NotFoundError({
        message: "That backend is not added to this vault.",
        context: { what: "backend" },
      });
    }
    return backend;
  }

  /**
   * The list, written.
   */
  async #save(backends: readonly KeptBackend[]): Promise<void> {
    await this.#options.state.setSetting(STORAGE_SETTING, JSON.stringify(backends));
  }

  /**
   * Runs one change at a time and writes the list it answers, so two windows adding at once each
   * keep their backend.
   */
  async #change(
    change: (kept: readonly KeptBackend[]) => Promise<readonly KeptBackend[]>,
  ): Promise<void> {
    const run = this.#writes.then(async () => {
      const before = await this.kept();
      const after = await change(before);
      if (after !== before) await this.#save(after);
    });
    // The next change waits for this one to settle; its failure is this caller's.
    this.#writes = Promise.allSettled([run]).then(() => {});
    await run;
  }
}

/**
 * Refuses a backend past the most a vault or the device keeps, or one the vault already has.
 */
function checkRoom(
  kept: readonly KeptBackend[],
  own: readonly KeptBackend[],
  input: AddStorageBackend,
): void {
  if (own.length >= MAX_STORAGE_BACKENDS || kept.length >= MAX_KEPT_BACKENDS) {
    throw new LimitExceededError({
      message: `A vault syncs to at most ${MAX_STORAGE_BACKENDS} backends. Remove one first.`,
      context: { limit: MAX_STORAGE_BACKENDS },
    });
  }
  const bucket = input.kind === "s3" ? input.bucket ?? null : null;
  const same = (backend: KeptBackend) =>
    backend.kind === input.kind && backend.endpoint === input.endpoint &&
    backend.bucket === bucket;
  if (own.some(same)) {
    throw new ArgumentError({
      message: "That backend is already added to this vault.",
      context: { argument: "backend" },
    });
  }
}
