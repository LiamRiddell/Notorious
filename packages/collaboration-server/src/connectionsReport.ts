/**
 * @module
 * The message a board worker sends the core after a batch that changed or refused to change
 * connectors (#531, ADR-0201): the board, the change number, at most MAX_CONNECTION_EVENTS events
 * and how many more there were. It goes out on the same port as the board's summaries and
 * activity, and the core reads it through CONNECTIONS_MESSAGE_SCHEMA before keeping anything.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Actor as Board actor
 *   participant Worker as Board worker
 *   participant Core
 *   Actor->>Worker: the batch's connector events, on flush
 *   Worker->>Core: board.connections (board, seq, events, omitted)
 *   Core->>Core: read, keep, tell the page and agents that follow
 * ```
 */
import { BOARD_ID_PATTERN, CONNECTION_EVENT, MAX_CONNECTION_EVENTS } from "@notorious/protocol";
import type { ConnectionsBatch } from "@notorious/protocol";
import { list, literal, number, object, text } from "@notorious/validation";

/**
 * The type of the message a batch's connector events go out in.
 */
export const CONNECTIONS_MESSAGE = "board.connections";

/**
 * What the worker sends.
 */
export const CONNECTIONS_MESSAGE_SCHEMA = object({
  type: literal(CONNECTIONS_MESSAGE),
  board: text({ max: 26, pattern: BOARD_ID_PATTERN }),
  seq: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
  events: list(CONNECTION_EVENT, { max: MAX_CONNECTION_EVENTS }),
  omitted: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
});

/**
 * The message reporting `batch`.
 */
export function connectionsMessage(
  batch: ConnectionsBatch,
): ConnectionsBatch & { readonly type: typeof CONNECTIONS_MESSAGE } {
  return { type: CONNECTIONS_MESSAGE, ...batch };
}
