/**
 * @module
 * An agent session: one MCP client, kept as a small record rather than a process or a
 * thread (docs/architecture/collaboration.md). It holds the agent's name and scope, its
 * budget, the resources it has subscribed to, the thread its changes belong to, and one board
 * connection for each board it has used, opened on first use. When the person decides its
 * thread, the session moves to a new one and its connections of the old thread close once they
 * have answered what was sent (ADR-0173).
 */
import {
  AnswerMemory,
  GATEWAY_KEPT_POOL,
  KEPT_MCP_MODE,
  type McpMode,
  type MentionedMessage,
  type PresenceEntry,
  refusal,
  type ServerMessage,
  type Transport,
} from "@notorious/protocol";
import { commandGroup } from "@notorious/commands";
import { UnexpectedError } from "@notorious/validation/errors";
import { logError, logFailure } from "@notorious/validation/errorReports";
import {
  BoardConnection,
  type BoardEvents,
  ConnectionError,
  type OutgoingRequest,
} from "./boardConnection.ts";
import type { Response } from "./jsonRpc.ts";
import type { WriteBudget, WriteSpender } from "./writeBudget.ts";
import { keptResponse } from "./keptAnswers.ts";
import { NotificationLog } from "./notificationLog.ts";
import { HeldWrites, type WriteTicket } from "./heldWrites.ts";
import type { LandedChange, ThreadDecision, ThreadMoveNotice } from "./threadMove.ts";

/**
 * What an agent may reach: every board or a list of them, and whether it may change them.
 * A scope is given by whoever sets the agent up (the gateway's access settings), never
 * chosen by the agent; an agent may ask for more, and the person decides.
 */
export interface Scope {
  readonly readOnly: boolean;
  /**
   * The boards the agent may use, or "all" for every board in the vault.
   */
  readonly boards: "all" | readonly string[];
  /**
   * The vault the person let the agent into, when the host keeps several vaults open at once:
   * its boards are the only ones the agent can list or reach, whichever vault the window
   * shows. Without it, the host's own choice (the vault on screen).
   */
  readonly vault?: string;
  /**
   * The command groups the agent may use, by the plugin that owns each command or `core`
   * (ADR-0361); every group when left out. The gateway's own tools belong to no group.
   */
  readonly groups?: readonly string[];
}

/**
 * Whether a scope lets the agent run the command named `name`: every command without groups,
 * else only those of a group it names.
 */
export function scopeRuns(scope: Scope, name: string): boolean {
  return scope.groups === undefined || scope.groups.includes(commandGroup(name));
}

/**
 * The vault a scope is bound to, or null when it names none.
 */
export function scopeVault(scope: Scope): string | null {
  return scope.vault ?? null;
}

/**
 * The messages that change a board, which the write budget counts (#1755).
 */
const WRITE_MESSAGES: ReadonlySet<string> = new Set(["command", "run", "history", "transaction"]);

/**
 * The most bytes of commands one Code Mode run may stage: 32 MB, the size of the messages it sent,
 * checked at each call (the board actor measures what the run really added as well).
 */
export const MAX_RUN_BYTES = 32 * 1024 * 1024;

/**
 * Said to a script whose run staged more than MAX_RUN_BYTES.
 */
const RUN_TOO_BIG = "this run holds more commands than one run may; do the rest in another run";

/**
 * The most Code Mode transactions one session keeps a size for; the oldest is let go past it.
 */
const MAX_OPEN_TRANSACTIONS = 64;

/**
 * The budget each session spends a token of for every tool call or read.
 */
export interface Budget {
  /**
   * How many calls may come at once.
   */
  readonly burst: number;
  /**
   * How fast the burst refills, in calls per second.
   */
  readonly perSecond: number;
}

/**
 * The budget a session gets unless the gateway is given another.
 */
export const DEFAULT_BUDGET: Budget = Object.freeze({ burst: 100, perSecond: 50 });

/**
 * Opens a transport to the collaboration server that hosts `board`, in the vault the agent's
 * scope names (null when it names none). A board outside that vault is refused. `scope` answers
 * the boards the scope names at each call, so the host can let a run reach content that another
 * board of the scope shows (ADR-0404 §2), and a widened scope counts at once.
 */
export type Connect = (
  board: string,
  vault: string | null,
  scope: () => "all" | readonly string[],
) => Transport | Promise<Transport>;

/**
 * What a session tells the gateway about the boards it is connected to.
 */
export interface SessionEvents {
  changed(session: AgentSession, board: string, seq: number, blocks: readonly string[]): void;
  locksChanged(session: AgentSession, board: string): void;
  /**
   * A comment message mentions the agent (ADR-0192 addendum).
   */
  mentioned?(session: AgentSession, message: MentionedMessage): void;
  /**
   * A batch changed the board's comments.
   */
  commentsChanged?(session: AgentSession, board: string): void;
  /**
   * Who is on `board`, and where, changed (#1254): every writer, and the agent's own session.
   */
  presenceChanged?(
    session: AgentSession,
    board: string,
    presence: readonly PresenceEntry[],
    own: string,
  ): void;
  /**
   * Whether the agent follows one of `board`'s resources, so a connection that drops is opened
   * again at once rather than on the agent's next call.
   */
  wants?(session: AgentSession, board: string): boolean;
}

/**
 * How long a session waits before its first try at opening a dropped board connection again;
 * each later wait is twice the one before, up to RECONNECT_LAST_MS.
 */
export const RECONNECT_FIRST_MS = 100;

/**
 * The longest a session waits between tries at opening a dropped board connection again.
 */
export const RECONNECT_LAST_MS = 5_000;

/**
 * How many tries a session makes at opening a dropped board connection before giving up.
 */
export const RECONNECT_TRIES = 8;

/**
 * How many threads a session remembers working in before its current one, so the agent may
 * still read them after the person decided them (ADR-0173).
 */
export const MAX_EARLIER_THREADS = 16;

/**
 * How many times one request looks for a connection that was not retired before it is sent on
 * the last one found, which answers that the thread changed.
 */
const RETIRED_RETRIES = 3;

/**
 * One agent's session.
 */
export class AgentSession {
  readonly id: string;
  readonly name: string;
  /**
   * The id of the agent the person added whose key started the session (ADR-0361), or null for
   * one let in another way (the built-in agent, a test).
   */
  readonly agent: string | null;
  /**
   * The thread the session's changes belong to, on every board it works on, so its work across
   * boards reads as one piece of work in the activity stream. It is not the session id, which
   * the agent's requests carry and the activity stream must not show. It changes only when the
   * person decides the thread (`moveThread`).
   */
  #thread: string;
  /**
   * The threads the session worked in before, oldest first, at most MAX_EARLIER_THREADS.
   */
  #earlier: readonly string[] = [];
  /**
   * What the agent is told in its next tool answer after a move, then forgotten.
   */
  #notice: ThreadMoveNotice | null = null;
  /**
   * While a move runs, settles once the connections of the thread the session left are closed:
   * a connection opened meanwhile waits for it, so the agent never holds two connections to one
   * board. Null when no move runs.
   */
  #draining: Promise<void> | null = null;
  #scope: Scope;
  /**
   * How the agent is offered the commands (ADR-0413): one tool per command, or Code Mode's four
   * tools. The person changes it in Settings, Agents, and the session keeps going in the new one.
   */
  mcpMode: McpMode;
  /**
   * The resource addresses the agent has subscribed to.
   */
  readonly subscriptions = new Set<string>();
  readonly #budget: Budget;
  readonly #writeBudgets: ((vault: string | null) => WriteBudget) | null;
  /**
   * The size of each open Code Mode transaction's runs, by its id, checked at its commit.
   */
  readonly #transactions = new Map<string, number>();
  readonly #connect: Connect;
  readonly #events: SessionEvents;
  readonly #connections = new Map<string, Promise<BoardConnection>>();
  /**
   * The writes the core makes for the session on connections of its own, which a thread move waits
   * for (`beginWrite`, ADR-0505).
   */
  readonly #held = new HeldWrites();
  /**
   * The last change number the agent was told about, by board, so a connection opened again
   * can tell it whether it missed anything while the board was out of reach.
   */
  readonly #seen = new Map<string, number>();
  /**
   * The answers to the agent's last calls that change something, by request id (#269).
   */
  readonly answers = new AnswerMemory<Response>(
    undefined,
    keptResponse,
    GATEWAY_KEPT_POOL,
  );
  /**
   * The notifications the agent was sent, for an event stream opened again.
   */
  readonly sent = new NotificationLog();
  #closed = false;
  /**
   * The reconnects waiting to run, stopped when the session closes.
   */
  readonly #waiting = new Set<ReturnType<typeof setTimeout>>();
  #tokens: number;
  #refilledAt: number;
  lastActive: number;
  initialized = false;
  /**
   * Whether the agent has an event stream open, which counts as the agent being there (ADR-0665).
   */
  streaming = false;
  /**
   * When the agent's event stream last closed, so the time it was away starts then.
   */
  streamClosedAt = Number.NEGATIVE_INFINITY;
  /**
   * Whether the session let go of its board connections for being idle (ADR-0665): its locks and
   * presence are gone, and its next call opens connections again.
   */
  #released = false;

  constructor(
    options: {
      readonly name: string;
      readonly agent?: string;
      readonly scope: Scope;
      /**
       * How the agent is offered the commands; one tool per command unless given.
       */
      readonly mcpMode?: McpMode;
      readonly budget: Budget;
      /**
       * The write budget of each vault the session may write in (#1755); unlimited when not given.
       */
      readonly writeBudgets?: (vault: string | null) => WriteBudget;
      readonly connect: Connect;
      readonly events: SessionEvents;
      readonly now: number;
      /**
       * The session's thread id; a random UUID unless given.
       */
      readonly thread?: string;
    },
  ) {
    this.id = crypto.randomUUID();
    this.#thread = options.thread ?? crypto.randomUUID();
    this.name = options.name;
    this.agent = options.agent ?? null;
    this.#scope = options.scope;
    this.mcpMode = options.mcpMode ?? KEPT_MCP_MODE;
    this.#budget = options.budget;
    this.#writeBudgets = options.writeBudgets ?? null;
    this.#connect = options.connect;
    this.#events = options.events;
    this.#tokens = options.budget.burst;
    this.#refilledAt = options.now;
    this.lastActive = options.now;
  }

  /**
   * The thread the session works in now.
   */
  get thread(): string {
    return this.#thread;
  }

  /**
   * The threads the session worked in before this one, oldest first.
   */
  get earlierThreads(): readonly string[] {
    return this.#earlier;
  }

  /**
   * Whether `thread` is one the session works in now or worked in before.
   */
  workedIn(thread: unknown): boolean {
    return thread === this.#thread || this.#earlier.some((earlier) => earlier === thread);
  }

  /**
   * What to tell the agent about a move it has not heard of yet, once: null after that.
   */
  takeMoveNotice(): ThreadMoveNotice | null {
    const notice = this.#notice;
    this.#notice = null;
    return notice;
  }

  /**
   * Moves the session to `thread` after the person decided the one it works in (ADR-0173).
   * From the moment it is called, a new request goes out on a connection that names `thread`
   * in its hello; each connection of the thread it left takes no new request, answers the ones
   * already sent and closes, which lets go of its locks. Answers the last change each board
   * took on those connections, which the decision covers. A session that ended, or one already
   * in `thread`, moves nothing.
   */
  async moveThread(thread: string, decision: ThreadDecision): Promise<LandedChange[]> {
    if (this.#closed || thread === this.#thread) return [];
    this.#earlier = [...this.#earlier, this.#thread].slice(-MAX_EARLIER_THREADS);
    this.#notice = { from: this.#thread, to: thread, decision };
    this.#thread = thread;
    // The map is emptied at once, so the next request opens a connection in the new thread.
    const leaving = [...this.#connections.values()];
    this.#connections.clear();
    // The writes the core is making for the session end first: each now fails its next check, or
    // lands and is counted with the rest, so none lands after the decision.
    const writing = this.#held.drain();
    const drained = Promise.all(leaving.map((opening) => retireConnection(opening)));
    // A move made while another drains waits for both.
    const draining = Promise.all([drained, writing, this.#draining]).then(() => {
      if (this.#draining === draining) this.#draining = null;
    });
    this.#draining = draining;
    const landed = (await drained).flatMap((change) => change === null ? [] : [change]);
    return [...landed, ...await writing];
  }

  /**
   * Holds a write the core makes for the session on a connection of its own, until `end` is
   * called (ADR-0505): the ticket answers whether the write may still land, which a revoked or
   * narrowed session or a thread the person decided says no to, and a thread move waits for it.
   */
  beginWrite(): { readonly ticket: WriteTicket; readonly end: () => void } {
    return this.#held.begin(() => ({
      ended: this.#closed,
      thread: this.#thread,
      mayUse: (board) => this.mayUse(board),
      holder: (board) => this.#holderOn(board),
    }));
  }

  /**
   * The session id the board knows this agent's own connection to `board` by, or null with none.
   */
  async #holderOn(board: string): Promise<string | null> {
    const opening = this.#connections.get(board);
    if (opening === undefined) return null;
    try {
      return (await opening).session;
    } catch (error) {
      // A connection that never opened holds no lock; the board's own refusal is expected here.
      if (!(error instanceof ConnectionError)) logError(UnexpectedError.from(error, "agent"));
      return null;
    }
  }

  /**
   * Sends `message` to `board` and answers its reply, on a connection that names the thread the
   * session works in when it is sent: a connection retired by a move while this waited is
   * passed over for the new one. Throws a ConnectionError when no connection can be opened.
   */
  async request(board: string, message: OutgoingRequest): Promise<ServerMessage> {
    // A write is checked against the write budget before it goes out and charged with what it
    // added once it is done (#1755); a refused write sends nothing.
    if (!WRITE_MESSAGES.has(message.type)) return await this.#send(board, message);
    const budget = this.writeBudget;
    const spender = this.writeSpender;
    // A run's call staged in a Code Mode transaction is checked as it is staged, against the
    // bytes the run holds so far, so a run is refused at the call that would pass a limit, not
    // only at its commit (security review M4); a preview stages the same way.
    const staged = this.#stage(message);
    if (staged !== null) {
      const tooBig = staged.total > MAX_RUN_BYTES;
      const over = tooBig ? null : budget?.refusal(spender, staged.total) ?? null;
      if (!tooBig && over === null) return await this.#send(board, message);
      this.#unstage(message, staged.size);
      if (tooBig) return refusal(0, "too_large", RUN_TOO_BIG, [], null);
      return refusal(0, "budget_exceeded", over?.message ?? "", [], over?.retryAfter ?? null);
    }
    const estimate = this.#estimate(message);
    if (estimate === null) return await this.#send(board, message);
    if (budget === null) {
      const reply = await this.#send(board, message);
      this.#dropTransaction(message);
      return reply;
    }
    // The estimate is held while the write goes out, so writes made together are checked together,
    // and the write is charged what the board says it added once it is done.
    const landed = (reply: ServerMessage) => reply.type === "done" && reply.seq !== null;
    const spent = await budget.guarded(
      spender,
      estimate,
      () => this.#send(board, message),
      landed,
      (reply) => reply.type === "done" ? reply.bytes ?? estimate : estimate,
    );
    this.#dropTransaction(message);
    if ("refusal" in spent) {
      const over = spent.refusal;
      return refusal(0, "budget_exceeded", over.message, [], over.retryAfter ?? null);
    }
    return spent.answer;
  }

  /**
   * What a write is checked with before it goes out, or null for a message checked nowhere: a
   * run inside a Code Mode transaction writes only the transaction's working copy, so its size is
   * kept for the commit, which is checked with every run's size together, so a refused commit
   * drops the run whole (ADR-0413); a preview or a drop writes nothing.
   */
  #estimate(message: OutgoingRequest): number | null {
    const size = JSON.stringify(message).length;
    const transaction = message["transaction"];
    if (typeof transaction !== "string") return size;
    if (message.type !== "transaction" || message["step"] !== "commit") return null;
    return size + (this.#transactions.get(transaction) ?? 0);
  }

  /**
   * Adds a run's call, staged in a transaction, to the bytes the transaction holds, and answers
   * the call's size and the transaction's total; null for a message that stages nothing.
   */
  #stage(message: OutgoingRequest): { readonly size: number; readonly total: number } | null {
    const transaction = message["transaction"];
    if (message.type !== "run" || typeof transaction !== "string") return null;
    const size = JSON.stringify(message).length;
    if (!this.#transactions.has(transaction) && this.#transactions.size >= MAX_OPEN_TRANSACTIONS) {
      const oldest = this.#transactions.keys().next().value;
      if (oldest !== undefined) this.#transactions.delete(oldest);
    }
    const total = (this.#transactions.get(transaction) ?? 0) + size;
    this.#transactions.set(transaction, total);
    return { size, total };
  }

  /**
   * Takes a refused call's size back out of its transaction: a refused call stages nothing.
   */
  #unstage(message: OutgoingRequest, size: number): void {
    const transaction = message["transaction"];
    if (typeof transaction !== "string") return;
    const total = (this.#transactions.get(transaction) ?? 0) - size;
    if (total > 0) this.#transactions.set(transaction, total);
    else this.#transactions.delete(transaction);
  }

  /**
   * Forgets a transaction's kept size once it is committed, refused or dropped.
   */
  #dropTransaction(message: OutgoingRequest): void {
    const transaction = message["transaction"];
    if (
      message.type === "transaction" && typeof transaction === "string" &&
      message["step"] !== "preview"
    ) {
      this.#transactions.delete(transaction);
    }
  }

  /**
   * The write budget of the vault the session works in now, or null when it has none.
   */
  get writeBudget(): WriteBudget | null {
    return this.#writeBudgets?.(scopeVault(this.#scope)) ?? null;
  }

  /**
   * Who the session's writes are charged to: its agent key, or its name for one let in another
   * way, and the conversation, its thread.
   */
  get writeSpender(): WriteSpender {
    return { key: this.agent ?? this.name, conversation: this.#thread };
  }

  /**
   * Sends `message` on the session's connection to `board`, as `request` describes.
   */
  async #send(board: string, message: OutgoingRequest): Promise<ServerMessage> {
    let connection = await this.connection(board);
    for (let tries = 0; connection.retired && tries < RETIRED_RETRIES; tries++) {
      connection = await this.connection(board);
    }
    // Nothing waits between the check and the send, so a connection seen open here sends now.
    return await connection.request(message);
  }

  /**
   * What the agent may reach now.
   */
  get scope(): Scope {
    return this.#scope;
  }

  /**
   * Whether the session has ended: its key was revoked or changed, or the client left. A call
   * that was running when it ended gives its answer to no one.
   */
  get ended(): boolean {
    return this.#closed;
  }

  /**
   * Gives the agent the scope the person allowed when it asked for more. The command groups it
   * may use stay as they were: asking reaches more boards or writes, never more commands.
   */
  widen(scope: Scope): void {
    const { groups } = this.#scope;
    this.#scope = groups === undefined ? scope : { ...scope, groups };
  }

  /**
   * Whether the scope lets the agent use `board`.
   */
  mayUse(board: string): boolean {
    return this.scope.boards === "all" || this.scope.boards.includes(board);
  }

  /**
   * Takes one call from the budget, or answers how many milliseconds until there is one.
   */
  spend(now: number): number | null {
    const elapsed = Math.max(0, now - this.#refilledAt);
    this.#tokens = Math.min(
      this.#budget.burst,
      this.#tokens + (elapsed * this.#budget.perSecond) / 1000,
    );
    this.#refilledAt = now;
    this.lastActive = now;
    if (this.#tokens >= 1) {
      this.#tokens -= 1;
      return null;
    }
    return Math.ceil(((1 - this.#tokens) * 1000) / this.#budget.perSecond);
  }

  /**
   * The connection to `board`, opened on first use. A connection that failed or closed is
   * forgotten, so the next call opens a new one. Throws a ConnectionError once the session has
   * ended.
   */
  connection(board: string): Promise<BoardConnection> {
    // A session that ended opens nothing: a call still running when it ended would otherwise
    // hold a board connection no one closes (#794).
    if (this.#closed) {
      return Promise.reject(new ConnectionError("not_ready", "the session has ended"));
    }
    this.#released = false;
    const open = this.#connections.get(board);
    if (open !== undefined) return open;
    // Forgets this connection, unless a newer one has already taken its place.
    const forget = () => {
      if (this.#connections.get(board) === opening) this.#connections.delete(board);
    };
    const events: BoardEvents = {
      changed: (seq, commits) => {
        this.#seen.set(board, seq);
        this.#events.changed(this, board, seq, commits.flatMap((commit) => commit.blocks));
        // A change to a comment touches no block, so it is told apart (ADR-0192 addendum).
        if (commits.some((commit) => commit.comments === true)) {
          this.#events.commentsChanged?.(this, board);
        }
      },
      locksChanged: () => this.#events.locksChanged(this, board),
      mentioned: (message) => this.#events.mentioned?.(this, message),
      presenceChanged: (presence, own) =>
        this.#events.presenceChanged?.(this, board, presence, own),
      closed: () => {
        forget();
        this.#reconnect(board, 0);
      },
    };
    const opening: Promise<BoardConnection> = (async () => {
      // A connection of a thread the session left closes first, so its locks are let go.
      if (this.#draining !== null) {
        await this.#draining;
        if (this.#closed) throw new ConnectionError("not_ready", "the session has ended");
      }
      const transport = await this.#connect(board, scopeVault(this.scope), () => this.scope.boards);
      const connection = await BoardConnection.open(board, transport, this.name, events, {
        thread: this.#thread,
      });
      this.#caughtUp(board, connection.seq);
      return connection;
    })();
    this.#connections.set(board, opening);
    opening.catch(forget);
    return opening;
  }

  /**
   * After a connection opens, tells the agent the board changed when it moved on while the
   * agent was not connected, so an agent following it reads it again and misses nothing.
   */
  #caughtUp(board: string, seq: number): void {
    const before = this.#seen.get(board);
    this.#seen.set(board, seq);
    if (before !== undefined && before !== seq) this.#events.changed(this, board, seq, []);
  }

  /**
   * Opens a dropped connection again when the agent follows the board, waiting longer after
   * each failure, until it opens, the agent stops following, or RECONNECT_TRIES fail.
   */
  #reconnect(board: string, attempt: number): void {
    if (this.#closed || this.#released || attempt >= RECONNECT_TRIES) return;
    if (this.#events.wants?.(this, board) !== true) return;
    const delay = Math.min(RECONNECT_LAST_MS, RECONNECT_FIRST_MS * 2 ** attempt);
    const timer = setTimeout(() => {
      this.#waiting.delete(timer);
      if (this.#closed || this.#connections.has(board)) return;
      if (this.#events.wants?.(this, board) !== true || !this.mayUse(board)) return;
      this.connection(board).catch((error) => {
        // The board refusing the connection is expected while it is away; anything else is
        // logged as well. Either way the next try waits longer.
        if (!(error instanceof ConnectionError)) logFailure(error, "agent");
        this.#reconnect(board, attempt + 1);
      });
    }, delay);
    this.#waiting.add(timer);
  }

  /**
   * The boards the session is connected to.
   */
  get boards(): string[] {
    return [...this.#connections.keys()];
  }

  /**
   * Lets go of every board connection while the session lives on, which releases the agent's locks
   * and presence as ending the session does (ADR-0665). The agent's next call opens them again.
   */
  async release(): Promise<void> {
    if (this.#released || this.#closed) return;
    this.#released = true;
    for (const timer of this.#waiting) clearTimeout(timer);
    this.#waiting.clear();
    const opening = [...this.#connections.values()];
    this.#connections.clear();
    for (const connection of await Promise.allSettled(opening)) {
      if (connection.status === "fulfilled") connection.value.close();
    }
  }

  /**
   * Ends the session: every connection closes, which releases the agent's locks.
   */
  async close(): Promise<void> {
    this.#closed = true;
    for (const timer of this.#waiting) clearTimeout(timer);
    this.#waiting.clear();
    const opening = [...this.#connections.values()];
    this.#connections.clear();
    for (const connection of await Promise.allSettled(opening)) {
      if (connection.status === "fulfilled") connection.value.close();
    }
  }
}

/**
 * Retires one connection of a thread a session left: once it is open, it takes no new request,
 * answers those already sent and closes. Answers the last change it made, or null when it
 * made none or never opened.
 */
async function retireConnection(opening: Promise<BoardConnection>): Promise<LandedChange | null> {
  let connection: BoardConnection;
  try {
    connection = await opening;
  } catch (error) {
    // A connection that never opened has nothing to retire. The board's own refusal is expected
    // here; anything else is logged.
    if (!(error instanceof ConnectionError)) logError(UnexpectedError.from(error, "agent"));
    return null;
  }
  await connection.retire();
  connection.close();
  const seq = connection.lastWritten;
  return seq > 0 ? { board: connection.board, seq } : null;
}
