/**
 * @module
 * Where the agent write budget's ledger is kept between runs (#1755, ADR-0440): in the app state
 * on this device, one setting a vault, so what agents added to a vault still counts after the app
 * restarts. It holds the vault's total and the totals of the most recently charged conversations
 * (`WriteBudget.snapshot`); the minute's rate is not kept. The gateway asks for a vault's record
 * once, when the vault's budget is made, and hands over a record after each charge, which is
 * written a moment later and once for a burst of charges.
 *
 * A record is read as untrusted: text that is not JSON, one too long, or one the budget refuses is
 * passed over and the vault counts from nothing, never from a damaged number. A write that fails is
 * logged and loses only what it was to keep.
 *
 * ```mermaid
 * flowchart LR
 *   START["core starts"] -->|"load"| MEMORY["a record per vault, read from the app state"]
 *   MEMORY -->|"read(vault)"| BUDGET["the vault's WriteBudget restores it"]
 *   BUDGET -->|"each charge"| WRITE["write(vault, record)"]
 *   WRITE -->|"a moment later, once"| STATE["the app state setting"]
 * ```
 */
import type { WriteLedgerRecord, WriteLedgerStore } from "@notorious/mcp-gateway";
import type { AppState } from "@notorious/vault";
import { fallbackWhenExpected } from "@notorious/validation/errors";
import { logFailure } from "@notorious/validation/errorReports";

/**
 * The part of the app state the ledger is kept in.
 */
export type LedgerState = Pick<AppState, "getSetting" | "setSetting" | "listVaults">;

/**
 * The longest a kept ledger's text may be before it is read: 500 conversations and the vault's
 * total fit in a small part of it.
 */
export const MAX_LEDGER_TEXT = 200_000;

/**
 * How long a charge waits for others before the record is written.
 */
export const LEDGER_PAUSE_MS = 1_000;

/**
 * The setting a vault's ledger is kept under: the vault's id, or `none` for a session that names
 * no vault.
 */
export function ledgerKey(vault: string | null): string {
  return vault === null || vault === "" ? "agent.writeLedger.none" : `agent.writeLedger.v${vault}`;
}

/**
 * The agent write ledger kept in the app state.
 */
export class AgentWriteLedger implements WriteLedgerStore {
  readonly #state: LedgerState;
  readonly #pauseMs: number;
  readonly #records = new Map<string, unknown>();
  readonly #pending = new Map<string, WriteLedgerRecord>();
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(state: LedgerState, pauseMs: number = LEDGER_PAUSE_MS) {
    this.#state = state;
    this.#pauseMs = pauseMs;
  }

  /**
   * Reads the ledger of every vault this device knows, once, before agents write.
   */
  async load(): Promise<void> {
    const vaults = await this.#state.listVaults();
    for (const key of [null, ...vaults.map((vault) => vault.id)]) {
      this.#records.set(key ?? "", await this.#read(key));
    }
  }

  /**
   * The kept record of `vault`, or null.
   */
  read(vault: string | null): unknown {
    return this.#records.get(vault ?? "") ?? null;
  }

  /**
   * Keeps `record` as `vault`'s, written a moment later with any that follow.
   */
  write(vault: string | null, record: WriteLedgerRecord): void {
    this.#records.set(vault ?? "", record);
    this.#pending.set(vault ?? "", record);
    if (this.#timer !== null) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      void this.flush();
    }, this.#pauseMs);
  }

  /**
   * Writes every record waiting now; a write that fails is logged.
   */
  async flush(): Promise<void> {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    const waiting = [...this.#pending];
    this.#pending.clear();
    for (const [vault, record] of waiting) {
      try {
        await this.#state.setSetting(
          ledgerKey(vault === "" ? null : vault),
          JSON.stringify(record),
        );
      } catch (error) {
        logFailure(error, "core");
      }
    }
  }

  /**
   * One vault's record from the app state: parsed text, or null for none, a text too long, or
   * text that is not JSON.
   */
  async #read(vault: string | null): Promise<unknown> {
    let stored: unknown;
    try {
      stored = await this.#state.getSetting(ledgerKey(vault));
    } catch (error) {
      logFailure(error, "core");
      return null;
    }
    if (typeof stored !== "string" || stored.length > MAX_LEDGER_TEXT) return null;
    try {
      return JSON.parse(stored);
    } catch (error) {
      // A torn or foreign value is no ledger: the vault counts from nothing.
      return fallbackWhenExpected(error, null, SyntaxError);
    }
  }
}
