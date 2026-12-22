/**
 * @module
 * A board's summary for the vault home's board cards: how many notes and blocks it holds and
 * when it was last edited ("6 notes, edited 2 hours ago"). The board worker works it out
 * (@notorious/collaboration-server, boardSummary.ts); the core keeps it in this device's app
 * state, so the home shows it without opening every board, and reads it back here. It is a
 * device's cache, rebuilt by opening the board, and never synced.
 */
import {
  type BoardSummary,
  MAX_TILES,
  SUMMARY_MESSAGE_SCHEMA,
  type SummaryTile,
} from "@notorious/collaboration-server";
import { SUMMARY_TILE } from "@notorious/protocol";
import { check, checkJson, number, ownField, unknownValue } from "@notorious/validation";

export {
  type BoardSummary,
  MAX_TILES,
  summarize,
  type SummaryTile,
  TILE_TONES,
  tilesOf,
  type TileTone,
} from "@notorious/collaboration-server";

/**
 * Tiles read back from a stored summary: anything malformed is left out.
 */
export function readTiles(value: unknown): SummaryTile[] {
  if (!Array.isArray(value)) return [];
  // Each tile is read through the Core API's own model, so one malformed tile drops only itself.
  return value.slice(0, MAX_TILES).flatMap((item) => {
    const tile = check(SUMMARY_TILE, item);
    return tile.ok ? [tile.value] : [];
  });
}

/**
 * A count in a summary: a whole number, zero or more.
 */
const COUNT = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * The app state key a board's summary is kept under (a setting key: letters and digits).
 */
export function summaryKey(board: string): string {
  return `boardSummary.b${board.toLowerCase().replace(/[^a-z0-9]/g, "")}`;
}

/**
 * The longest stored summary read back: forty tiles and the counts fit well inside it.
 */
export const MAX_SUMMARY_LENGTH = 8_000;

/**
 * A stored summary, read defensively: anything malformed reads as no summary.
 */
export function readSummary(value: unknown): BoardSummary | null {
  if (typeof value !== "string" || value.length > MAX_SUMMARY_LENGTH) return null;
  const read = checkJson(unknownValue(), value);
  return read.ok ? readSummaryFields(read.value) : null;
}

/**
 * A summary held as a value (parsed from app state, or sent by a board worker), read
 * defensively: anything malformed reads as no summary, and an edit time that is not a time
 * reads as none.
 */
export function readSummaryFields(value: unknown): BoardSummary | null {
  if (Array.isArray(value)) return null;
  const blocks = check(COUNT, ownField(value, "blocks"));
  const notes = check(COUNT, ownField(value, "notes"));
  if (!blocks.ok || !notes.ok) return null;
  const editedAt = ownField(value, "editedAt");
  const time = typeof editedAt === "string" && editedAt.length <= 40 &&
      !Number.isNaN(Date.parse(editedAt))
    ? editedAt
    : null;
  return {
    blocks: blocks.value,
    notes: notes.value,
    editedAt: time,
    tiles: readTiles(ownField(value, "tiles")),
  };
}

/**
 * A summary a board worker sent for `board` (`SummaryMessage` in
 * @notorious/collaboration-server), read through its schema: anything malformed, or for
 * another board, reads as null. `edited` says whether the board changed, rather than only
 * opened.
 */
export function readSummaryMessage(
  value: unknown,
  board: string,
): { readonly summary: BoardSummary; readonly edited: boolean } | null {
  const result = check(SUMMARY_MESSAGE_SCHEMA, value, "summary");
  if (!result.ok || result.value.board !== board) return null;
  return { summary: result.value.summary, edited: result.value.edited };
}
