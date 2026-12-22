/**
 * @module
 * The address of blocks on a board (#225, ADR-0118): `notorious://boards/{board}/blocks/{ids}`,
 * the ids joined by commas, at most BLOCK_LINK_MAX_IDS. Copy link writes one, Go to block and an
 * agent's resource read one, and this is the only place one is read or written: anything else,
 * whatever it looks like, is refused. The board is a vault document id and each block an item
 * id, so a link carries only ASCII letters, digits, `_`, `-`, `,`, `/` and `:`; a look-alike
 * character, an extra part, a query, a fragment, a dot segment or a doubled id is not a link.
 *
 * ```mermaid
 * flowchart LR
 *   TEXT["Text: pasted, typed, an agent's URI"] --> READ["readBlockLink"]
 *   READ -->|"exactly the form"| LINK["{ board, blocks }"]
 *   READ -->|"anything else"| NONE["undefined"]
 *   LINK --> FORMAT["formatBlockLink"] --> TEXT
 * ```
 */
import { BOARD_ID_PATTERN, ITEM_ID_PATTERN } from "./collaboration.ts";

/**
 * The scheme and path before the board's id.
 */
export const BLOCK_LINK_PREFIX = "notorious://boards/";

/**
 * The most blocks one link names.
 */
export const BLOCK_LINK_MAX_IDS = 100;

/**
 * The longest a link can be: the prefix, a board id, `/blocks/` and the most ids at their
 * longest with their commas.
 */
export const BLOCK_LINK_MAX_LENGTH = BLOCK_LINK_PREFIX.length + 26 + 8 + BLOCK_LINK_MAX_IDS * 65;

/**
 * Blocks on a board, as a link names them.
 */
export interface BlockLink {
  readonly board: string;
  readonly blocks: readonly string[];
}

/**
 * The form a link takes: the board's id, `/blocks/`, then the ids, nothing before or after.
 */
const FORM = /^notorious:\/\/boards\/([0-9A-HJKMNP-TV-Z]{26})\/blocks\/([A-Za-z0-9_,-]+)$/;

/**
 * The link `text` names, or undefined for anything that is not exactly one. Surrounding
 * whitespace, as a paste carries, is allowed.
 */
export function readBlockLink(text: unknown): BlockLink | undefined {
  if (typeof text !== "string" || text.length > BLOCK_LINK_MAX_LENGTH + 64) return undefined;
  const match = FORM.exec(text.trim());
  const board = match?.[1];
  const list = match?.[2];
  if (board === undefined || list === undefined || !BOARD_ID_PATTERN.test(board)) return undefined;
  const blocks = list.split(",");
  if (blocks.length > BLOCK_LINK_MAX_IDS) return undefined;
  if (!blocks.every((id) => ITEM_ID_PATTERN.test(id))) return undefined;
  if (new Set(blocks).size !== blocks.length) return undefined;
  return Object.freeze({ board, blocks: Object.freeze(blocks) });
}

/**
 * A board's own address, `notorious://boards/{board}` (#1882): what an agent's resource names and
 * a board's copied link holds, nothing before or after but a trailing slash and surrounding space.
 */
const BOARD_FORM = /^notorious:\/\/boards\/([0-9A-HJKMNP-TV-Z]{26})\/?$/;

/**
 * The board `text` names as a board's own address, or undefined for anything that is not exactly
 * one: a block link, an extra part, a query, a look-alike character or another scheme.
 */
export function readBoardAddress(text: unknown): string | undefined {
  if (typeof text !== "string" || text.length > BLOCK_LINK_PREFIX.length + 26 + 64) {
    return undefined;
  }
  const board = BOARD_FORM.exec(text.trim())?.[1];
  return board !== undefined && BOARD_ID_PATTERN.test(board) ? board : undefined;
}

/**
 * The address of a whole board, `notorious://boards/{board}`, as Copy board link writes it and
 * `readBoardAddress` reads it back to the same board; undefined when `board` is not a board id.
 */
export function formatBoardAddress(board: string): string | undefined {
  return typeof board === "string" && BOARD_ID_PATTERN.test(board)
    ? `${BLOCK_LINK_PREFIX}${board}`
    : undefined;
}

/**
 * The link to `blocks` on `board`: each id once, in order, at most BLOCK_LINK_MAX_IDS; undefined
 * when the board or an id is not one, or no block is named.
 */
export function formatBlockLink(board: string, blocks: readonly string[]): string | undefined {
  const ids = [...new Set(blocks)].slice(0, BLOCK_LINK_MAX_IDS);
  if (!BOARD_ID_PATTERN.test(board) || ids.length === 0) return undefined;
  if (!ids.every((id) => typeof id === "string" && ITEM_ID_PATTERN.test(id))) return undefined;
  return `${BLOCK_LINK_PREFIX}${board}/blocks/${ids.join(",")}`;
}
