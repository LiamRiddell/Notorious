/**
 * @module
 * An agent's write budget (#1755, ADR-0440, ADR-0404 security review S10): the bytes every agent
 * write adds to the vault, counted on this device per conversation, per agent key and for the
 * vault as a whole, and refused by name before the write goes out once it would pass a limit.
 * One conversation may add `conversationBytes` (500 MB by default), every agent together
 * `vaultBytes` (5 GB), and one agent key at most `bytesPerMinute` in any minute. Both totals can
 * be changed. A person is never limited: only agent sessions spend from it.
 *
 * A write is checked with an estimate (its message's length) before it goes out, and charged
 * with what it added when its answer comes back: the bytes the board's history grew by, or the
 * bytes of a file stored. A refused write sends nothing.
 *
 * ```mermaid
 * flowchart LR
 *   WRITE["an agent's write, its estimate"] --> CHECK{"conversation, vault, minute?"}
 *   CHECK -->|"past one"| REFUSED["budget_exceeded, nothing sent"]
 *   CHECK -->|"within all"| SEND["sent to the board or the core"]
 *   SEND --> CHARGE["charged with the bytes it added"]
 * ```
 */

import { loggedFallback } from "@notorious/validation/errorReports";

/**
 * One mebibyte.
 */
const MB = 1024 * 1024;

/**
 * The limits of a vault's write budget, in bytes.
 */
export interface WriteBudgetLimits {
  readonly conversationBytes: number;
  readonly vaultBytes: number;
  readonly bytesPerMinute: number;
}

/**
 * The limits a vault starts with (#1755): 500 MB a conversation, 5 GB for all agents, 100 MB a
 * minute for one agent key.
 */
export const DEFAULT_WRITE_BUDGET: WriteBudgetLimits = Object.freeze({
  conversationBytes: 500 * MB,
  vaultBytes: 5 * 1024 * MB,
  bytesPerMinute: 100 * MB,
});

/**
 * Who spends: an agent key and the conversation (the session's thread) it writes in.
 */
export interface WriteSpender {
  readonly key: string;
  readonly conversation: string;
}

/**
 * Why a write was refused: which limit it would pass, the words for the agent, and for the
 * minute's rate how long to wait, in ms.
 */
export interface WriteBudgetRefusal {
  readonly limit: "conversation" | "vault" | "minute";
  readonly message: string;
  readonly retryAfter?: number;
}

/**
 * What a spender has spent.
 */
export interface WriteSpent {
  readonly conversation: number;
  readonly vault: number;
  readonly minute: number;
}

/**
 * The most conversations and keys a ledger tracks; the least recently charged go first, which
 * only forgets a conversation's count, never the vault's total.
 */
export const MAX_TRACKED_SPENDERS = 10_000;

/**
 * What a vault's ledger keeps across a restart (#1755): the vault's total and the most recently
 * charged conversations' totals. The minute's rate is not kept, since it refills in a minute.
 */
export interface WriteLedgerRecord {
  readonly vault: number;
  readonly conversations: readonly (readonly [string, number])[];
}

/**
 * Where a vault's ledger is kept between runs: read once when the vault's budget is made, and
 * written after a charge. A store that cannot keep a record loses only what was charged since.
 */
export interface WriteLedgerStore {
  read(vault: string | null): unknown;
  write(vault: string | null, record: WriteLedgerRecord): void;
}

/**
 * The most conversations a ledger keeps across a restart, the most recently charged.
 */
export const MAX_KEPT_CONVERSATIONS = 500;

/**
 * The longest a conversation's id may be in a kept ledger.
 */
const MAX_CONVERSATION_ID = 128;

/**
 * Whether `value` is a whole count of bytes a limit may be.
 */
function isLimit(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

/**
 * A size in words: megabytes with one decimal.
 */
function megabytes(bytes: number): string {
  return `${Math.round((bytes / MB) * 10) / 10} MB`;
}

/**
 * One vault's write budget on this device.
 */
export class WriteBudget {
  #limits: WriteBudgetLimits;
  readonly #now: () => number;
  readonly #conversations = new Map<string, number>();
  readonly #minutes = new Map<string, { tokens: number; at: number }>();
  #vault = 0;
  /**
   * What writes under way hold: bytes reserved before they ran and not yet charged or let go, so
   * calls made together are counted together (`guarded`).
   */
  readonly #held = {
    conversation: new Map<string, number>(),
    vault: 0,
    minute: new Map<string, number>(),
  };
  #changed: (() => void) | null = null;

  constructor(limits: WriteBudgetLimits = DEFAULT_WRITE_BUDGET, now: () => number = Date.now) {
    this.#limits = DEFAULT_WRITE_BUDGET;
    this.limits = limits;
    this.#now = now;
  }

  /**
   * The limits now.
   */
  get limits(): WriteBudgetLimits {
    return this.#limits;
  }

  /**
   * Changes the limits; one that is no whole count of bytes keeps the one before.
   */
  set limits(limits: WriteBudgetLimits) {
    this.#limits = Object.freeze({
      conversationBytes: isLimit(limits.conversationBytes)
        ? limits.conversationBytes
        : this.#limits.conversationBytes,
      vaultBytes: isLimit(limits.vaultBytes) ? limits.vaultBytes : this.#limits.vaultBytes,
      bytesPerMinute: isLimit(limits.bytesPerMinute)
        ? limits.bytesPerMinute
        : this.#limits.bytesPerMinute,
    });
  }

  /**
   * Calls `listener` after each charge, so the ledger can be kept; none when `null`.
   */
  onCharged(listener: (() => void) | null): void {
    this.#changed = listener;
  }

  /**
   * Restores what `store` kept of `vault`'s ledger and keeps each charge from now on in it. A
   * store that fails loses only what it was to keep: the failure is logged and the budget runs on
   * in memory.
   */
  keepIn(store: WriteLedgerStore, vault: string | null): void {
    try {
      this.restore(store.read(vault));
    } catch (error) {
      loggedFallback(error, undefined, "agent");
    }
    this.#changed = () => {
      try {
        store.write(vault, this.snapshot());
      } catch (error) {
        loggedFallback(error, undefined, "agent");
      }
    };
  }

  /**
   * What the ledger keeps across a restart: the vault's total and the totals of the most recently
   * charged conversations.
   */
  snapshot(): WriteLedgerRecord {
    const kept = [...this.#conversations].slice(-MAX_KEPT_CONVERSATIONS);
    return { vault: this.#vault, conversations: kept.map(([id, bytes]) => [id, bytes] as const) };
  }

  /**
   * Takes back a kept ledger, read from outside as untrusted: a record of no form, or a count that
   * is no whole number of bytes, is passed over whole, so a damaged file never lowers what was
   * spent or raises it past what it held. Counts add to what is already charged.
   */
  restore(record: unknown): boolean {
    if (typeof record !== "object" || record === null) return false;
    const vault: unknown = Reflect.get(record, "vault");
    const conversations: unknown = Reflect.get(record, "conversations");
    if (!isLimit(Number(vault)) || typeof vault !== "number") return false;
    if (!Array.isArray(conversations) || conversations.length > MAX_KEPT_CONVERSATIONS) {
      return false;
    }
    const read: [string, number][] = [];
    for (const entry of conversations) {
      if (!Array.isArray(entry) || entry.length !== 2) return false;
      const [id, bytes] = entry;
      const sound = typeof id === "string" && id.length >= 1 && id.length <= MAX_CONVERSATION_ID;
      if (!sound || typeof bytes !== "number" || !isLimit(bytes)) return false;
      read.push([id, bytes]);
    }
    this.#vault += vault;
    for (const [id, bytes] of read) {
      this.#conversations.set(id, (this.#conversations.get(id) ?? 0) + bytes);
    }
    this.#trim();
    return true;
  }

  /**
   * What `spender` has spent: in its conversation, the vault's total and in the last minute.
   */
  spent(spender: WriteSpender): WriteSpent {
    return {
      conversation: this.#conversations.get(spender.conversation) ?? 0,
      vault: this.#vault,
      minute: this.#limits.bytesPerMinute - this.#minuteTokens(spender.key),
    };
  }

  /**
   * Why a write of about `bytes` by `spender` is refused, or null when it may go out.
   */
  refusal(spender: WriteSpender, bytes: number): WriteBudgetRefusal | null {
    // The conversation's share first, then the vault's total, then the key's minute.
    const size = Number.isFinite(bytes) && bytes > 0 ? Math.ceil(bytes) : 0;
    const limits = this.#limits;
    const conversation = (this.#conversations.get(spender.conversation) ?? 0) +
      (this.#held.conversation.get(spender.conversation) ?? 0);
    if (conversation + size > limits.conversationBytes) {
      return {
        limit: "conversation",
        message: `this conversation has added ${megabytes(conversation)} of its ${
          megabytes(limits.conversationBytes)
        } budget; start a new conversation or ask the person to raise it`,
      };
    }
    if (this.#vault + this.#held.vault + size > limits.vaultBytes) {
      return {
        limit: "vault",
        message: `agents have added ${megabytes(this.#vault)} to this vault, its budget of ${
          megabytes(limits.vaultBytes)
        } for all agents; ask the person to raise it`,
      };
    }
    const tokens = this.#minuteTokens(spender.key) - (this.#held.minute.get(spender.key) ?? 0);
    if (size <= tokens) return null;
    const perMs = limits.bytesPerMinute / 60_000;
    const wait = perMs > 0 ? Math.ceil((size - tokens) / perMs) : 60_000;
    return {
      limit: "minute",
      message: `this agent has added ${
        megabytes(limits.bytesPerMinute - tokens)
      } in the last minute, its rate of ${
        megabytes(limits.bytesPerMinute)
      } a minute; wait and send again`,
      retryAfter: Math.min(60_000, Math.max(1, wait)),
    };
  }

  /**
   * Runs `run`, a write of about `bytes` by `spender`, with its bytes held while it runs, so writes
   * made together are checked against the limits together and not each against the ledger as it
   * stood when they began (the hold is let go whichever way the write ends). Answers the refusal
   * when the write would pass a limit, nothing run; otherwise what `run` answered, with the write
   * charged `bytes`, or what `cost` says it added, when `charged` says it landed.
   */
  async guarded<T>(
    spender: WriteSpender,
    bytes: number,
    run: () => Promise<T>,
    charged: (answer: T) => boolean,
    cost: (answer: T) => number = () => bytes,
  ): Promise<{ readonly refusal: WriteBudgetRefusal } | { readonly answer: T }> {
    const refusal = this.refusal(spender, bytes);
    if (refusal !== null) return { refusal };
    const size = Number.isFinite(bytes) && bytes > 0 ? Math.ceil(bytes) : 0;
    this.#hold(spender, size);
    let answer: T;
    try {
      answer = await run();
    } finally {
      this.#hold(spender, -size);
    }
    if (charged(answer)) this.charge(spender, cost(answer));
    return { answer };
  }

  /**
   * Adds `size` (negative to let go) to what writes under way hold for `spender`.
   */
  #hold(spender: WriteSpender, size: number): void {
    const add = (held: Map<string, number>, key: string) => {
      const next = (held.get(key) ?? 0) + size;
      if (next <= 0) held.delete(key);
      else held.set(key, next);
    };
    add(this.#held.conversation, spender.conversation);
    add(this.#held.minute, spender.key);
    this.#held.vault = Math.max(0, this.#held.vault + size);
  }

  /**
   * Charges `bytes` that `spender`'s write added.
   */
  charge(spender: WriteSpender, bytes: number): void {
    const size = Number.isFinite(bytes) && bytes > 0 ? Math.ceil(bytes) : 0;
    if (size === 0) return;
    const conversation = (this.#conversations.get(spender.conversation) ?? 0) + size;
    // Charged last, so the least recently charged conversation is the first one let go.
    this.#conversations.delete(spender.conversation);
    this.#conversations.set(spender.conversation, conversation);
    this.#vault += size;
    const tokens = this.#minuteTokens(spender.key);
    this.#minutes.delete(spender.key);
    this.#minutes.set(spender.key, { tokens: tokens - size, at: this.#now() });
    this.#trim();
    this.#changed?.();
  }

  /**
   * The bytes `key` may still add this minute: a bucket that refills at the minute's rate.
   */
  #minuteTokens(key: string): number {
    const limit = this.#limits.bytesPerMinute;
    const held = this.#minutes.get(key);
    if (held === undefined) return limit;
    const elapsed = Math.max(0, this.#now() - held.at);
    return Math.min(limit, held.tokens + (elapsed * limit) / 60_000);
  }

  /**
   * Lets go of the least recently charged conversations and keys past `MAX_TRACKED_SPENDERS`.
   */
  #trim(): void {
    for (const tracked of [this.#conversations, this.#minutes]) {
      while (tracked.size > MAX_TRACKED_SPENDERS) {
        const oldest = tracked.keys().next().value;
        if (oldest === undefined) break;
        tracked.delete(oldest);
      }
    }
  }
}
