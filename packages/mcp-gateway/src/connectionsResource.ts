/**
 * @module
 * The `connections` resource of a board (#531, ADR-0201): what happened to its connectors,
 * for an agent that wants to react to a connector added, reconnected, removed, restyled,
 * relabelled or refused instead of reading the board again. It is the agent's side of the core's
 * `connections/<board>` topic: the same batches, read from the core's log and followed through
 * `resources/subscribe`, which sends `notifications/resources/updated` for the board's
 * connections when a batch arrives.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Agent
 *   participant Gateway
 *   participant Core
 *   Agent->>Gateway: resources/subscribe .../connections
 *   Gateway->>Core: listen (board of the agent's vault only)
 *   Core-->>Gateway: a batch of events
 *   Gateway-->>Agent: notifications/resources/updated (throttled)
 *   Agent->>Gateway: resources/read .../connections
 *   Gateway-->>Agent: seq, last, events with numbers
 * ```
 *
 * The boundary: an agent is told only about boards its scope allows, an event carries a kind, a
 * connector id and a refusal's reason, and a follower that is too slow is sent fewer, merged
 * notifications rather than a queue. A person's drag has no events of its own: it ends as the
 * add or reconnect that is told.
 */
import {
  type ConnectionEvent,
  type ConnectionsBatch,
  ConnectionThrottle,
  type ThrottleOptions,
} from "@notorious/protocol";
import { UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";

/**
 * One connector event as the resource shows it, with its number.
 */
export interface NumberedEvent extends ConnectionEvent {
  readonly number: number;
}

/**
 * A board's connector events: its change number at the last batch, the number of the last event
 * and the kept events, oldest first. A gap in the numbers means events were not kept.
 */
export interface ConnectionsSnapshot {
  readonly board: string;
  readonly seq: number;
  readonly last: number;
  readonly events: readonly NumberedEvent[];
}

/**
 * What the gateway asks of the core for connector events. Both answer null (read) or nothing to
 * stop (listen) for a board outside the vault the agent's scope names.
 */
export interface ConnectionsRunner {
  read(board: string, vault: string | null): Promise<ConnectionsSnapshot | null>;
  listen(
    board: string,
    vault: string | null,
    listener: (batch: ConnectionsBatch) => void,
  ): Promise<(() => void) | null>;
}

/**
 * One session's follow of one board's connections: the core listener, the session's share of
 * notifications and the timer that sends those held back.
 */
export class ConnectionsFollow {
  readonly #send: (batch: ConnectionsBatch) => void;
  readonly #throttle: ConnectionThrottle;
  readonly #now: () => number;
  #stop: (() => void) | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #stopped = false;

  constructor(
    send: (batch: ConnectionsBatch) => void,
    now: () => number = Date.now,
    options?: ThrottleOptions,
  ) {
    this.#send = send;
    this.#now = now;
    this.#throttle = new ConnectionThrottle(options);
  }

  /**
   * Starts hearing the core through `stop`, the function that ends the core's listener. A follow
   * already stopped ends it at once.
   */
  attach(stop: () => void): void {
    if (this.#stopped) stop();
    else this.#stop = stop;
  }

  /**
   * A batch from the core: sent now within the session's share, otherwise held and merged with
   * the next. A sender that throws never reaches the core.
   */
  hear(batch: ConnectionsBatch): void {
    if (this.#stopped) return;
    const out = this.#throttle.offer(batch, this.#now());
    if (out !== null) this.#deliver(out);
    else this.#arm();
  }

  #deliver(batch: ConnectionsBatch): void {
    try {
      this.#send(batch);
    } catch (error) {
      // The agent's stream is gone or broken; the session's close ends this follow, and why the
      // batch did not go is logged.
      logError(UnexpectedError.from(error, "agent"));
    }
  }

  #arm(): void {
    if (this.#timer !== null) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      if (this.#stopped) return;
      const out = this.#throttle.release(this.#now());
      if (out !== null) this.#deliver(out);
      if (this.#throttle.holding) this.#arm();
    }, this.#throttle.waitMs(this.#now()) ?? 0);
  }

  /**
   * Stops the follow: the core's listener ends, a held batch is dropped, and later batches are
   * ignored. Stopping twice is harmless.
   */
  stop(): void {
    this.#stopped = true;
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    this.#stop?.();
    this.#stop = null;
  }
}
