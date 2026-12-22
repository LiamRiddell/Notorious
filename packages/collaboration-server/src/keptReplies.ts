/**
 * @module
 * A writer is told its edit is done only once the edit is kept (ADR-0317). The actor hands each
 * batch of changes to the vault worker before it answers the writer; the board worker's sink
 * answers a promise that settles once the vault worker has the batch in its crash journal or a
 * chunk. This wraps a writer's connection so a `done` sent while that promise is unsettled
 * waits for it, and every message after it to the same writer waits behind it, so the writer
 * still hears everything in the order it was sent.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Actor
 *   participant Held as Kept replies
 *   participant Writer
 *   Actor->>Held: done (batch 7 not yet kept)
 *   Actor->>Held: changes (queued behind the done)
 *   Note over Held: the vault worker keeps batch 7
 *   Held->>Writer: done
 *   Held->>Writer: changes
 * ```
 */
import type { Peer, ServerMessage } from "@notorious/protocol";
import { UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";

/**
 * A connected writer, as the actor sends to it.
 */
export interface KeptClient {
  readonly peer: Peer;
  readonly thread?: string | null;
  readonly grouped?: boolean;
  readonly holder?: string | null;
  send(message: ServerMessage): void;
}

/**
 * `client`, with each `done` held until `unkept()` (the promise of the latest batch not yet
 * kept, or null when every batch is) settles, and every later message held behind it.
 */
export function keptReplies(
  client: KeptClient,
  unkept: () => Promise<void> | null,
): KeptClient {
  let tail: Promise<void> | null = null;
  const deliver = (message: ServerMessage) => {
    try {
      client.send(message);
    } catch (error) {
      // A writer that went away while its answer waited misses it, as it would have anyway; the
      // failure is logged, and the messages behind it still go out.
      logError(UnexpectedError.from(error, "board-worker"));
    }
  };
  const send = (message: ServerMessage) => {
    const wait = message.type === "done" ? unkept() : null;
    if (tail === null && wait === null) {
      client.send(message);
      return;
    }
    const next: Promise<void> = (tail ?? Promise.resolve()).then(() => wait).then(() =>
      deliver(message)
    );
    tail = next;
    void next.then(() => {
      if (tail === next) tail = null;
    });
  };
  return {
    peer: client.peer,
    // Read each time, as the connection's thread; missing reads as none.
    get thread(): string | null {
      return client.thread ?? null;
    },
    // Whether the connection is a host's own that may carry a group link (ADR-0505).
    get grouped(): boolean {
      return client.grouped === true;
    },
    // The session whose locks a grouped connection acts under, or none (ADR-0505).
    get holder(): string | null {
      return client.holder ?? null;
    },
    send,
  };
}
