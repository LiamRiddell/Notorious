/**
 * @module
 * A run transaction on one board (ADR-0413, protocol 57): what a Code Mode run writes before it
 * is committed. It is the inside of the `RunTransaction` a run writes through, kept apart from the
 * actor so 0.20.0's document actors can replace it without touching the run's callers.
 *
 * A transaction is opened by the first `run` or `read` that names it. Reads before its first
 * write are answered from the board itself; its first write forks the board's document into a
 * working copy, and from then on every edit lands on that copy and every read is answered from
 * it, so a script reads its own writes and nobody else sees them. The edits are kept in order;
 * committing applies all of them to the board as one change, which is one undo step, or refuses
 * the whole run. Dropping it, or the writer leaving, forgets the copy.
 */
import type { CommandRegistry, PlanPlace } from "@notorious/commands";
import { Board, RelationshipKeeper } from "@notorious/model";
import {
  type BoardOperation,
  type CommandCall,
  type Difference,
  type LockDetails,
  MAX_READ_BLOCKS,
  MAX_RUN_OPERATIONS,
  type Peer,
  type RelationshipQuery,
  type RelationshipSection,
} from "@notorious/protocol";
import { shareKindFloors } from "./kindGate.ts";
import type { LockTable } from "./locks.ts";
import { addedBlocks, OperationError } from "./operationBlocks.ts";
import { applyOperations, blocksNamed } from "./applyOperations.ts";
import { touchedBlocks } from "./touchedBlocks.ts";
import { planRun } from "./run.ts";

/**
 * No change numbers: a run transaction's commit is in the way of every change after it opened,
 * whoever made it.
 */
export const NO_SEQS: ReadonlySet<number> = new Set();

/**
 * How long a transaction no request has named is kept before it is dropped: twice a run's wall
 * time (30 s), so a gateway that stopped without dropping its run never holds a copy for long.
 */
export const TRANSACTION_IDLE_MS = 60_000;

/**
 * The most bytes a run may add to its working copy: 32 MB of what the copy's history grew by, which
 * counts what a command made (a duplicate, a paste) and not only the message that asked for it.
 */
export const MAX_RUN_BYTES = 32 * 1024 * 1024;

/**
 * How many applies pass between two measures of the copy's growth: measuring costs the size of
 * what the copy added, so a run is looked at every few calls and not at each.
 */
export const GROWTH_CHECK_EVERY = 16;

/**
 * What a run is told once it grew past MAX_RUN_BYTES.
 */
export const RUN_GREW_TOO_BIG =
  "this run has added more than one run may; do the rest in another run";

/**
 * How many ended transaction ids the actor remembers for each writer.
 */
export const MAX_ENDED_IDS = 16;

/**
 * What applying calls to a working copy needs from the actor: the commands, the place they are
 * planned in, the board's locks and the time.
 */
export interface TransactionRun {
  readonly registry: CommandRegistry;
  readonly place: PlanPlace;
  readonly locks: LockTable;
  readonly now: number;
}

/**
 * The locks another writer holds in the way of a run's calls: the first, and all of them.
 */
export interface Blocked {
  readonly first: LockDetails;
  readonly blocking: readonly LockDetails[];
}

/**
 * One writer's open run transaction on one board.
 */
export class BoardTransaction {
  readonly id: string;
  /**
   * The board's change counter when the transaction opened: a block another writer changed
   * after it refuses the commit as `stale`.
   */
  readonly base: number;
  #usedAt: number;
  #fork: Board | null = null;
  /**
   * The copy's version when it was forked, which its growth is measured from.
   */
  #forkVersion: Uint8Array | null = null;
  #applies = 0;
  #overgrown = false;
  #relationships: RelationshipKeeper | null = null;
  readonly #operations: BoardOperation[] = [];

  /**
   * A transaction named `id`, opened at change `base` at time `now`.
   */
  constructor(id: string, base: number, now: number) {
    this.id = id;
    this.base = base;
    this.#usedAt = now;
  }

  /**
   * The edits it holds, in the order the run made them.
   */
  get operations(): readonly BoardOperation[] {
    return this.#operations;
  }

  /**
   * Whether no request has named it since `idleMs` before `now`.
   */
  idle(now: number, idleMs = TRANSACTION_IDLE_MS): boolean {
    return now - this.#usedAt >= idleMs;
  }

  /**
   * Notes that a request named it at `now`.
   */
  used(now: number): void {
    this.#usedAt = now;
  }

  /**
   * The board a read is answered from: the working copy once the run has written, the board
   * itself before.
   */
  readable(board: Board): Board {
    return this.#fork ?? board;
  }

  /**
   * The working copy edits land on, forked from `board` at its first write. Throws an
   * OperationError when the board's document cannot be forked.
   */
  writable(board: Board): Board {
    if (this.#fork !== null) return this.#fork;
    board.document.commit();
    const copy = board.document.at(board.document.version());
    if (copy === null) {
      throw new OperationError(
        "invalid",
        "the board could not be copied for the run; run it again",
      );
    }
    this.#fork = Board.open(copy);
    this.#forkVersion = this.#fork.document.version();
    // The copy is gated by the board's vault floors, so a run is refused at the edit, not the end.
    shareKindFloors(board, this.#fork);
    return this.#fork;
  }

  /**
   * Plans `calls` by `writer` on the working copy and applies them there, answering their edits;
   * or the locks in the way on `board`. Throws an OperationError for a call the copy refuses, and
   * for a run past MAX_RUN_OPERATIONS edits; the copy stays as it was either way.
   */
  apply(
    board: Board,
    calls: readonly CommandCall[],
    writer: Peer,
    run: TransactionRun,
  ): BoardOperation[] | Blocked {
    if (this.#overgrown) throw new OperationError("too_large", RUN_GREW_TOO_BIG);
    const working = this.writable(board);
    const operations = working.indexed(() => planRun(run.registry, working, calls, run.place));
    if (this.#operations.length + operations.length > MAX_RUN_OPERATIONS) {
      throw new OperationError("too_large", `a run makes at most ${MAX_RUN_OPERATIONS} edits`);
    }
    // The board's locks hold for the copy: a block another writer holds is not the run's.
    run.locks.expire(run.now);
    const blocking = run.locks.blocking(writer.session, touchedBlocks(working, operations));
    const [first] = blocking;
    if (first !== undefined) return { first, blocking };
    const author = { kind: writer.kind, name: writer.name, now: run.now };
    applyOperations(working, operations, "run transaction", author);
    this.#operations.push(...operations);
    this.#measureGrowth(working);
    // The relationships read so far were of the copy before these edits.
    this.#relationships = null;
    return operations;
  }

  /**
   * Why the run can go no further, when it grew its copy past MAX_RUN_BYTES: it applies no more
   * and cannot commit. Null while it is within the limit.
   */
  get tooBig(): string | null {
    return this.#overgrown ? RUN_GREW_TOO_BIG : null;
  }

  /**
   * Measures what the copy has added since it was forked, every GROWTH_CHECK_EVERY applies.
   */
  #measureGrowth(working: Board): void {
    this.#applies += 1;
    if (this.#applies % GROWTH_CHECK_EVERY !== 0 || this.#forkVersion === null) return;
    if (working.document.exportSince(this.#forkVersion).byteLength > MAX_RUN_BYTES) {
      this.#overgrown = true;
    }
  }

  /**
   * The relationships of the part of the working copy `query` names, read from an index of the
   * copy made at the first such read after a write (ADR-0320).
   */
  relationships(board: string, query: RelationshipQuery): RelationshipSection | null {
    if (this.#fork === null) return null;
    this.#relationships ??= new RelationshipKeeper(board, this.#fork, null);
    return this.#relationships.read(query);
  }

  /**
   * What committing it now would change on `board`: the blocks it adds, the blocks it changes
   * that are there now and stay, and the blocks it removes, at most MAX_READ_BLOCKS of each.
   */
  difference(board: Board): Difference {
    const added: string[] = [];
    const changed: string[] = [];
    const removed: string[] = [];
    const working = this.readable(board);
    const named = new Set([...blocksNamed(this.#operations), ...addedBlocks(this.#operations)]);
    for (const block of named) {
      const before = board.hasBlock(block);
      const after = working.hasBlock(block);
      const list = before && after ? changed : after ? added : before ? removed : null;
      if (list !== null && list.length < MAX_READ_BLOCKS) list.push(block);
    }
    // A removed frame takes what it holds: those are removed too, though no edit names them.
    const listed = new Set(removed);
    for (const block of board.descendantsOf(removed)) {
      if (listed.has(block) || working.hasBlock(block) || removed.length >= MAX_READ_BLOCKS) {
        continue;
      }
      listed.add(block);
      removed.push(block);
    }
    return { added, changed, removed, edits: this.#operations.length };
  }
}

/**
 * Every writer's open run transaction on one board, by session: at most one a writer.
 */
export class RunTransactions {
  readonly #open = new Map<string, BoardTransaction>();
  /**
   * The ids of each writer's last ended transactions, so a call that arrives after its run ended
   * is refused, never opening a new transaction for the old id (security review M3).
   */
  readonly #ended = new Map<string, string[]>();

  /**
   * The writer's transaction named `name`, opened at change `base` when it holds none; null when
   * it holds another.
   */
  of(session: string, name: string, base: number, now: number): BoardTransaction | null {
    if (this.#ended.get(session)?.includes(name) === true) return null;
    const open = this.#open.get(session);
    if (open === undefined) {
      const made = new BoardTransaction(name, base, now);
      this.#open.set(session, made);
      return made;
    }
    if (open.id !== name) return null;
    open.used(now);
    return open;
  }

  /**
   * The writer's transaction when it is the one named `name`.
   */
  named(session: string, name: string): BoardTransaction | undefined {
    const open = this.#open.get(session);
    return open?.id === name ? open : undefined;
  }

  /**
   * Forgets the writer's transaction, or every one for null, remembering the id of one that ended.
   * A writer that `left` has nothing more to refuse, so its ended ids go too.
   */
  end(session: string | null, left = false): void {
    if (session === null) {
      this.#open.clear();
      this.#ended.clear();
      return;
    }
    this.#remember(session, this.#open.get(session));
    this.#open.delete(session);
    if (left) this.#ended.delete(session);
  }

  /**
   * Keeps the id of `open`, which ended, among the writer's last MAX_ENDED_IDS.
   */
  #remember(session: string, open: BoardTransaction | undefined): void {
    if (open === undefined) return;
    const ended = this.#ended.get(session) ?? [];
    ended.push(open.id);
    if (ended.length > MAX_ENDED_IDS) ended.shift();
    this.#ended.set(session, ended);
  }

  /**
   * Forgets every transaction no request has named for TRANSACTION_IDLE_MS.
   */
  sweep(now: number): void {
    for (const [session, open] of this.#open) {
      if (!open.idle(now)) continue;
      this.#remember(session, open);
      this.#open.delete(session);
    }
  }
}
