/**
 * @module
 * The message a board worker sends the core after each batch of changes: every change the
 * board actor committed in it, with who made it, the thread it belongs to, its note and the
 * blocks it touched (docs/architecture/core.md, step 10). It goes out on the same port as the
 * board's summaries, and the core reads it through ACTIVITY_MESSAGE_SCHEMA before keeping
 * anything, since a worker's message is input like any other.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Actor as Board actor
 *   participant Worker as Board worker
 *   participant Core
 *   Actor->>Worker: the batch's changes, on flush
 *   Worker->>Core: board.activity (board, changes)
 *   Core->>Core: read, number, keep in the vault's stream
 * ```
 */
import { ACTIVITY_CHANGE, type ActivityChange, BOARD_ID_PATTERN } from "@notorious/protocol";
import { list, literal, object, text } from "@notorious/validation";

/**
 * The type of the message a batch's changes go out in.
 */
export const ACTIVITY_MESSAGE = "board.activity";

/**
 * The most changes one message carries. A batch holds what the actor committed in one flush,
 * and each writer's rate limit keeps that far below this.
 */
export const MAX_ACTIVITY_CHANGES = 1_000;

/**
 * What the worker sends: the board, and the changes one batch committed, oldest first.
 */
export const ACTIVITY_MESSAGE_SCHEMA = object({
  type: literal(ACTIVITY_MESSAGE),
  board: text({ max: 26, pattern: BOARD_ID_PATTERN }),
  changes: list(ACTIVITY_CHANGE, { max: MAX_ACTIVITY_CHANGES }),
});

/**
 * The message reporting `changes` on `board`, the newest MAX_ACTIVITY_CHANGES of them when a
 * batch held more.
 */
export function activityMessage(
  board: string,
  changes: readonly ActivityChange[],
): { readonly type: typeof ACTIVITY_MESSAGE; board: string; changes: ActivityChange[] } {
  return { type: ACTIVITY_MESSAGE, board, changes: changes.slice(-MAX_ACTIVITY_CHANGES) };
}
