/**
 * @module
 * One vault the core holds open (#256, docs/architecture/core.md, step 4). The core keeps a
 * set of them: the vault the window shows, and every vault an agent works in, each with its
 * own fenced vault worker. A vault stays attached while the window shows it or an agent holds
 * a connection to one of its boards; the person switching vaults no longer closes the boards
 * agents are working on. This file keeps what belongs to one vault: its worker, how saving
 * stands, the boards opened from it, the boards agents are working on, and the agents in it.
 *
 * ```mermaid
 * flowchart LR
 *   Core[App core] --> A[Attached vault A: agents working]
 *   Core --> B[Attached vault B: on screen]
 *   A --> WA[Vault worker A]
 *   B --> WB[Vault worker B]
 *   A -. boards .-> Pool[Board workers]
 *   B -. boards .-> Pool
 * ```
 */
import type { TreeEntry } from "@notorious/model";
import type { VaultHealth, VaultRecord } from "@notorious/vault";
import type { Supervised, Supervisor } from "./supervisor.ts";
import type { VaultThread } from "./vaultThread.ts";
import { VAULT_WORKER_GONE, VaultRestarted } from "./vaultRefusals.ts";
import { heldSignature, refreshSettings } from "./settingsRefresh.ts";
import type { VaultFloors } from "./vaultFloors.ts";
import { keepOutdated, readOutdated } from "./outdatedPlugins.ts";
import { readHeld } from "./heldDocuments.ts";
import { logFailure, loggedFallback } from "@notorious/validation/errorReports";

/**
 * Health with nothing wrong: every save through and nothing skipped.
 */
export const HEALTHY: VaultHealth = Object.freeze({
  saveProblem: null,
  diskFull: false,
  skipped: [],
  reach: "ok",
});

/**
 * How many times in all the vault's floors are asked of its worker while it is restarted under the
 * question: reading them changes nothing, so a restart is asked again of the fresh worker.
 */
export const FLOOR_ATTEMPTS = 3;

/**
 * How often the core asks the vault worker how saving is going.
 */
export const HEALTH_POLL_MS = 3_000;

/**
 * How long after an agent's last edit its board's card still says it is being worked on.
 */
export const WORKING_MS = 15_000;

/**
 * The most settings reads one signature change makes in a row, which only a vault whose settings
 * change at every read would reach.
 */
const SETTINGS_PASSES = 4;

/**
 * Something one vault tells the page: its health changed, the boards agents work on did, or the
 * plugins below its floor did (ADR-0408 §2), which the page reads again from the snapshot.
 */
export type AttachedVaultEvent =
  | { readonly type: "vault.health"; readonly vault: string; readonly health: VaultHealth }
  | { readonly type: "boards.working"; readonly vault: string; readonly boards: readonly string[] }
  | { readonly type: "app.changed" };

/**
 * A vault the core holds open.
 */
export class AttachedVault {
  readonly record: VaultRecord;
  /**
   * The vault worker running now; replaced when the supervisor restarts it.
   */
  thread: VaultThread;
  /**
   * The vault worker's restart under way, or null.
   */
  restart: Promise<void> | null = null;
  /**
   * The boards of this vault opened on a board worker.
   */
  readonly boards = new Set<string>();
  /**
   * How many agent connections reach boards of this vault now.
   */
  agents = 0;
  /**
   * The plugins this build runs below this vault's floor (ADR-0408 §2), sorted, as the vault
   * worker last read them; the page draws their blocks as the placeholder that asks for the update.
   */
  outdatedPlugins: readonly string[] = [];
  /**
   * The documents whose edits wait on this device for a plugin update (#3564), sorted, as the
   * vault worker last named them; the page says so on each of those boards.
   */
  heldDocuments: readonly string[] = [];
  #health: VaultHealth = HEALTHY;
  #wantedSignature: string | null = null;
  #followingSettings = false;
  /**
   * The signature a thread failed to read settings for, so it is not asked again until the
   * signature changes or a fresh worker replaces the thread.
   */
  #failed: { readonly thread: VaultThread; readonly signature: string } | null = null;
  readonly #working = new Map<string, ReturnType<typeof setTimeout>>();
  #healthTimer: ReturnType<typeof setInterval> | null = null;
  #unit: Supervised | null = null;
  #report: (() => void) | null = null;
  readonly #emit: (event: AttachedVaultEvent) => void;
  readonly #reopen: (boards: readonly string[]) => void;

  constructor(
    record: VaultRecord,
    thread: VaultThread,
    emit: (event: AttachedVaultEvent) => void,
    reopen: (boards: readonly string[]) => void = () => {},
  ) {
    this.record = record;
    this.thread = thread;
    this.#emit = emit;
    this.#reopen = reopen;
  }

  /**
   * The vault's id, from its vault file.
   */
  get id(): string {
    return this.record.id;
  }

  /**
   * The vault's tree as its worker last answered it.
   */
  get entries(): readonly TreeEntry[] {
    return this.thread.entries;
  }

  /**
   * The vault's boards, by document id and name.
   */
  boardList(): { readonly id: string; readonly name: string }[] {
    return this.entries.flatMap((entry) =>
      entry.kind === "board" && entry.documentId !== null
        ? [{ id: entry.documentId, name: entry.name }]
        : []
    );
  }

  /**
   * Whether `board` is one of this vault's boards now.
   */
  has(board: string): boolean {
    return this.entries.some((entry) => entry.kind === "board" && entry.documentId === board);
  }

  /**
   * How saving stands, as the worker last said.
   */
  get health(): VaultHealth {
    return this.#health;
  }

  /**
   * Records how saving stands and tells the page when it changed.
   */
  setHealth(answer: VaultHealth): void {
    // The boards to open afresh are the core's business and are acted on every time they are
    // named, until the vault worker lets them go; the page is never told of them.
    const { reopen, settingsSignature, ...health } = answer;
    if (reopen !== undefined && reopen.length > 0) this.#reopen(reopen);
    if (settingsSignature !== undefined) this.#followSettings(settingsSignature);
    if (JSON.stringify(health) === JSON.stringify(this.#health)) return;
    this.#health = health;
    this.#emit({ type: "vault.health", vault: this.id, health });
  }

  /**
   * Reads the tree's settings again when the worker's signature of them is not the one this
   * vault's thread holds, and tells the page when they changed (#2290). One read runs at a time,
   * and a signature that arrives meanwhile is looked at when the read ends, so two changes at once
   * land together and a refresh that finds nothing new tells the page nothing.
   */
  #followSettings(signature: string): void {
    this.#wantedSignature = signature;
    if (this.#followingSettings) return;
    this.#followingSettings = true;
    void this.#readSettings().catch((error) => logFailure(error)).finally(() => {
      this.#followingSettings = false;
    });
  }

  async #readSettings(): Promise<void> {
    // Each pass asks for the newest signature named; the loop ends once the thread holds it.
    for (let pass = 0; pass < SETTINGS_PASSES; pass++) {
      const thread = this.thread;
      const wanted = this.#wantedSignature;
      const failed = this.#failed?.thread === thread && this.#failed.signature === wanted;
      if (wanted === null || heldSignature(thread) === wanted || failed) return;
      try {
        const changed = await refreshSettings(thread, wanted);
        this.#failed = null;
        if (changed && thread === this.thread) this.#emit({ type: "app.changed" });
      } catch (error) {
        // A damaged or missing answer leaves the settings as they were, and the log is told.
        logFailure(error);
        // The same signature is not asked again, so a damaged setting is logged once, not every poll.
        this.#failed = { thread, signature: wanted };
        return;
      }
    }
  }

  /**
   * Reads the vault's plugin floors from its worker and keeps the plugins this build runs below
   * them, telling the page when the list changed (ADR-0408 §2). Answers the floors, which a board's
   * open hands its worker; a worker that cannot answer throws, as the open always did. A worker
   * restarted while it is asked is replaced by the fresh one, up to FLOOR_ATTEMPTS times in all, so
   * a board that opens across a restart still opens (the load it follows does the same).
   */
  async readFloors(thread: Pick<VaultThread, "floors"> = this.thread): Promise<VaultFloors> {
    let asked: Pick<VaultThread, "floors"> = thread;
    for (let attempt = 1;; attempt++) {
      try {
        const floors = await asked.floors();
        keepOutdated(this, floors, () => this.#emit({ type: "app.changed" }));
        return floors;
      } catch (error) {
        if (!(error instanceof VaultRestarted) || attempt >= FLOOR_ATTEMPTS) throw error;
        // The restart is waited for, and the fresh worker is the one asked next.
        await Promise.allSettled([this.restart]);
        asked = this.thread;
      }
    }
  }

  /**
   * Asks the vault worker how saving is going every HEALTH_POLL_MS, now and from now on, and
   * reads the vault's plugin floors beside it, never before the open (ADR-0408 §2).
   */
  watchHealth(pollMs: number = HEALTH_POLL_MS): void {
    void readOutdated(this, this.thread, () => this.#emit({ type: "app.changed" }));
    const asked = this.thread;
    void readHeld(
      this,
      asked,
      () => this.#emit({ type: "app.changed" }),
      () => asked === this.thread,
    );
    if (this.#healthTimer !== null) clearInterval(this.#healthTimer);
    const ask = () => {
      const thread = this.thread;
      void thread.health().then((health) => {
        // An answer from a worker replaced meanwhile says nothing about the one running now.
        if (thread === this.thread) this.setHealth(health);
        void readHeld(
          this,
          thread,
          () => this.#emit({ type: "app.changed" }),
          () => thread === this.thread,
        );
      }, (error) => loggedFallback(error, undefined, "core", ...VAULT_WORKER_GONE));
    };
    this.#healthTimer = setInterval(ask, pollMs);
    ask();
  }

  /**
   * The boards an agent edited in the last WORKING_MS.
   */
  get working(): string[] {
    return [...this.#working.keys()];
  }

  /**
   * Marks a board of this vault as being worked on by an agent, and tells the page when that
   * starts, and again once WORKING_MS pass with no edit.
   */
  agentWorked(board: string, workingMs: number = WORKING_MS): void {
    if (!this.has(board)) return;
    const started = !this.#working.has(board);
    clearTimeout(this.#working.get(board));
    this.#working.set(
      board,
      setTimeout(() => {
        this.#working.delete(board);
        this.#emit({ type: "boards.working", vault: this.id, boards: this.working });
      }, workingMs),
    );
    if (started) this.#emit({ type: "boards.working", vault: this.id, boards: this.working });
  }

  /**
   * Hands the vault worker to the supervisor: `restart` starts a fresh one, and a worker that
   * keeps failing is stopped with a saving problem the page shows.
   */
  supervise(supervisor: Supervisor, restart: () => Promise<void>): void {
    const unit: Supervised = {
      name: `the vault worker for ${this.record.name}`,
      vitals: () => this.thread.vitals(),
      ping: async (timeoutMs: number) => {
        const thread = this.thread;
        try {
          await thread.ping(timeoutMs);
        } catch (error) {
          // A ping to a worker replaced meanwhile says nothing about the one running now.
          if (this.thread === thread && this.restart === null) throw error;
        }
      },
      restart,
      stop: () => this.setHealth({ ...this.#health, saveProblem: "The vault stopped responding" }),
    };
    this.#unit = unit;
    this.#report = supervisor.watch(unit);
    this.watchFailures();
  }

  /**
   * Reports the running worker's failure to the supervisor, under the same watch as before, so
   * a worker that keeps crashing is never restarted in a loop.
   */
  watchFailures(): void {
    this.thread.onFailure(() => this.#report?.());
  }

  /**
   * Stops every timer and the supervisor's watch, before the vault is let go.
   */
  stop(supervisor: Supervisor | null): void {
    if (this.#unit !== null) supervisor?.unwatch(this.#unit);
    this.#unit = null;
    this.#report = null;
    if (this.#healthTimer !== null) clearInterval(this.#healthTimer);
    this.#healthTimer = null;
    for (const timer of this.#working.values()) clearTimeout(timer);
    this.#working.clear();
  }
}
