/**
 * @module
 *
 * The board actor's fields and its constructor, with no behavior of its own.
 */
import { type CommandRegistry, createRegistry } from "@notorious/commands";
import type { Board } from "@notorious/model";
import {
  type ActivityChange,
  type Commit,
  type ConnectionEvent,
  type ConnectionsBatch,
} from "@notorious/protocol";
import { RunTransactions } from "./boardTransaction.ts";
import { BoardRelationships } from "./boardRelationships.ts";
import { BlockWriters } from "./blockWriters.ts";
import { type OpenStep } from "./commitMessage.ts";
import type { Lacked } from "./lackedChanges.ts";
import { LockTable } from "./locks.ts";
import { type PendingMention } from "./mentions.ts";
import { VoteTable } from "./voteTable.ts";
import { TextLog } from "./textLog.ts";
import { type ActorClock, REAL_CLOCK } from "./actorClock.ts";
import { type ActorOptions, NO_RUN, type Persist, type RunContext } from "./actorOptions.ts";
import { BATCH_MS, type Member } from "./actorTypes.ts";

/**
 * Every command in Notorious, built when the first actor without a registry of its own needs it.
 */
let defaultRegistry: CommandRegistry | undefined;

/**
 * The board actor's fields and its constructor, with no behavior of its own.
 */
export abstract class BoardActorState {
  protected abstract scheduleReadAhead(): void;

  readonly id: string;

  readonly board: Board;

  protected readonly internalLocks: LockTable;

  /**
   * The run under way's grants and group link (ADR-0404 §2, §5); none outside a run.
   */
  protected internalRun: RunContext = NO_RUN;

  protected readonly members = new Map<string, Member>();

  /**
   * Each writer's open run transaction (ADR-0413).
   */
  protected readonly transactions = new RunTransactions();

  /**
   * Mentions of agents in the comments of the changes not yet sent, told with the batch (ADR-0192).
   */
  protected mentions: Array<{ readonly writer: string; readonly mention: PendingMention }> = [];

  protected readonly clock: ActorClock;

  protected readonly persist: Persist | undefined;

  /**
   * The latest batch handed to the vault and not yet kept there, or null when every one is: a
   * writer's done waits for it (ADR-0317).
   */
  protected unkept: Promise<void> | null = null;

  protected readonly activity: ((changes: readonly ActivityChange[]) => void) | undefined;

  protected readonly connections: ((batch: ConnectionsBatch) => void) | undefined;

  protected readonly batchMs: number;

  protected readonly registry: CommandRegistry;

  /**
   * The board's relationship index, made at the first read that asks for relationships.
   */
  protected readonly relationships: BoardRelationships;

  protected internalSeq = 0;

  /**
   * What the vault worker handed over and the board has not taken in yet, the oldest first (#4342).
   */
  protected readonly lacked: Lacked[] = [];

  /**
   * The change a plugin's step last ran at: an undo planned before it is refused (#1717).
   */
  protected steppedAt = 0;

  /**
   * The text edits of recent changes, which an undo's text edits are moved past (#475).
   */
  protected readonly textLog = new TextLog();

  /**
   * Who last changed each block, which an undo someone got in the way of names (#196).
   */
  protected readonly writers = new BlockWriters();

  /**
   * The edit session whose changes still merge into one step of the history, if any (#342).
   */
  protected openStep: OpenStep | null = null;

  /**
   * The board's open dot vote (#1010, ADR-0243): live only, never in the document, so each writer
   * is sent just its own dots.
   */
  protected readonly votes = new VoteTable();

  /**
   * The writers last sent an open vote, so one that ends is told once and a writer never told of a
   * vote is not told that none is open.
   */
  protected readonly voteShown = new Set<string>();

  protected flushed: Uint8Array;

  /**
   * The version last handed to the vault.
   */
  protected persisted: Uint8Array;

  protected commits: Commit[] = [];

  /**
   * The changes committed since the last batch, for the activity stream.
   */
  protected changes: ActivityChange[] = [];

  /**
   * The connector events since the last batch, at most one batch's worth kept, and how many more
   * there were (#531).
   */
  protected connectionEvents: ConnectionEvent[] = [];

  protected connectionsOmitted = 0;

  protected presenceChanged = false;

  protected cancelFlush: (() => void) | null = null;

  /**
   * Cancels the slice of reading ahead that waits to run, or null when none does.
   */
  protected cancelReadAhead: (() => void) | null = null;

  protected closed = false;

  protected lastFlush = Number.NEGATIVE_INFINITY;

  constructor(id: string, board: Board, options: ActorOptions = {}) {
    this.id = id;
    this.board = board;
    this.internalLocks = new LockTable(board);
    this.clock = options.clock ?? REAL_CLOCK;
    this.persist = options.persist;
    this.activity = options.activity;
    this.connections = options.connections;
    this.batchMs = options.batchMs ?? BATCH_MS;
    this.registry = options.registry ?? (defaultRegistry ??= createRegistry());
    this.relationships = new BoardRelationships(id, board, this.clock, options.relationships);
    board.document.commit();
    this.flushed = board.document.version();
    this.persisted = this.flushed;
    this.scheduleReadAhead();
  }
}
