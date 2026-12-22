/**
 * @module
 * One run is one change (ADR-0413 decisions 7 and 8): a script writes through a `RunTransaction`,
 * every edit on the transaction's working copy so the script reads its own writes, and the run is
 * committed as one change and one undo step, all or nothing. A script that throws, is canceled or
 * reaches a limit drops the transaction and applies nothing; a preview runs the same transaction,
 * answers the difference and drops it.
 *
 * The interface is ours and small, so the gateway builds it on today's board actor and 0.20.0's
 * document actors replace its inside, not its callers. The key, the session and the scope stay
 * inside the transaction the gateway makes; this module sees only its bindings and its answers.
 */
import { logFailure } from "@notorious/validation/errorReports";
import type { IsolateLoader, RunOptions } from "./loader.ts";
import type { Bindings, RunResult } from "./runTypes.ts";

/**
 * A refusal a transaction answers: the code a tool result would carry (`not_allowed`, `stale`,
 * `locked` and the rest) and a plain message for the agent.
 */
export interface TransactionRefusal {
  readonly code: string;
  readonly message: string;
}

/**
 * A transaction's answer: its value, or why it was refused.
 */
export type TransactionAnswer<Value> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly error: TransactionRefusal };

/**
 * The change a committed run made: the board it wrote, its change number, and the top-level
 * blocks it added.
 */
export interface RunChange {
  readonly board: string;
  readonly seq: number;
  readonly created: readonly string[];
}

/**
 * What a run would change if it were committed: the board it writes, or null for a run that
 * wrote nothing, the blocks it adds, changes and removes by id, and how many edits it holds.
 */
export interface RunDifference {
  readonly board: string | null;
  readonly added: readonly string[];
  readonly changed: readonly string[];
  readonly removed: readonly string[];
  readonly edits: number;
}

/**
 * The difference of a run that wrote nothing.
 */
export const NO_DIFFERENCE: RunDifference = Object.freeze({
  board: null,
  added: Object.freeze([]),
  changed: Object.freeze([]),
  removed: Object.freeze([]),
  edits: 0,
});

/**
 * One run's transaction on the one board it writes. Its bindings are the script's only way out:
 * every write lands on the working copy and every read of the written board is answered from it.
 * Scope is checked at every binding call and again at commit.
 */
export interface RunTransaction {
  readonly bindings: Bindings;
  /**
   * Applies every edit as one change with `note`, or refuses the whole run; null for a run that
   * wrote nothing. The transaction is over either way.
   */
  commit(note: string | null): Promise<TransactionAnswer<RunChange | null>>;
  /**
   * What committing now would change; the transaction stays open.
   */
  preview(): Promise<TransactionAnswer<RunDifference>>;
  /**
   * Forgets every edit. Never throws, and dropping twice is nothing.
   */
  drop(): Promise<void>;
}

/**
 * What a run through a transaction answers: the script's own result, whether its edits were
 * applied, the change it made, the difference of a preview, or why the commit was refused.
 */
export interface TransactedRun {
  readonly result: RunResult;
  /**
   * True when the script ended well and its edits were committed, or previewed.
   */
  readonly ok: boolean;
  readonly change: RunChange | null;
  readonly difference?: RunDifference;
  readonly refused?: TransactionRefusal;
}

/**
 * How a run through a transaction is made: the loader's options, whether it is a preview, and
 * the note its change carries.
 */
export interface TransactedOptions extends RunOptions {
  readonly preview?: boolean;
  readonly note?: string | null;
}

/**
 * Drops a transaction, logging a fault in one that should never throw.
 */
async function dropped(transaction: RunTransaction): Promise<void> {
  await transaction.drop().catch((error: unknown) => logFailure(error));
}

/**
 * A transaction's answer, or a refusal when it threw: a fault, logged, and told to the agent as
 * nothing applied.
 */
async function answered<Value>(
  asked: () => Promise<TransactionAnswer<Value>>,
): Promise<TransactionAnswer<Value>> {
  try {
    return await asked();
  } catch (error) {
    logFailure(error);
    return {
      ok: false,
      error: { code: "invalid", message: "the run could not be applied; nothing was" },
    };
  }
}

/**
 * Runs `script` through `transaction`: committed as one change when it ends well, answered as
 * its difference and dropped for a preview, and dropped with nothing applied when it throws, is
 * canceled or reaches a limit. Never throws.
 */
export async function runInTransaction(
  loader: IsolateLoader,
  script: string,
  transaction: RunTransaction,
  options: TransactedOptions = {},
): Promise<TransactedRun> {
  const result = await loader.run(script, transaction.bindings, options);
  if (!result.ok || options.signal?.aborted === true) {
    await dropped(transaction);
    return { result, ok: false, change: null };
  }
  if (options.preview === true) {
    const answer = await answered(() => transaction.preview());
    await dropped(transaction);
    return answer.ok
      ? { result, ok: true, change: null, difference: answer.value }
      : { result, ok: false, change: null, refused: answer.error };
  }
  const committed = await answered(() => transaction.commit(options.note ?? null));
  if (!committed.ok) await dropped(transaction);
  return committed.ok
    ? { result, ok: true, change: committed.value }
    : { result, ok: false, change: null, refused: committed.error };
}
