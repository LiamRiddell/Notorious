/**
 * @module
 * The connector events of every board the core holds (#531, ADR-0201): what the board workers
 * report after each batch (connectionsReport.ts in `@notorious/collaboration-server`), kept as a
 * short numbered log for each board and told to whoever follows it. The page follows the
 * `connections/<board>` topic; an agent follows the board's `connections` resource through the
 * MCP gateway. Both are given the same batches.
 *
 * ```mermaid
 * flowchart LR
 *   WORKER["Board worker"] -->|"board.connections"| READ["readConnectionsMessage"]
 *   READ --> FEED["ConnectionFeed: numbered log for each board"]
 *   FEED -->|"listen"| PAGE["page topic, throttled for the page"]
 *   FEED -->|"listen, read"| AGENT["MCP resource, throttled for each session"]
 * ```
 *
 * The boundary: the log holds the last KEPT_CONNECTION_EVENTS events of a board while the core
 * runs, so an agent that was away longer reads the board again instead. An event carries a
 * kind, a connector id and a refusal's reason, and nothing the board's people wrote.
 */
import { logFailure } from "./failureLog.ts";
import { CONNECTIONS_MESSAGE_SCHEMA } from "@notorious/collaboration-server";
import {
  type ConnectionEvent,
  type ConnectionsBatch,
  KEPT_CONNECTION_EVENTS,
} from "@notorious/protocol";
import { check } from "@notorious/validation";

/**
 * The most listeners one board's feed holds; a listener past it is refused, so a client that
 * follows and never leaves cannot grow the feed without end.
 */
export const MAX_FEED_LISTENERS = 1_000;

/**
 * One kept event with its number.
 */
export interface NumberedConnectionEvent extends ConnectionEvent {
  readonly number: number;
}

/**
 * A board's connector events as an agent reads them: the board's change number at the last
 * batch, the number of the last event (`last`, 0 before any), and the kept events, oldest
 * first. Numbers go up across the whole core and skip over events a large batch only counted, so
 * a gap tells a reader it missed some.
 */
export interface ConnectionsRead {
  readonly board: string;
  readonly seq: number;
  readonly last: number;
  readonly events: readonly NumberedConnectionEvent[];
}

/**
 * Reads a board worker's report of connector events on `board`, or null when it is not one. A
 * report for another board is refused, since a worker reports only the board whose port it was
 * given.
 */
export function readConnectionsMessage(value: unknown, board: string): ConnectionsBatch | null {
  const read = check(CONNECTIONS_MESSAGE_SCHEMA, value, "connections");
  if (!read.ok || read.value.board !== board) return null;
  const { board: id, seq, events, omitted } = read.value;
  return { board: id, seq, events, omitted };
}

/**
 * The connector events of the boards the core holds.
 */
export class ConnectionFeed {
  readonly #logs = new Map<string, { seq: number; events: NumberedConnectionEvent[] }>();
  readonly #listeners = new Map<string, Set<(batch: ConnectionsBatch) => void>>();
  readonly #kept: number;
  #last = 0;

  constructor(kept: number = KEPT_CONNECTION_EVENTS) {
    this.#kept = Number.isSafeInteger(kept) && kept > 0 ? kept : KEPT_CONNECTION_EVENTS;
  }

  /**
   * Keeps a batch and tells every listener of its board. A listener that throws is passed over,
   * so one broken follower never stops the others or the core.
   */
  add(batch: ConnectionsBatch): void {
    let log = this.#logs.get(batch.board);
    if (log === undefined) {
      log = { seq: 0, events: [] };
      this.#logs.set(batch.board, log);
    }
    log.seq = batch.seq;
    for (const event of batch.events) {
      this.#last++;
      log.events.push({ number: this.#last, ...event });
    }
    // Events a large batch only counted take numbers too, so a reader sees the gap.
    this.#last += batch.omitted;
    if (log.events.length > this.#kept) log.events.splice(0, log.events.length - this.#kept);
    for (const listener of [...(this.#listeners.get(batch.board) ?? [])]) {
      try {
        listener(batch);
      } catch (error) {
        // The others still hear of it, and the failure is logged.
        logFailure(error);
      }
    }
  }

  /**
   * A board's kept events; empty for a board with none.
   */
  read(board: string): ConnectionsRead {
    const log = this.#logs.get(board);
    return { board, seq: log?.seq ?? 0, last: this.#last, events: [...(log?.events ?? [])] };
  }

  /**
   * The board's change number at its last batch, or 0.
   */
  seq(board: string): number {
    return this.#logs.get(board)?.seq ?? 0;
  }

  /**
   * Calls `listener` with each batch of `board` from now on. Answers the function that stops it,
   * or null when the board's feed holds MAX_FEED_LISTENERS already.
   */
  listen(board: string, listener: (batch: ConnectionsBatch) => void): (() => void) | null {
    let listeners = this.#listeners.get(board);
    if (listeners === undefined) {
      listeners = new Set();
      this.#listeners.set(board, listeners);
    }
    if (listeners.size >= MAX_FEED_LISTENERS) return null;
    listeners.add(listener);
    return () => {
      const held = this.#listeners.get(board);
      held?.delete(listener);
      if (held?.size === 0) this.#listeners.delete(board);
    };
  }

  /**
   * Lets go of a board's kept events, as the core does when it unloads the board. Listeners stay,
   * and hear of the board again when it changes.
   */
  forget(board: string): void {
    this.#logs.delete(board);
  }

  /**
   * How many boards hold events, for tests.
   */
  get boards(): number {
    return this.#logs.size;
  }
}
