/**
 * @module
 * The address of a comment thread on a board (#1834, ADR-0508): `notorious://boards/{board}/
 * comments/{thread}`, the block link's own scheme and board part (`blockLink.ts`) with `comments`
 * where a block link has `blocks`, and one thread id where it has a list. Copy link to thread writes
 * one, following a link reads one, and this is the only place one is read or written: anything else
 * is refused. The board is a vault document id and the thread an item id, so a link carries only
 * ASCII letters, digits, `_`, `-`, `/` and `:`; a look-alike character, an extra part, a query, a
 * fragment, a dot segment or a list of threads is not a link.
 *
 * ```mermaid
 * flowchart LR
 *   TEXT["Text: pasted, a link's address, an agent's URI"] --> READ["readCommentLink"]
 *   READ -->|"exactly the form"| LINK["{ board, thread }"]
 *   READ -->|"anything else"| NONE["undefined"]
 *   LINK --> FORMAT["formatCommentLink"] --> TEXT
 * ```
 */
import { BOARD_ID_PATTERN, ITEM_ID_PATTERN } from "./collaboration.ts";

/**
 * The scheme and path before the board's id: the same as a block link's.
 */
const PREFIX = "notorious://boards/";

/**
 * The longest a comment link can be: the prefix, a board id, `/comments/` and a thread id at its
 * longest.
 */
export const COMMENT_LINK_MAX_LENGTH = PREFIX.length + 26 + 10 + 64;

/**
 * A comment thread on a board, as a link names it.
 */
export interface CommentLink {
  readonly board: string;
  readonly thread: string;
}

/**
 * The form a link takes: the board's id, `/comments/`, then one thread id, nothing before or after.
 */
const FORM = /^notorious:\/\/boards\/([0-9A-HJKMNP-TV-Z]{26})\/comments\/([A-Za-z0-9_-]{1,64})$/;

/**
 * The link `text` names, or undefined for anything that is not exactly one. Surrounding whitespace,
 * as a paste carries, is allowed.
 */
export function readCommentLink(text: unknown): CommentLink | undefined {
  if (typeof text !== "string" || text.length > COMMENT_LINK_MAX_LENGTH + 64) return undefined;
  const match = FORM.exec(text.trim());
  const board = match?.[1];
  const thread = match?.[2];
  if (board === undefined || thread === undefined) return undefined;
  if (!BOARD_ID_PATTERN.test(board) || !ITEM_ID_PATTERN.test(thread)) return undefined;
  return Object.freeze({ board, thread });
}

/**
 * The link to `thread` on `board`; undefined when the board or the thread is not an id.
 */
export function formatCommentLink(board: string, thread: string): string | undefined {
  if (typeof board !== "string" || typeof thread !== "string") return undefined;
  if (!BOARD_ID_PATTERN.test(board) || !ITEM_ID_PATTERN.test(thread)) return undefined;
  return `${PREFIX}${board}/comments/${thread}`;
}
