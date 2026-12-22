/**
 * @module
 * The editing lease an open edit holds on its block (#143, ADR-0187): the editor begins it as it
 * opens, renews it every `EDITING_RENEW_MS` while the block stays open, and ends it once the
 * typing it left has reached the board. Others see the holder's name and color on the block's
 * edge, and a change from any other writer is refused, until the lease ends or lapses.
 *
 * ```mermaid
 * sequenceDiagram
 *   Editor->>Lease: start (the edit opens)
 *   Lease->>Board: begin
 *   loop every 2 seconds while open
 *     Lease->>Board: begin (renews)
 *   end
 *   Editor->>Lease: stop (the edit leaves)
 *   Editor->>Lease: end (the typing reached the board)
 *   Lease->>Board: end
 * ```
 *
 * A begin the board refuses as `locked` means someone else took the block first: the lease stops
 * renewing and tells the editor, which ends the edit with the text kept. A begin that could not
 * be sent at all (the core is busy or restarting) is tried again at the next beat, since the
 * lock lapses only 5 seconds after the last begin that arrived and typing renews it too; the
 * editor says "Reconnecting" meanwhile, keeps its text, and the first begin that is answered
 * retakes the lock, or names who took the block while the board was away.
 */
import { EDITING_RENEW_MS } from "@notorious/protocol";
import { FormatError, ignoreExpected } from "@notorious/validation/errors";
import { BridgeError } from "../bridge.ts";

/**
 * What the board answered to a begin or an end: taken, or refused.
 */
export type LeaseOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly locked: boolean; readonly message: string };

/**
 * What a lease needs from the board and the clock.
 */
export interface LeaseHost {
  /**
   * Begins (or renews) or ends the editing lock on `id`; rejects when the board cannot be
   * reached.
   */
  lease(id: string, phase: "begin" | "end"): Promise<LeaseOutcome>;
  /**
   * Calls `callback` after `ms`; answers the cancel.
   */
  later(callback: () => void, ms: number): () => void;
  /**
   * Hears that the board cannot be reached (`true`, once) and that it can again (`false`), so
   * the editor can say "Reconnecting" while the lock cannot be renewed.
   */
  reconnecting?(on: boolean): void;
}

/**
 * One edit's lease on one block.
 */
export class EditLease {
  readonly #id: string;
  readonly #host: LeaseHost;
  readonly #lost: (message: string) => void;
  readonly #renewMs: number;
  #cancel: (() => void) | null = null;
  #running = false;
  #ended = false;
  #unreachable = false;

  /**
   * A lease on block `id`; `lost` is called, once, with the board's words when someone else
   * holds the block.
   */
  constructor(
    id: string,
    host: LeaseHost,
    lost: (message: string) => void,
    renewMs: number = EDITING_RENEW_MS,
  ) {
    this.#id = id;
    this.#host = host;
    this.#lost = lost;
    this.#renewMs = renewMs;
  }

  /**
   * Whether the lease is renewing.
   */
  get running(): boolean {
    return this.#running;
  }

  /**
   * Begins the lease and keeps renewing it, one begin after the last was answered.
   */
  start(): void {
    if (this.#running || this.#ended) return;
    this.#running = true;
    void this.#beat();
  }

  async #beat(): Promise<void> {
    let outcome: LeaseOutcome | null = null;
    try {
      outcome = await this.#host.lease(this.#id, "begin");
    } catch (error) {
      // The board could not be reached: the next beat tries again, and the editor says so once.
      ignoreExpected(error, BridgeError, FormatError);
      if (this.#running && !this.#unreachable) {
        this.#unreachable = true;
        this.#host.reconnecting?.(true);
      }
    }
    if (!this.#running) return;
    const held = outcome !== null && !outcome.ok && outcome.locked;
    if (outcome !== null && this.#unreachable) {
      // Answered again. The editor says it is back only when the lock is its own again; when
      // someone else took the block meanwhile it says who, below.
      this.#unreachable = false;
      if (!held) this.#host.reconnecting?.(false);
    }
    if (held && outcome !== null && !outcome.ok) {
      this.#running = false;
      this.#lost(outcome.message);
      return;
    }
    this.#cancel = this.#host.later(() => void this.#beat(), this.#renewMs);
  }

  /**
   * Stops renewing; the lock lapses within 5 seconds unless `end` releases it sooner.
   */
  stop(): void {
    this.#running = false;
    this.#cancel?.();
    this.#cancel = null;
  }

  /**
   * Stops renewing and releases the lock, once. A release that cannot be sent is left to lapse.
   */
  async end(): Promise<void> {
    this.stop();
    if (this.#ended) return;
    this.#ended = true;
    try {
      await this.#host.lease(this.#id, "end");
    } catch (error) {
      // A release the core did not take: the lock lapses by itself within 5 seconds.
      ignoreExpected(error, BridgeError, FormatError);
    }
  }
}
