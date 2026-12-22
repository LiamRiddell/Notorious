/**
 * @module
 * The collaboration server: the open boards' actors, and one session per connection. Every
 * message a client sends is read through the protocol's validators before anything acts on
 * it; a session must say hello before anything else and subscribe to a board before acting
 * on it. Closing a connection releases its locks and presence on every board.
 */
import { InvalidOperationError, toNotoriousError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";
import type { CommandRegistry } from "@notorious/commands";
import type { Board, PluginMigrationOptions } from "@notorious/model";
import {
  type ActivityChange,
  type ClientMessage,
  clientMessageId,
  type ConnectionsBatch,
  type Lane,
  LaneQueue,
  parseClientMessage,
  type Peer,
  refusal,
  type ServerMessage,
  type Transport,
} from "@notorious/protocol";
import { BoardActor } from "./boardActor.ts";
import { type Persist } from "./actorOptions.ts";
import { type ActorClock, REAL_CLOCK } from "./actorClock.ts";
import type { RelationshipStore } from "./boardRelationships.ts";
import { leftReports, migrateOpenBoard, type PluginLeftReport } from "./pluginMigrations.ts";
import { markOutdated, useKindPlugins } from "./kindGate.ts";

/**
 * How often each actor does its housekeeping (lock expiry and agent leases).
 */
export const TICK_MS = 1_000;
/**
 * The most connections one server holds; more are refused.
 */
export const MAX_SESSIONS = 1_000;

/**
 * What a server needs besides its boards.
 */
export interface ServerOptions {
  readonly clock?: ActorClock;
  readonly batchMs?: number;
  /**
   * The commands a `run` may name; every command in Notorious unless given.
   */
  readonly registry?: CommandRegistry;
  /**
   * How the server comes back to its queued messages: on the next turn of the event loop
   * unless given, so messages waiting on the ports join the queue first and the person's go
   * ahead of agents'. Tests pass one that runs at once.
   */
  readonly scheduleWork?: (run: () => void) => void;
}

/**
 * Runs `run` on the next turn of the event loop, after the messages already waiting on the
 * ports. A message to itself does it without a timer, whose resolution on Windows (about 15 ms)
 * would show in every write.
 */
export function nextTurn(run: () => void): void {
  const channel = new MessageChannel();
  channel.port1.onmessage = () => {
    channel.port1.close();
    channel.port2.close();
    run();
  };
  channel.port2.postMessage(null);
}

/**
 * The most queued messages handled before the server lets new ones in.
 */
export const DRAIN_BATCH = 64;

/**
 * The longest the server handles queued messages before it lets new ones in.
 */
export const DRAIN_MS = 4;

/**
 * The most messages one connection may have waiting; past it, each further message is refused
 * as `rate_limited` until the server catches up (#269).
 */
export const MAX_QUEUED_PER_CONNECTION = 1_000;

/**
 * How long a connection told it has too many messages waiting is asked to wait, in ms.
 */
export const QUEUE_FULL_RETRY_MS = 100;

/**
 * What a writer is told when the server fails on its message in a way it did not foresee: no
 * internal name reaches the writer, and the server keeps answering.
 */
export const UNHANDLED_MESSAGE = "the server could not handle this message";

/**
 * The local collaboration server.
 */
export class CollaborationServer {
  readonly #boards = new Map<string, BoardActor>();
  readonly #sessions = new Map<string, Session>();
  readonly #clock: ActorClock;
  readonly #batchMs: number | undefined;
  readonly #registry: CommandRegistry | undefined;
  #nextSession = 1;
  #cancelTick: (() => void) | null = null;
  /**
   * Messages waiting to be handled, in lanes: the person's first, then agents'.
   */
  readonly #work = new LaneQueue<() => void>();
  readonly #scheduleWork: (run: () => void) => void;
  #draining = false;

  constructor(options: ServerOptions = {}) {
    this.#clock = options.clock ?? REAL_CLOCK;
    this.#batchMs = options.batchMs;
    this.#registry = options.registry;
    this.#scheduleWork = options.scheduleWork ?? nextTurn;
  }

  /**
   * Queues a message from a connection in its writer's lane, and comes back to the queue. A
   * connection with MAX_QUEUED_PER_CONNECTION messages waiting, or a full lane, has the message
   * refused as `rate_limited` instead, so one flooding writer cannot hold the server's memory.
   */
  #enqueue(session: Session, message: unknown): void {
    const task = () => {
      session.queued -= 1;
      session.receive(message);
    };
    if (session.queued >= MAX_QUEUED_PER_CONNECTION || !this.#work.push(session.lane, task)) {
      const why = "too many messages are waiting from this connection; send again shortly";
      session.transport.send(
        refusal(clientMessageId(message), "rate_limited", why, [], QUEUE_FULL_RETRY_MS),
      );
      return;
    }
    session.queued += 1;
    if (this.#draining) return;
    this.#draining = true;
    this.#scheduleWork(() => this.#drain());
  }

  /**
   * Handles queued messages, highest lane first, for at most DRAIN_BATCH messages or DRAIN_MS,
   * then lets new messages in before going on.
   */
  #drain(): void {
    const started = performance.now();
    let handled = 0;
    for (let task = this.#work.shift(); task !== undefined; task = this.#work.shift()) {
      task();
      handled += 1;
      if (handled >= DRAIN_BATCH || performance.now() - started >= DRAIN_MS) break;
    }
    this.#draining = false;
    if (this.#work.size() > 0) {
      this.#draining = true;
      this.#scheduleWork(() => this.#drain());
    }
  }

  /**
   * Opens a board for collaboration. Each batch of its changes goes to `persist`, and the
   * changes it committed, with who made them, to `activity`.
   */
  openBoard(
    id: string,
    board: Board,
    persist?: Persist,
    activity?: (changes: readonly ActivityChange[]) => void,
    connections?: (batch: ConnectionsBatch) => void,
    relationships?: RelationshipStore,
  ): BoardActor {
    if (this.#boards.has(id)) {
      throw new InvalidOperationError({
        code: "board.open",
        message: `board ${id} is already open`,
        context: { board: id.slice(0, 64) },
      });
    }
    const actor = new BoardActor(id, board, {
      clock: this.#clock,
      ...(persist === undefined ? {} : { persist }),
      ...(activity === undefined ? {} : { activity }),
      ...(connections === undefined ? {} : { connections }),
      ...(relationships === undefined ? {} : { relationships }),
      ...(this.#batchMs === undefined ? {} : { batchMs: this.#batchMs }),
      ...(this.#registry === undefined ? {} : { registry: this.#registry }),
    });
    this.#boards.set(id, actor);
    this.#startTicking();
    return actor;
  }

  /**
   * Runs the plugins' own migrations on every open board for the plugins in `enabled` (#1562),
   * each as a change of its own that every member hears; a plugin left out is never migrated.
   * Answers each plugin a board left as it was (#1572), with the board, for the person to be told.
   */
  migratePlugins(
    enabled: ReadonlySet<string>,
    options: PluginMigrationOptions = {},
  ): PluginLeftReport[] {
    // The kinds of the plugins that are off take only a move, a lock, a key, a frame or a deletion.
    useKindPlugins(enabled);
    const left: PluginLeftReport[] = [];
    for (const actor of this.#boards.values()) {
      const result = migrateOpenBoard(actor, enabled, options);
      markOutdated(
        result.left.filter((each) => each.reason === "newer").map((each) => each.plugin),
      );
      left.push(...leftReports(actor.id, result.left));
    }
    return left;
  }

  /**
   * Closes a board: its last changes go out, and every writer on it is let go.
   */
  closeBoard(id: string): boolean {
    const actor = this.#boards.get(id);
    if (actor === undefined) return false;
    actor.close();
    this.#boards.delete(id);
    return true;
  }

  /**
   * The actor for an open board.
   */
  board(id: string): BoardActor | undefined {
    return this.#boards.get(id);
  }

  #startTicking(): void {
    if (this.#cancelTick !== null) return;
    const tick = () => {
      for (const actor of this.#boards.values()) actor.tick();
      this.#cancelTick = this.#clock.schedule(tick, TICK_MS);
    };
    this.#cancelTick = this.#clock.schedule(tick, TICK_MS);
  }

  /**
   * Accepts a connection. The client's first message must be hello.
   */
  connect(transport: Transport): void {
    if (this.#sessions.size >= MAX_SESSIONS) {
      transport.send(refusal(null, "too_large", "this server holds no more connections"));
      transport.close();
      return;
    }
    const id = `s${this.#nextSession++}`;
    const session = new Session(id, transport, this);
    this.#sessions.set(id, session);
    // Each message waits in its writer's lane; a connection's own messages keep their order.
    transport.onMessage((message) => this.#enqueue(session, message));
    transport.onClose(() => {
      session.leave();
      this.#sessions.delete(id);
    });
  }

  /**
   * Who connection `session` writes as, when it is a connected agent that has said hello, else null.
   */
  agentPeer(session: string): Peer | null {
    const peer = this.#sessions.get(session)?.peer ?? null;
    return peer !== null && peer.kind === "agent" ? peer : null;
  }

  /**
   * How many connections are open.
   */
  get sessions(): number {
    return this.#sessions.size;
  }

  /**
   * Flushes every board and stops the timers. Open connections are closed.
   */
  close(): void {
    this.#cancelTick?.();
    this.#cancelTick = null;
    // The last changes go out before the connections close.
    for (const actor of this.#boards.values()) actor.flush();
    for (const session of [...this.#sessions.values()]) session.transport.close();
    for (const actor of this.#boards.values()) actor.close();
    this.#boards.clear();
  }
}

/**
 * One connection.
 */
class Session {
  readonly id: string;
  readonly transport: Transport;
  readonly #server: CollaborationServer;
  #peer: Peer | null = null;
  /**
   * The thread this connection's changes belong to, as its hello named it.
   */
  #thread: string | null = null;
  /**
   * Whether this connection's hello said `grouped`: a host's own connection whose runs may carry a
   * group link though it writes as an agent (ADR-0505).
   */
  #grouped = false;
  /**
   * The session of the same agent whose editing locks this grouped connection acts under, as its
   * hello named it, or null (ADR-0505).
   */
  #holder: string | null = null;
  readonly #boards = new Set<string>();
  /**
   * How many of this connection's messages wait in the server's queue.
   */
  queued = 0;
  /**
   * True once the connection closed and left every board.
   */
  #closed = false;

  constructor(id: string, transport: Transport, server: CollaborationServer) {
    this.id = id;
    this.transport = transport;
    this.#server = server;
  }

  /**
   * Who this connection writes as, once it has said hello.
   */
  get peer(): Peer | null {
    return this.#peer;
  }

  #send(message: ServerMessage): void {
    this.transport.send(message);
  }

  /**
   * The lane this connection's messages wait in: agents', or the person's (also before hello).
   */
  get lane(): Lane {
    return this.#peer?.kind === "agent" ? "agent" : "person";
  }

  /**
   * Handles one message from this connection. A message that reaches a closed connection (one
   * still queued when it closed) is dropped, so it cannot subscribe or lock again after leaving.
   * A message the server fails on in a way it did not foresee is refused by name, and the queue
   * goes on: one message never stops the server answering every other writer.
   */
  receive(raw: unknown): void {
    if (this.#closed) return;
    const parsed = parseClientMessage(raw);
    if (!parsed.ok) {
      this.#send(refusal(clientMessageId(raw), parsed.code, parsed.message));
      return;
    }
    try {
      this.#handle(parsed.value);
    } catch (error) {
      // The client is refused in fixed words; the failure behind it is logged.
      logError(toNotoriousError(error, "board-worker"));
      this.#send(refusal(clientMessageId(raw), "invalid", UNHANDLED_MESSAGE));
    }
  }

  #handle(message: ClientMessage): void {
    if (message.type === "hello") {
      this.#hello(message);
      return;
    }
    const peer = this.#peer;
    const id = message.type === "presence" ? null : message.id;
    if (peer === null) {
      if (id !== null) this.#send(refusal(id, "not_ready", "say hello first"));
      return;
    }
    if (message.type === "renew") {
      for (const board of this.#boards) this.#server.board(board)?.renew(this.id);
      this.#send({ type: "done", id: message.id, seq: null });
      return;
    }
    this.#handleBoardMessage(peer, id, message);
  }

  /**
   * Records who this connection writes as. A connection says hello once; a second hello is
   * refused so its identity cannot change midway.
   */
  #hello(message: Extract<ClientMessage, { type: "hello" }>): void {
    if (this.#peer !== null) {
      this.#send(refusal(message.id, "not_ready", "this connection has already said hello"));
      return;
    }
    const holder = message.holder ?? null;
    if (holder !== null && !this.#mayHold(message, holder)) {
      this.#send(
        refusal(message.id, "invalid", "no connected agent of that name holds that session"),
      );
      return;
    }
    this.#peer = { ...message.writer, session: this.id };
    this.#thread = message.thread ?? null;
    this.#grouped = message.grouped === true;
    this.#holder = holder;
    this.#send({ type: "welcome", id: message.id, peer: this.#peer });
  }

  /**
   * Whether this hello may act under `holder`'s locks: it is a grouped hello of an agent, and
   * `holder` is a connected agent of the same name.
   */
  #mayHold(message: Extract<ClientMessage, { type: "hello" }>, holder: string): boolean {
    if (message.grouped !== true || message.writer.kind !== "agent") return false;
    const peer = this.#server.agentPeer(holder);
    return peer !== null && peer.name === message.writer.name.trim() && holder !== this.id;
  }

  /**
   * Handles a message that names a board, from a connection that has said hello. `id` is the
   * request id to refuse with, or null for presence, which expects no reply.
   */
  #handleBoardMessage(
    peer: Peer,
    id: number | null,
    message: Exclude<ClientMessage, { type: "hello" | "renew" }>,
  ): void {
    const actor = this.#server.board(message.board);
    if (actor === undefined) {
      if (id !== null) this.#send(refusal(id, "no_board", `board ${message.board} is not open`));
      return;
    }
    if (message.type === "subscribe") {
      this.#subscribe(peer, actor, message);
      return;
    }
    // Every other board message acts on a board the connection is subscribed to.
    if (!this.#boards.has(message.board)) {
      if (id !== null) {
        this.#send(refusal(id, "not_subscribed", `subscribe to ${message.board} first`));
      }
      return;
    }
    this.#dispatch(actor, message);
  }

  /**
   * Subscribes this connection to a board, refusing a second subscription to the same one.
   */
  #subscribe(
    peer: Peer,
    actor: BoardActor,
    message: Extract<ClientMessage, { type: "subscribe" }>,
  ): void {
    if (this.#boards.has(message.board)) {
      this.#send(refusal(message.id, "invalid", "already subscribed to this board"));
      return;
    }
    this.#boards.add(message.board);
    const client = {
      peer,
      thread: this.#thread,
      grouped: this.#grouped,
      holder: this.#holder,
      send: (reply: ServerMessage) => this.#send(reply),
    };
    actor.subscribe(client, message.id);
  }

  /**
   * Hands a message for a subscribed board to that board's actor.
   */
  #dispatch(
    actor: BoardActor,
    message: Exclude<ClientMessage, { type: "hello" | "renew" | "subscribe" }>,
  ): void {
    // Unsubscribing is answered here, since the session keeps the list of its boards; the
    // actor answers everything else itself, refusals included.
    switch (message.type) {
      case "unsubscribe":
        this.#boards.delete(message.board);
        actor.unsubscribe(this.id);
        this.#send({ type: "done", id: message.id, seq: null });
        return;
      case "command":
        actor.command(this.id, message.id, message.operations, message.note);
        return;
      case "run":
        this.#run(actor, message);
        return;
      case "history":
        actor.history(this.id, message.id, message.step);
        return;
      case "lock":
        actor.lock(this.id, message.id, message.blocks, message.kind);
        return;
      case "unlock":
        actor.unlock(this.id, message.id, message.blocks);
        return;
      case "break":
        actor.breakLocks(this.id, message.id, message.blocks);
        return;
      case "edit":
        actor.edit(this.id, message.id, message.block, message.phase);
        return;
      case "read":
        this.#read(actor, message);
        return;
      case "presence":
        this.#presence(actor, message);
        return;
      case "select":
        actor.select(this.id, message.id, message.command, message.input);
        return;
      case "transaction":
        actor.transaction(
          this.id,
          message.id,
          message.transaction,
          message.step,
          message.note ?? null,
        );
        return;
    }
  }

  /**
   * Hands a run to the board's actor, in its run transaction when it names one (ADR-0413).
   */
  #run(actor: BoardActor, message: Extract<ClientMessage, { type: "run" }>): void {
    const { id, commands, note, group, plannedAt, transaction } = message;
    const grants = message.grants ?? [];
    actor.run(
      this.id,
      id,
      commands,
      note,
      group ?? null,
      plannedAt ?? null,
      transaction ?? null,
      grants,
      message.link ?? null,
    );
  }

  /**
   * Hands a read to the board's actor, of its run transaction when it names one (ADR-0413).
   */
  #read(actor: BoardActor, message: Extract<ClientMessage, { type: "read" }>): void {
    const { id, blocks, contents, comments, relationships, transaction } = message;
    actor.read(
      this.id,
      id,
      blocks,
      contents === true,
      comments === true,
      relationships,
      transaction ?? null,
    );
  }

  /**
   * Hands a writer's presence to the board's actor, each optional field as the writer sent it.
   */
  #presence(actor: BoardActor, message: Extract<ClientMessage, { type: "presence" }>): void {
    const { cursor, selection, view, summon, bring, follows, chat, floating, timer } = message;
    actor.presence(
      this.id,
      cursor,
      selection,
      view,
      summon,
      bring,
      follows,
      chat,
      floating,
      timer,
    );
  }

  /**
   * The connection closed: leave every board, and handle nothing it sent that is still queued.
   */
  leave(): void {
    this.#closed = true;
    for (const board of this.#boards) this.#server.board(board)?.unsubscribe(this.id, true);
    this.#boards.clear();
  }
}
