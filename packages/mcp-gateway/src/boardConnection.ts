/**
 * @module
 * One agent session's connection to one board: a collaboration protocol client that says
 * hello as the agent, subscribes to the board, sends requests and matches each reply to its
 * request by id. It keeps no copy of the board, only what the gateway needs: the change
 * counter, recent activity for the activity resource, and listeners for subscriptions.
 */
import {
  applyLockChanges,
  COLLABORATION_PROTOCOL_VERSION,
  type Commit,
  type LockDetails,
  type MentionedMessage,
  type PresenceEntry,
  readServerMessage,
  type RefusedMessage,
  type ServerMessage,
  type Transport,
} from "@notorious/protocol";
import { InvalidOperationError } from "@notorious/validation/errors";

/**
 * How many recent changes a connection remembers for the activity resource.
 */
export const ACTIVITY_LENGTH = 200;

/**
 * How long a request may wait for its reply before it is answered with a refusal.
 */
export const REPLY_TIMEOUT_MS = 30_000;

/**
 * The longest a read waits for the changes its own write made to arrive (#2135): a batch follows
 * its write's answer within milliseconds, so this is reached only when the board went away.
 */
export const CATCH_UP_MS = 2_000;

/**
 * One change as the activity resource shows it.
 */
export interface Activity {
  readonly seq: number;
  /**
   * The writer's name, as the board's presence showed it.
   */
  readonly author: string;
  readonly blocks: readonly string[];
  readonly note: string | null;
}

/**
 * What a connection tells its session about the board.
 */
export interface BoardEvents {
  /**
   * A batch of changes went in; `commits` are its changes.
   */
  changed(seq: number, commits: readonly Commit[]): void;
  /**
   * The board's locks changed.
   */
  locksChanged(): void;
  /**
   * A comment message mentions the agent this connection is for (ADR-0192 addendum).
   */
  mentioned?(message: MentionedMessage): void;
  /**
   * Who is on the board, and where, changed (#1254): `presence` is every writer, `own` this
   * connection's session.
   */
  presenceChanged?(presence: readonly PresenceEntry[], own: string): void;
  /**
   * The connection closed; the session drops it and connects again when next needed.
   */
  closed(): void;
}

/**
 * A request as sent: a collaboration protocol message without its id.
 */
export type OutgoingRequest = Readonly<Record<string, unknown>> & { readonly type: string };

/**
 * One session's connection to one board.
 */
export class BoardConnection {
  readonly board: string;
  readonly #transport: Transport;
  readonly #pending = new Map<number, (reply: ServerMessage) => void>();
  readonly #names = new Map<string, string>();
  readonly #activity: Activity[] = [];
  readonly #events: BoardEvents;
  #nextId = 1;
  #seq = 0;
  /**
   * Who waits for this connection to hear a change it is told of later (#2135): each resolves once
   * the connection's change number reaches its own, or the connection closes.
   */
  readonly #waiting = new Set<{ readonly seq: number; readonly resolve: () => void }>();
  #session = "";
  #locks: readonly LockDetails[] = [];
  /**
   * Every writer on the board as the last presence named them (#1254).
   */
  #presence: readonly PresenceEntry[] = [];
  #closed = false;
  /**
   * True once the session moved to another thread (ADR-0173): the connection takes no new
   * request, and closes once the ones already sent are answered.
   */
  #retired = false;
  /**
   * The replies still awaited, so retiring can wait for them.
   */
  readonly #awaited = new Set<Promise<ServerMessage>>();
  /**
   * The latest change a request on this connection made, or 0 when it made none.
   */
  #lastWritten = 0;

  private constructor(board: string, transport: Transport, events: BoardEvents) {
    this.board = board;
    this.#transport = transport;
    this.#events = events;
    transport.onMessage((message) => {
      const read = readServerMessage(message);
      // A message this build cannot read means the server and this end no longer agree, so the
      // connection ends, and every request still waiting is answered rather than left hanging.
      if (read.ok) this.#receive(read.value);
      else transport.close();
    });
    transport.onClose(() => this.#close());
  }

  /**
   * Connects over `transport` as the agent called `name`, working in `thread` when given, and
   * subscribes to `board`. Throws a ConnectionError with the server's refusal when either step
   * is refused.
   */
  static async open(
    board: string,
    transport: Transport,
    name: string,
    events: BoardEvents,
    options: { readonly thread?: string } = {},
  ): Promise<BoardConnection> {
    const connection = new BoardConnection(board, transport, events);
    const writer = { kind: "agent", name };
    const welcome = await connection.request({
      type: "hello",
      protocol: COLLABORATION_PROTOCOL_VERSION,
      writer,
      ...(options.thread === undefined ? {} : { thread: options.thread }),
    });
    if (welcome.type !== "welcome") throw connection.#fail(welcome);
    connection.#session = welcome.peer.session;
    const subscribed = await connection.request({ type: "subscribe", board });
    if (subscribed.type !== "subscribed") throw connection.#fail(subscribed);
    connection.#seq = subscribed.seq;
    connection.#locks = subscribed.locks;
    connection.#presence = subscribed.presence;
    for (const entry of subscribed.presence) connection.#names.set(entry.session, entry.name);
    return connection;
  }

  /**
   * Closes the connection and answers the reply for a refusal it could not get past.
   */
  #fail(reply: ServerMessage): ConnectionError {
    this.close();
    const refused = reply.type === "refused" ? reply : undefined;
    return new ConnectionError(
      refused?.code ?? "invalid",
      refused?.message ?? `unexpected ${reply.type}`,
    );
  }

  /**
   * Sends a request and answers its reply. A closed connection, or a server that does not
   * answer in time, answers with a refusal, so a caller never waits forever.
   */
  request(message: OutgoingRequest): Promise<ServerMessage> {
    const id = this.#nextId++;
    if (this.#closed) return Promise.resolve(closedRefusal(id));
    if (this.#retired) return Promise.resolve(retiredRefusal(id));
    const reply = new Promise<ServerMessage>((resolve) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        resolve({ ...closedRefusal(id), message: "the board did not answer in time" });
      }, REPLY_TIMEOUT_MS);
      this.#pending.set(id, (answer) => {
        clearTimeout(timer);
        resolve(answer);
      });
      this.#transport.send({ ...message, id });
    });
    // Every reply settles, at the latest when the timer runs out or the connection closes.
    this.#awaited.add(reply);
    void reply.then((answer) => {
      this.#awaited.delete(reply);
      if (answer.type === "done" && answer.seq !== null) {
        this.#lastWritten = Math.max(this.#lastWritten, answer.seq);
      }
    });
    return reply;
  }

  /**
   * Stops the connection taking new requests and resolves once every request already sent is
   * answered, so nothing sent before the session moved to another thread is cut off and nothing
   * sent after it goes out under the thread it left (ADR-0173). The caller closes it then.
   */
  async retire(): Promise<void> {
    this.#retired = true;
    while (this.#awaited.size > 0) await Promise.allSettled([...this.#awaited]);
  }

  /**
   * Whether the connection was retired: its session opens a new one for the next request.
   */
  get retired(): boolean {
    return this.#retired;
  }

  /**
   * The latest change a request on this connection made, or 0 when it made none.
   */
  get lastWritten(): number {
    return this.#lastWritten;
  }

  /**
   * Resolves once this connection has heard every change its own requests made (#2135): a write's
   * answer can arrive before the batch of changes that carries it, so a read of what it saw waits
   * for that batch, at most `waitMs`, never past the connection closing.
   */
  caughtUp(waitMs = CATCH_UP_MS): Promise<void> {
    const seq = this.#lastWritten;
    if (this.#closed || this.#seq >= seq) return Promise.resolve();
    return new Promise((resolve) => {
      const waiter = {
        seq,
        resolve: () => {
          clearTimeout(timer);
          this.#waiting.delete(waiter);
          resolve();
        },
      };
      // A batch that never comes (a board that went away) ends the wait; the read answers as is.
      const timer = setTimeout(waiter.resolve, waitMs);
      this.#waiting.add(waiter);
    });
  }

  /**
   * The session the board gave this connection when it said hello: the one its changes are
   * credited to in every batch of changes.
   */
  get session(): string {
    return this.#session;
  }

  /**
   * The last change this connection has seen.
   */
  get seq(): number {
    return this.#seq;
  }

  /**
   * The board's locks, as last sent.
   */
  get locks(): readonly LockDetails[] {
    return this.#locks;
  }

  /**
   * Every writer on the board, this connection's own agent included, as last sent (#1254).
   */
  get presence(): readonly PresenceEntry[] {
    return this.#presence;
  }

  /**
   * Recent changes, oldest first.
   */
  get activity(): readonly Activity[] {
    return this.#activity;
  }

  get closed(): boolean {
    return this.#closed;
  }

  #receive(message: ServerMessage): void {
    switch (message.type) {
      case "changes":
        return this.#changes(message.seq, message.commits);
      case "locks":
        // Only what changed arrives; the connection keeps the whole table.
        this.#locks = applyLockChanges(this.#locks, message);
        return this.#events.locksChanged();
      case "mentioned":
        return this.#events.mentioned?.(message);
      case "presence":
        // Names are remembered after a writer leaves, so their changes still have an author.
        for (const entry of message.presence) this.#names.set(entry.session, entry.name);
        this.#presence = message.presence;
        return this.#events.presenceChanged?.(message.presence, this.#session);
      default: {
        // Every other message answers a request; one with no id answers nothing pending.
        const id = "id" in message ? message.id : null;
        if (id === null) return;
        const resolve = this.#pending.get(id);
        this.#pending.delete(id);
        resolve?.(message);
      }
    }
  }

  /**
   * Records a batch of changes in the activity and tells the session.
   */
  #changes(seq: number, commits: readonly Commit[]): void {
    // A part of a large update (ADR-0495) carries no commits: the last part tells them.
    if (commits.length === 0) return;
    this.#seq = seq;
    for (const commit of commits) {
      this.#activity.push({
        seq: commit.seq,
        author: this.#names.get(commit.session) ?? commit.session,
        blocks: commit.blocks,
        note: commit.note,
      });
    }
    if (this.#activity.length > ACTIVITY_LENGTH) {
      this.#activity.splice(0, this.#activity.length - ACTIVITY_LENGTH);
    }
    // Whoever waited for this change hears it.
    for (const waiter of [...this.#waiting]) if (seq >= waiter.seq) waiter.resolve();
    this.#events.changed(seq, commits);
  }

  #close(): void {
    if (this.#closed) return;
    this.#closed = true;
    for (const [id, resolve] of this.#pending) resolve(closedRefusal(id));
    this.#pending.clear();
    for (const waiter of [...this.#waiting]) waiter.resolve();
    this.#events.closed();
  }

  /**
   * Closes the connection, which releases the agent's locks on the board.
   */
  close(): void {
    this.#transport.close();
    this.#close();
  }
}

/**
 * A board connection that could not be opened: an InvalidOperationError
 * (`agent.connection-refused`) that keeps the server's refusal code as its `reason`, which is
 * what the agent is told.
 */
export class ConnectionError extends InvalidOperationError {
  readonly reason: RefusedMessage["code"];

  constructor(reason: RefusedMessage["code"], message: string) {
    super({ code: "agent.connection-refused", message, context: { reason } });
    this.name = "ConnectionError";
    this.reason = reason;
  }
}

/**
 * The refusal a request gets when its connection was retired: the session moved to another
 * thread, and a call sent again goes out on a connection in that thread.
 */
function retiredRefusal(id: number): RefusedMessage {
  return { ...closedRefusal(id), message: "your thread changed; call again" };
}

/**
 * The refusal a request gets when its connection is closed.
 */
function closedRefusal(id: number): RefusedMessage {
  return {
    type: "refused",
    id,
    code: "not_ready",
    message: "the connection to the board closed",
    locks: [],
    retryAfter: null,
  };
}
