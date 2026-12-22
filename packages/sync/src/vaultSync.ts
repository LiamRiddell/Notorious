/**
 * @module
 * Keeping one vault in step with one backend (#1423, ADR-0333): the sync worker runs one of these
 * per vault and backend. It runs a full pass first, then a push pass after each nudge (the vault
 * saved) and on a short timer, and a full pass on a longer one to bring what other devices sent.
 * A pass that fails is tried again later, waiting longer each time up to a limit, and every change
 * of state is told to whoever listens. Nothing here is on the canvas's path: the vault folder on
 * this machine stays the primary copy, and the worker this runs in is a thread of its own.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Syncing: start
 *   Syncing --> Synced: pass ends
 *   Syncing --> Offline: backend unreachable
 *   Syncing --> Refused: another key, vault or folder, access refused, full, moved
 *   Synced --> Syncing: nudge, push timer, full timer
 *   Offline --> Syncing: retry, waiting twice as long each time
 *   Refused --> Syncing: retry at the full pass's pace
 * ```
 */
import type { OpenStorage, VaultStorage } from "@notorious/storage";
import { isStorageError } from "@notorious/storage";
import { loggedFallback } from "@notorious/validation/errorReports";
import { DisposedError } from "@notorious/validation/errors";
import type { SyncKey } from "./syncKey.ts";
import { fullPass, pushPass, type SyncPassKind, type SyncReport } from "./syncPass.ts";
import { SyncRecord } from "./syncRecord.ts";
import type { SyncWarden } from "./syncWarden.ts";
import {
  isOffline,
  MAX_LISTED_REFUSALS,
  STARTING_STATUS,
  stopReason,
  type SyncStatus,
} from "./syncStatus.ts";

/**
 * How often passes run and how long a failed one waits, in milliseconds.
 */
export interface SyncTiming {
  /**
   * Between full passes, which list the backend to bring what other devices sent.
   */
  readonly fullEveryMs: number;
  /**
   * Between push passes, which send what this device saved without listing the backend.
   */
  readonly pushEveryMs: number;
  /**
   * The first wait after a failed pass; each failure after it doubles the wait.
   */
  readonly retryFirstMs: number;
  /**
   * The longest wait after failed passes.
   */
  readonly retryMostMs: number;
}

/**
 * The pace a vault syncs at unless told otherwise: a full pass every five minutes, a push every
 * thirty seconds and after each save, and retries from five seconds to five minutes.
 */
export const SYNC_TIMING: SyncTiming = {
  fullEveryMs: 300_000,
  pushEveryMs: 30_000,
  retryFirstMs: 5_000,
  retryMostMs: 300_000,
};

/**
 * What one vault's sync is made of.
 */
export interface VaultSyncParts {
  /**
   * The vault folder on this machine.
   */
  readonly local: OpenStorage;
  /**
   * Opens the backend: its settings checked and its refusal to overwrite probed. Called again
   * after a pass that failed, since a backend that could not be reached may be reached later.
   */
  readonly openRemote: () => Promise<VaultStorage>;
  readonly key: SyncKey;
  /**
   * Where this device keeps its record for this vault and backend, in the app data folder.
   */
  readonly records: VaultStorage;
  readonly timing?: SyncTiming;
  /**
   * Told each status; the worker posts it to the host.
   */
  readonly onStatus?: (status: SyncStatus) => void;
  /**
   * This machine's clock; `Date.now` when left out.
   */
  readonly now?: () => number;
  /**
   * The vault worker's word on removals and held files (ADR-0444); `NO_WARDEN` when left out.
   */
  readonly warden?: SyncWarden;
}

/**
 * One vault kept in step with one backend.
 */
export class VaultSync {
  readonly #parts: VaultSyncParts;
  readonly #timing: SyncTiming;
  #status: SyncStatus = STARTING_STATUS;
  #record: SyncRecord | null = null;
  #remote: VaultStorage | null = null;
  #running: Promise<SyncStatus> | null = null;
  #queued: SyncPassKind | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #lastFullAt: number | null = null;
  #failures = 0;
  #stopped = false;

  constructor(parts: VaultSyncParts) {
    this.#parts = parts;
    this.#timing = parts.timing ?? SYNC_TIMING;
  }

  /**
   * The latest status.
   */
  get status(): SyncStatus {
    return this.#status;
  }

  /**
   * Starts syncing: a full pass now, then passes on the timers. Answers the first pass's status.
   */
  start(): Promise<SyncStatus> {
    return this.run("full");
  }

  /**
   * Runs a pass as soon as the one running ends, and answers the status after it: a push pass
   * after the vault saved, or a full pass to bring what other devices sent. Asks made while a pass
   * runs are run as one, a full pass when any of them asked for one.
   */
  run(kind: SyncPassKind): Promise<SyncStatus> {
    if (this.#stopped) return Promise.reject(new DisposedError({ message: "syncing stopped" }));
    if (this.#running === null) {
      this.#running = this.#runFrom(kind);
      return this.#running;
    }
    // The pass running takes up the queued one before it ends, so its promise answers both.
    this.#queued = this.#queued === "full" || kind === "full" ? "full" : "push";
    return this.#running;
  }

  /**
   * Stops syncing: no pass starts after the one running, whose end is waited for.
   */
  async stop(): Promise<void> {
    this.#stopped = true;
    this.#queued = null;
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    await this.#running?.catch((error: unknown) => loggedFallback(error, null, "core"));
  }

  /**
   * Runs `kind`, then each pass queued meanwhile, then sets the timer for the next.
   */
  async #runFrom(kind: SyncPassKind): Promise<SyncStatus> {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    let next: SyncPassKind | null = kind;
    try {
      while (next !== null && !this.#stopped) {
        this.#queued = null;
        await this.#pass(next);
        next = this.#queued;
      }
    } finally {
      this.#running = null;
      this.#schedule();
    }
    return this.#status;
  }

  /**
   * One pass with its status before and after, and the record saved whether it ended or stopped.
   */
  async #pass(asked: SyncPassKind): Promise<void> {
    const kind = this.#lastFullAt === null ? "full" : asked;
    this.#tell({ ...this.#status, state: "syncing", retryAt: null });
    try {
      const remote = this.#remote ?? await this.#parts.openRemote();
      this.#remote = remote;
      const record = this.#record ??
        await SyncRecord.load(this.#parts.records, this.#parts.key.checkHex);
      this.#record = record;
      const { local, key, warden } = this.#parts;
      const sides = { local, remote, key, record, ...(warden === undefined ? {} : { warden }) };
      const report = await this.#saving(
        record,
        kind === "full" ? fullPass(sides) : pushPass(sides),
      );
      this.#ended(report);
    } catch (error) {
      this.#failed(error);
    }
  }

  /**
   * Waits for a pass and then saves the record, whether the pass ended or stopped: every path on
   * it was on both sides when it was put there. A record that cannot be saved costs a longer pass
   * next time, so its failure is logged and passed over.
   */
  async #saving(record: SyncRecord, pass: Promise<SyncReport>): Promise<SyncReport> {
    try {
      return await pass;
    } finally {
      await record.save().catch((error: unknown) =>
        isStorageError(error) ? loggedFallback(error, undefined, "core") : Promise.reject(error)
      );
    }
  }

  #ended(report: SyncReport): void {
    const at = this.#clock();
    if (report.kind === "full") this.#lastFullAt = at;
    this.#failures = 0;
    this.#tell({
      state: "synced",
      reason: null,
      code: null,
      refused: report.refused.slice(0, MAX_LISTED_REFUSALS),
      refusedCount: report.refused.length,
      syncedAt: at,
      retryAt: null,
    });
  }

  #failed(error: unknown): void {
    // The backend is opened again on the next try: one that could not be reached, or that refused
    // its key, may be reached or let in later.
    this.#remote = null;
    this.#failures += 1;
    const { reason, code } = stopReason(error);
    const wait = this.#retryWait(isOffline(error));
    this.#tell({
      ...this.#status,
      state: isOffline(error) ? "offline" : "refused",
      reason,
      code,
      retryAt: this.#clock() + wait,
    });
  }

  /**
   * How long to wait after this failure: doubling from the first wait for a backend that could
   * not be reached, and the full pass's pace for a refusal, which the person has to fix.
   */
  #retryWait(offline: boolean): number {
    if (!offline) return Math.max(this.#timing.retryMostMs, this.#timing.fullEveryMs);
    const doubled = this.#timing.retryFirstMs * 2 ** Math.min(this.#failures - 1, 30);
    return Math.min(doubled, this.#timing.retryMostMs);
  }

  /**
   * Sets the timer for the next pass: a retry after a failure, else a full pass when one is due
   * before the next push, else a push.
   */
  #schedule(): void {
    if (this.#stopped) return;
    const now = this.#clock();
    if (this.#status.retryAt !== null) {
      this.#later(this.#lastFullAt === null ? "full" : "push", this.#status.retryAt - now);
      return;
    }
    const fullDue = (this.#lastFullAt ?? now) + this.#timing.fullEveryMs - now;
    if (fullDue <= this.#timing.pushEveryMs) this.#later("full", fullDue);
    else this.#later("push", this.#timing.pushEveryMs);
  }

  #later(kind: SyncPassKind, ms: number): void {
    this.#timer = setTimeout(() => {
      this.#timer = null;
      this.run(kind).catch((error: unknown) => loggedFallback(error, null, "core", DisposedError));
    }, Math.max(0, ms));
  }

  #tell(status: SyncStatus): void {
    this.#status = status;
    this.#parts.onStatus?.(status);
  }

  #clock(): number {
    return (this.#parts.now ?? Date.now)();
  }
}
