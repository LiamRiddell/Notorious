/**
 * @module
 * The message a board worker sends the core to save a board's relationship index (#1270): the
 * board and the file's bytes, 2 seconds after the index last changed and when the board closes.
 * It goes out on the same port as the board's summaries and activity; the board worker has no
 * file access, so the core writes the bytes to `relationships/<vault id>/<board id>.relationships`
 * in the app data folder, after reading the message through RELATIONSHIPS_MESSAGE_SCHEMA.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Actor as Board actor
 *   participant Worker as Board worker
 *   participant Core
 *   Actor->>Worker: the index's bytes, after a pause
 *   Worker->>Core: board.relationships (board, bytes)
 *   Core->>Core: write beside the file, rename over it
 * ```
 */
import { MAX_RELATIONSHIP_FILE_BYTES } from "@notorious/model";
import { BOARD_ID_PATTERN } from "@notorious/protocol";
import { bytes, check, literal, object, text } from "@notorious/validation";

/**
 * The type of the message a board's relationship index goes out in to be saved.
 */
export const RELATIONSHIPS_MESSAGE = "board.relationships";

/**
 * What the worker sends.
 */
export const RELATIONSHIPS_MESSAGE_SCHEMA = object({
  type: literal(RELATIONSHIPS_MESSAGE),
  board: text({ max: 26, pattern: BOARD_ID_PATTERN }),
  bytes: bytes({ max: MAX_RELATIONSHIP_FILE_BYTES }),
});

/**
 * The message saving `bytes` for `board`.
 */
export function relationshipsMessage(
  board: string,
  file: Uint8Array,
): {
  readonly type: typeof RELATIONSHIPS_MESSAGE;
  readonly board: string;
  readonly bytes: Uint8Array;
} {
  return { type: RELATIONSHIPS_MESSAGE, board, bytes: file };
}

/**
 * The bytes a board worker's message asks the core to save for `board`, or null when it is not
 * that message or names another board.
 */
export function readRelationshipsMessage(value: unknown, board: string): Uint8Array | null {
  const read = check(RELATIONSHIPS_MESSAGE_SCHEMA, value, "relationships");
  if (!read.ok || read.value.board !== board) return null;
  return read.value.bytes;
}
