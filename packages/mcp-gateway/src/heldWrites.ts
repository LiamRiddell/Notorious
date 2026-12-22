/**
 * @module
 * The writes the core makes for a session on a connection of its own (ADR-0505): an agent's
 * `vault.content.add` takes many steps before its board change lands (reach checks, the new
 * document, up to 10,000 edits), and the session may end, narrow or move to another thread in
 * that time. The gateway holds each such call as a ticket. The core asks the ticket whether the
 * write may still land right before it says hello and again right before it sends the board
 * change, and tells it what landed; the session's thread move waits for the tickets under way and
 * counts what landed in the thread it left, as it does for its own connections, so nothing lands
 * in a thread after the person decided it (ADR-0058, ADR-0173).
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Tool as Gateway tool
 *   participant Session
 *   participant Core
 *   Tool->>Session: beginWrite
 *   Session-->>Tool: ticket
 *   Tool->>Core: vault.content.add, with the ticket
 *   Core->>Session: check, before hello and before the change
 *   Session-->>Core: null, or why not
 *   Core->>Session: landed(board, seq)
 *   Tool->>Session: ticket.end
 * ```
 */
import { TimeoutError } from "@notorious/validation/errors";
import { logFailure } from "@notorious/validation/errorReports";
import type { LandedChange } from "./threadMove.ts";

/**
 * How long a thread move waits for the writes under way, in milliseconds: past it the move goes on
 * with what had landed and the wait is logged, so one hung call never holds the person's decision.
 */
export const DRAIN_LIMIT_MS = 30_000;

/**
 * What the core asks of a held write.
 */
export interface WriteTicket {
  /**
   * Why the write on `board` may no longer land (the session ended, its thread moved, or its
   * scope no longer reaches the board), or null while it may.
   */
  check(board: string): string | null;
  /**
   * Tells the session the write landed on `board` as change `seq`.
   */
  landed(board: string, seq: number): void;
  /**
   * The session id the board knows the agent's own connection to `board` by, or null when the
   * agent has none there: the writer the locks the agent holds there belong to.
   */
  holder(board: string): Promise<string | null>;
}

/**
 * What a session answers a ticket from.
 */
export interface TicketState {
  readonly ended: boolean;
  readonly thread: string;
  readonly mayUse: (board: string) => boolean;
  readonly holder: (board: string) => Promise<string | null>;
}

/**
 * One held write.
 */
class Held implements WriteTicket {
  readonly #state: () => TicketState;
  readonly #thread: string;
  readonly #landed: LandedChange[] = [];
  readonly done: Promise<void>;
  #finish: () => void = () => {};

  constructor(state: () => TicketState) {
    this.#state = state;
    this.#thread = state().thread;
    this.done = new Promise((resolve) => (this.#finish = resolve));
  }

  check(board: string): string | null {
    const now = this.#state();
    if (now.ended) return "this session has ended";
    if (now.thread !== this.#thread) return "the conversation moved on while this was made";
    if (!now.mayUse(board)) return "the agent's scope no longer reaches that board";
    return null;
  }

  landed(board: string, seq: number): void {
    this.#landed.push({ board, seq });
  }

  holder(board: string): Promise<string | null> {
    return this.#state().holder(board);
  }

  /**
   * What landed, once the write is over.
   */
  get changes(): readonly LandedChange[] {
    return this.#landed;
  }

  end(): void {
    this.#finish();
  }
}

/**
 * The writes a session holds under way.
 */
export class HeldWrites {
  readonly #open = new Set<Held>();
  /**
   * The last change each board took from the writes that ended since the thread was last moved,
   * which the next move counts with the rest.
   */
  readonly #kept = new Map<string, number>();

  /**
   * Holds a write whose answers come from `state`; `end` it when the write is over.
   */
  begin(state: () => TicketState): { readonly ticket: WriteTicket; readonly end: () => void } {
    const held = new Held(state);
    this.#open.add(held);
    return {
      ticket: held,
      end: () => {
        held.end();
        this.#open.delete(held);
        this.#keep(held);
      },
    };
  }

  /**
   * Keeps the changes `held` landed, the latest of each board.
   */
  #keep(held: Held): void {
    for (const { board, seq } of held.changes) {
      this.#kept.set(board, Math.max(seq, this.#kept.get(board) ?? 0));
    }
  }

  /**
   * Waits for every write held now to end, up to `limitMs`, and answers the last change each board
   * took from the writes since the thread was last moved, those that ended before it among them,
   * then starts the count again. A write begun after this was called is not waited for: it checks
   * the thread it began in. Past the limit it answers what had landed and logs a TimeoutError,
   * since a write that stopped answering is for its own call to end, and the thread's decision does
   * not wait on it.
   */
  async drain(limitMs: number = DRAIN_LIMIT_MS): Promise<LandedChange[]> {
    const waiting = [...this.#open];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), limitMs);
    });
    const ended = Promise.all(waiting.map((held) => held.done)).then(() => true);
    const inTime = await Promise.race([ended, late]);
    clearTimeout(timer);
    if (!inTime) {
      logFailure(
        new TimeoutError({
          code: "operation.timed-out",
          message: "a write made for a session did not end before its thread move went on",
          context: { writes: waiting.length, limitMs },
        }),
        "agent",
      );
    }
    for (const held of waiting) this.#keep(held);
    const landed = [...this.#kept].map(([board, seq]) => ({ board, seq }));
    this.#kept.clear();
    return landed;
  }
}
