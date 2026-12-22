/**
 * @module
 * The boards shown lately in each vault, kept across a restart (ADR-0279): what the Go to panel's
 * Recent row draws. It is the device's own state, kept in app state beside the board the window
 * last showed, never in the vault and never synced. The page tells the core which board it shows
 * with `app.board.shown`; the core keeps the newest first, at most `MAX_RECENT_BOARDS`, and the
 * app snapshot names them on the vault. What is read back is checked: text that is not JSON, of
 * another version, shaped otherwise or past its bounds reads as none, and an id the vault no
 * longer holds is left out when the snapshot is made.
 *
 * ```mermaid
 * flowchart LR
 *   SHOWN["app.board.shown B"] --> PUT["putFirst: B first, once, cut to 12"]
 *   PUT --> KEEP["app state: vault.recent.v<id>"]
 *   KEEP --> READ["readRecentBoards: checked, bounded"]
 *   READ --> HELD["only boards the vault still holds"]
 *   HELD --> SNAPSHOT["the snapshot's vault.recentBoards"]
 * ```
 */
import { BOARD_ID_PATTERN } from "@notorious/protocol";
import { check, checkJson, list, number, object, text, unknownValue } from "@notorious/validation";

/**
 * The most boards kept for a vault (the panel draws eight; the rest outlast boards deleted since).
 */
export const MAX_RECENT_BOARDS = 12;

/**
 * The version of the kept text.
 */
export const RECENT_BOARDS_VERSION = 1;

/**
 * The longest kept text read back: twelve ids in JSON fit well inside it.
 */
export const MAX_RECENT_LENGTH = 1_000;

/**
 * The app state key a vault's recent boards are kept under (a setting key: its parts start with
 * a lower case letter, and a vault id with a digit).
 */
export function recentBoardsSetting(vault: string): string {
  return `vault.recent.v${vault}`;
}

const KEPT = object({
  version: number({ min: 1, max: 1_000_000, whole: true }),
  boards: list(text({ max: 26, pattern: BOARD_ID_PATTERN }), { max: MAX_RECENT_BOARDS }),
});

/**
 * The boards as they are kept: JSON text.
 */
export function writeRecentBoards(boards: readonly string[]): string {
  return JSON.stringify({ version: RECENT_BOARDS_VERSION, boards });
}

/**
 * Kept boards, read defensively: anything malformed (not text, oversized, not JSON, of another
 * version, a list past its bound, an id that is not a board id) reads as none. A board named
 * twice is read once, at its first place.
 */
export function readRecentBoards(value: unknown): string[] {
  if (typeof value !== "string" || value.length > MAX_RECENT_LENGTH) return [];
  // Text that is not JSON reads as nothing kept.
  const json = checkJson(unknownValue(), value);
  if (!json.ok) return [];
  const parsed = json.value;
  const read = check(KEPT, parsed);
  if (!read.ok || read.value.version !== RECENT_BOARDS_VERSION) return [];
  return [...new Set(read.value.boards)];
}

/**
 * `board` first among `boards`, once, cut to `MAX_RECENT_BOARDS`.
 */
export function putFirst(boards: readonly string[], board: string): string[] {
  return [board, ...boards.filter((other) => other !== board)].slice(0, MAX_RECENT_BOARDS);
}
