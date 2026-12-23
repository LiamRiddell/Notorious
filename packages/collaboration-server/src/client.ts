/**
 * @module
 * A client of the collaboration server: says hello, subscribes to boards and keeps a replica
 * of each by importing the changes the server sends. The canvas and the MCP gateway will
 * build on it; the simulation and the benchmark use it as their writers.
 */
import { InvalidOperationError } from "@notorious/validation/errors";
import { logFailure } from "@notorious/validation/errorReports";
import { Board, CrdtDocument, freeInTurn } from "@notorious/model";
import {
  applyLockChanges,
  type BlocksMessage,
  type BoardOperation,
  type Bring,
  COLLABORATION_PROTOCOL_VERSION,
  type CommandCall,
  type Cursor,
  cutToUnits,
  type DoneMessage,
  type EditLeasePhase,
  type Floating,
  type HistoryStep,
  type LockDetails,
  type LockKind,
  MAX_REFUSAL_MESSAGE,
  type Peer,
  type PresenceEntry,
  type PresenceTimer,
  readServerMessage,
  type RefusedMessage,
  type RelationshipQuery,
  type SelectedMessage,
  type ServerMessage,
  type SubscribedMessage,
  type TransactionStep,
  type Transport,
  type VoteState,
  type Writer,
  type WriterView,
} from "@notorious/protocol";
import { type GroupLink } from "@notorious/protocol/documentGroup";
import type { PointerGrant } from "@notorious/protocol/contentPointer";

/**
 * How long a request waits for the server's answer before it is answered with a refusal, so a
 * caller never waits forever on a server that stopped answering (#269).
 */
export const REPLY_DEADLINE_MS = 30_000;

/**
 * What a request still waiting is answered with when the connection ends without a word from
 * this end: the board's side of it went, as when its worker stopped (#1436).
 */
export const CONNECTION_ENDED = "the connection to the board ended before it answered";

/**
 * The answer to a request.
 */
export type Reply = DoneMessage | RefusedMessage;

interface Replica {
  readonly document: CrdtDocument;
  readonly board: Board;
  seq: number;
  locks: readonly LockDetails[];
  presence: readonly PresenceEntry[];
  vote: VoteState | null;
}

/**
 * One connection to the server.
 */
export class CollaborationClient {
  readonly #transport: Transport;
  readonly #pending = new Map<number, (message: ServerMessage) => void>();
  /**
   * The board each subscribe still waiting asked for, by request id: only an answer to one of
   * these builds a replica, and under the board that was asked for.
   */
  readonly #subscribing = new Map<number, string>();
  readonly #replicas = new Map<string, Replica>();
  readonly #listeners = new Set<(message: ServerMessage) => void>();
  readonly #earlyVotes = new Map<string, VoteState | null>();
  #nextId = 1;
  #peer: Peer | null = null;
  #closed = false;
  /**
   * Why the connection ended, which every request still waiting, and every one after, is told.
   */
  #endedBecause = CONNECTION_ENDED;
  readonly #deadlineMs: number;

  /**
   * A client on `transport`, whose requests each wait at most `deadlineMs` for their answer
   * (REPLY_DEADLINE_MS unless given; a deadline that is no positive number keeps it).
   */
  constructor(transport: Transport, deadlineMs: number = REPLY_DEADLINE_MS) {
    this.#transport = transport;
    this.#deadlineMs = Number.isFinite(deadlineMs) && deadlineMs > 0
      ? Math.min(deadlineMs, 2 ** 31 - 1)
      : REPLY_DEADLINE_MS;
    transport.onMessage((message) => {
      const read = readServerMessage(message);
      // A message this build cannot read means the server and this end no longer agree, so the
      // connection ends, and every request still waiting is answered rather than left hanging.
      if (read.ok) this.#receive(read.value);
      else transport.close();
    });
    transport.onClose(() => {
      this.#closed = true;
      const why = this.#endedBecause;
      for (const resolve of this.#pending.values()) resolve(notAnswered(null, why));
      this.#pending.clear();
      this.#subscribing.clear();
    });
  }

  /**
   * Who this client is, once welcomed.
   */
  get peer(): Peer | null {
    return this.#peer;
  }

  /**
   * Called with every message from the server, after the replica has taken it in.
   */
  listen(listener: (message: ServerMessage) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #receive(message: ServerMessage): void {
    // Broadcasts update the board's replica; every other message answers a request, and
    // settles the promise that request is waiting on. Listeners see every message either way.
    switch (message.type) {
      case "subscribed": {
        // The replica is built now, as the answer arrives, never later by the code waiting on it:
        // the link hands over every message that came in one run, so a change the server sent right
        // behind this answer reaches this end before that code runs, and one that found no replica
        // was dropped and left the replica short of it for good (#4096).
        this.#subscribed(message);
        break;
      }
      case "changes": {
        const replica = this.#replicas.get(message.board);
        if (replica !== undefined) {
          replica.document.import(message.update);
          replica.seq = message.seq;
        }
        break;
      }
      case "locks": {
        // Only what changed arrives; the replica keeps the whole table.
        const replica = this.#replicas.get(message.board);
        if (replica !== undefined) replica.locks = applyLockChanges(replica.locks, message);
        break;
      }
      case "presence": {
        const replica = this.#replicas.get(message.board);
        if (replica !== undefined) replica.presence = message.presence;
        break;
      }
      case "votes": {
        // A vote that comes before the board's replica exists waits for it.
        const replica = this.#replicas.get(message.board);
        if (replica !== undefined) replica.vote = message.vote;
        else this.#earlyVotes.set(message.board, message.vote);
        break;
      }
      default:
        this.#answer(message);
    }
    for (const listener of this.#listeners) listener(message);
  }

  /**
   * Builds the replica a `subscribed` answer carries, if it answers a subscribe still waiting, and
   * answers that request. A state this end cannot read answers the subscribe as a refusal, and a
   * failure that is more than a refusal is logged. An answer to a request that was no subscribe
   * builds nothing and answers that request as it is, and one to a request no longer waiting is
   * dropped.
   */
  #subscribed(message: SubscribedMessage): void {
    const board = this.#subscribing.get(message.id);
    if (board === undefined) {
      this.#answer(message);
      return;
    }
    try {
      this.#replicas.set(board, this.#replicaOf(board, message));
    } catch (error) {
      logFailure(error);
      this.#answer(notAnswered(message.id, "the board's state could not be read"));
      return;
    }
    this.#answer(message);
  }

  /**
   * Answers the request a message replies to, if one is still waiting for it.
   */
  #answer(message: ServerMessage): void {
    const id = "id" in message ? message.id : null;
    if (id === null) return;
    const resolve = this.#pending.get(id);
    this.#pending.delete(id);
    this.#subscribing.delete(id);
    resolve?.(message);
  }

  /**
   * The replica of `board` a `subscribed` answer builds: the board as the server sent it.
   */
  #replicaOf(board: string, reply: SubscribedMessage): Replica {
    const document = CrdtDocument.create();
    document.import(reply.state);
    const replica: Replica = {
      document,
      board: Board.open(document),
      seq: reply.seq,
      locks: reply.locks,
      presence: reply.presence,
      vote: this.#earlyVotes.get(board) ?? null,
    };
    this.#earlyVotes.delete(board);
    return replica;
  }

  /**
   * Sends a request and answers the server's reply, or a refusal when the connection closes or
   * the server does not answer within the deadline. A reply arriving after the deadline is
   * dropped.
   */
  #request(message: Record<string, unknown>): Promise<ServerMessage> {
    const id = this.#nextId++;
    if (this.#closed) return Promise.resolve(notAnswered(id, this.#endedBecause));
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        this.#subscribing.delete(id);
        resolve(notAnswered(id, "the server did not answer in time"));
      }, this.#deadlineMs);
      this.#pending.set(id, (reply) => {
        clearTimeout(timer);
        resolve(reply);
      });
      const board = message["board"];
      if (message["type"] === "subscribe" && typeof board === "string") {
        this.#subscribing.set(id, board);
      }
      this.#transport.send({ ...message, id });
    });
  }

  /**
   * Sends a request whose answer is done or refused; any other answer is refused as unexpected.
   */
  async #reply(message: Record<string, unknown>): Promise<Reply> {
    const reply = await this.#request(message);
    return reply.type === "done" || reply.type === "refused" ? reply : unexpected(reply);
  }

  /**
   * Introduces this client, and names the thread its changes belong to, if any.
   */
  async hello(
    writer: Writer,
    thread: string | null = null,
    grouped = false,
    holder?: string,
  ): Promise<Peer> {
    const reply = await this.#request({
      type: "hello",
      protocol: COLLABORATION_PROTOCOL_VERSION,
      writer,
      ...(thread === null ? {} : { thread }),
      ...(grouped ? { grouped } : {}),
      ...(holder === undefined ? {} : { holder }),
    });
    if (reply.type !== "welcome") {
      throw new InvalidOperationError({
        code: "board.refused",
        message: `hello refused: ${describe(reply)}`,
      });
    }
    this.#peer = reply.peer;
    return reply.peer;
  }

  /**
   * Subscribes to a board and builds a replica of it from the state the server sends.
   */
  async subscribe(board: string): Promise<Board> {
    const reply = await this.#request({ type: "subscribe", board });
    if (reply.type !== "subscribed") {
      throw new InvalidOperationError({
        code: "board.refused",
        message: `subscribe refused: ${describe(reply)}`,
      });
    }
    // Built as the answer arrived (`#receive`), so the changes that came behind it are in it.
    const replica = this.#replicas.get(board);
    if (replica === undefined) {
      throw new InvalidOperationError({
        code: "board.refused",
        message: "subscribe refused: the board's copy was let go before it was handed over",
      });
    }
    return replica.board;
  }

  /**
   * Sends edits as one change.
   */
  command(
    board: string,
    operations: readonly BoardOperation[],
    note: string | null = null,
  ): Promise<Reply> {
    return this.#reply({ type: "command", board, operations, note });
  }

  /**
   * Runs registered edit commands, in order, as one change; with `group`, as part of an edit
   * session whose text edits undo as one; with `plannedAt`, refused as `stale` when a block it
   * changes was changed after that change (ADR-0172); with `grants`, the assets the core vouches
   * this run may point at (ADR-0404 §2), which the server reads only from the person's session;
   * with `link`, as the index half of a command that wrote other documents first (ADR-0404 §5).
   */
  run(
    board: string,
    commands: readonly CommandCall[],
    note: string | null = null,
    group: string | null = null,
    plannedAt: number | null = null,
    grants: readonly PointerGrant[] = [],
    link: GroupLink | null = null,
  ): Promise<Reply> {
    const message = {
      type: "run",
      board,
      commands,
      note,
      ...(group === null ? {} : { group }),
      ...(plannedAt === null ? {} : { plannedAt }),
      ...(grants.length === 0 ? {} : { grants: grants.map((grant) => ({ ...grant })) }),
      ...(link === null ? {} : { link }),
    } as const;
    return this.#reply(message);
  }

  /**
   * Runs registered edit commands in run transaction `transaction` (ADR-0413): applied to its
   * working copy, seen only by its own reads until it is committed.
   */
  runIn(board: string, transaction: string, commands: readonly CommandCall[]): Promise<Reply> {
    return this.#reply({ type: "run", board, commands, note: null, transaction });
  }

  /**
   * Reads blocks from run transaction `transaction`'s working copy, its own writes included.
   */
  async readIn(
    board: string,
    transaction: string,
    blocks: readonly string[] | null,
  ): Promise<BlocksMessage | RefusedMessage> {
    const reply = await this.#request({ type: "read", board, blocks, transaction });
    return reply.type === "blocks" || reply.type === "refused" ? reply : unexpected(reply);
  }

  /**
   * Commits run transaction `transaction` as one change with `note`, answers the difference it
   * would make, or drops it.
   */
  transaction(
    board: string,
    transaction: string,
    step: TransactionStep,
    note: string | null = null,
  ): Promise<Reply> {
    return this.#reply({ type: "transaction", board, transaction, step, note });
  }

  /**
   * Undoes this writer's last change on a board, or makes its last undone one again.
   */
  history(board: string, step: HistoryStep): Promise<Reply> {
    return this.#reply({ type: "history", board, step });
  }

  /**
   * Locks blocks, all or none.
   */
  lock(board: string, blocks: readonly string[], kind: LockKind = "held"): Promise<Reply> {
    return this.#reply({ type: "lock", board, blocks, kind });
  }

  unlock(board: string, blocks: readonly string[]): Promise<Reply> {
    return this.#reply({ type: "unlock", board, blocks });
  }

  /**
   * Begins editing a block, or renews the lock if already begun, or ends the edit (ADR-0187).
   */
  edit(board: string, block: string, phase: EditLeasePhase): Promise<Reply> {
    return this.#reply({ type: "edit", board, block, phase });
  }

  breakLocks(board: string, blocks: readonly string[]): Promise<Reply> {
    return this.#reply({ type: "break", board, blocks });
  }

  async read(
    board: string,
    blocks: readonly string[] | null,
    contents = false,
    comments = false,
    relationships?: RelationshipQuery,
  ): Promise<BlocksMessage | RefusedMessage> {
    const reply = await this.#request({
      type: "read",
      board,
      blocks,
      ...(contents ? { contents } : {}),
      ...(comments ? { comments } : {}),
      // The relationships of the part of the board the query names (ADR-0320).
      ...(relationships === undefined ? {} : { relationships }),
    });
    return reply.type === "blocks" || reply.type === "refused" ? reply : unexpected(reply);
  }

  /**
   * Runs a selection command on this writer's own selection (ADR-0101), which goes out as its
   * presence.
   */
  async select(
    board: string,
    command: string,
    input: unknown,
  ): Promise<SelectedMessage | RefusedMessage> {
    const reply = await this.#request({ type: "select", board, command, input });
    return reply.type === "selected" || reply.type === "refused" ? reply : unexpected(reply);
  }

  renew(): Promise<Reply> {
    return this.#reply({ type: "renew" });
  }

  unsubscribe(board: string): Promise<Reply> {
    this.release(board);
    return this.#reply({ type: "unsubscribe", board });
  }

  /**
   * Lets go of this client's copy of `board` now, queued to be freed one to a task (#1533), without
   * telling the server: for a short-lived connection that is about to close, whose copy `close`
   * alone would leave to the runtime's own collection.
   */
  release(board: string): void {
    const replica = this.#replicas.get(board);
    this.#replicas.delete(board);
    if (replica !== undefined) freeInTurn(replica.board);
  }

  /**
   * Where this writer points, what it has selected, for a writer with a screen the part of the
   * board on it (#152), and how many times it has asked everyone to come to it (#151). No reply.
   */
  presence(
    board: string,
    cursor: Cursor | null,
    selection: readonly string[],
    view?: WriterView,
    summon?: number,
    bring?: Bring,
    follows?: string,
    chat?: string,
    floating?: Floating,
    timer?: PresenceTimer,
  ): void {
    this.#transport.send({
      type: "presence",
      board,
      cursor,
      selection,
      ...(view === undefined ? {} : { view }),
      ...(summon === undefined ? {} : { summon }),
      ...(bring === undefined ? {} : { bring }),
      ...(follows === undefined ? {} : { follows }),
      ...(chat === undefined ? {} : { chat }),
      ...(floating === undefined ? {} : { floating }),
      ...(timer === undefined ? {} : { timer }),
    });
  }

  /**
   * This client's replica of a board.
   */
  replica(board: string): Board | undefined {
    return this.#replicas.get(board)?.board;
  }

  /**
   * The last change this client's replica of a board includes.
   */
  seq(board: string): number {
    return this.#replicas.get(board)?.seq ?? -1;
  }

  /**
   * The locks on a board, as last sent.
   */
  locks(board: string): readonly LockDetails[] {
    return this.#replicas.get(board)?.locks ?? [];
  }

  /**
   * Who is on a board, as last sent.
   */
  presenceOf(board: string): readonly PresenceEntry[] {
    return this.#replicas.get(board)?.presence ?? [];
  }

  /**
   * The board's open dot vote as last sent to this writer (#1010), or null.
   */
  voteOf(board: string): VoteState | null {
    return this.#replicas.get(board)?.vote ?? null;
  }

  /**
   * Ends the connection. Every request still waiting, and every one made after, is refused as
   * `not_ready` with `why`: that the connection was closed unless given, or what closed it, such
   * as the board's worker starting again (#1436).
   */
  close(why = "the connection was closed"): void {
    if (!this.#closed) this.#endedBecause = cutToUnits(why, MAX_REFUSAL_MESSAGE);
    this.#transport.close();
  }
}

function describe(message: ServerMessage): string {
  return message.type === "refused" ? `${message.code}: ${message.message}` : message.type;
}

/**
 * A refusal standing in for an answer of the wrong kind, such as blocks where done was due.
 */
/**
 * The refusal a request is answered with when the server's answer never comes.
 */
function notAnswered(id: number | null, message: string): RefusedMessage {
  return { type: "refused", id, code: "not_ready", message, locks: [], retryAfter: null };
}

function unexpected(reply: ServerMessage): RefusedMessage {
  return {
    type: "refused",
    id: "id" in reply ? reply.id : null,
    code: "invalid",
    message: `the server answered with ${reply.type}`,
    locks: [],
    retryAfter: null,
  };
}
