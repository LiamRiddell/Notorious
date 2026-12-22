/**
 * @module
 * The boards the chat can reach (agent chat step 4): the window's one chat layer is not part of any
 * board, but docking it beside a board asks that board for its end strip (`reserveEnd`,
 * `releaseEnd`, ADR-0533). Each open board's part of the plugin registers the board's host here
 * while it lives, and the layer finds the one on screen by the board id its screen frame names. A
 * host is held only while its part is open, so a board that closed is never asked.
 */
import type { BoardPartHost } from "@notorious/app/plugin";

/**
 * The most boards held at once; a window shows one, so this only bounds a caller that opens
 * boards without end.
 */
export const MAX_CHAT_BOARDS = 16;

/**
 * What the chat asks of a board: its id, its blocks (kind and place, no text) and its camera for the
 * context chips, the end strip and the halo, and for a step's Show the names of a few blocks, the
 * way to select them, the registered command that frames them and the status line.
 */
export type ChatBoard =
  & Pick<BoardPartHost, "board" | "reserveEnd" | "releaseEnd" | "halo">
  & Partial<
    Pick<
      BoardPartHost,
      | "blocks"
      | "camera"
      | "viewport"
      | "call"
      | "follow"
      | "blockText"
      | "select"
      | "command"
      | "say"
    >
  >;

/**
 * The boards that are open, in the order they opened.
 */
const BOARDS = new Set<ChatBoard>();

/**
 * Who hears that a board came or went, and how many times that has happened.
 */
const LISTENERS = new Set<() => void>();
let version = 0;

/**
 * Tells the listeners that the set of boards changed.
 */
function changed(): void {
  version += 1;
  for (const listener of [...LISTENERS]) listener();
}

/**
 * Calls `listener` whenever a board registers or leaves; answers the function that stops it.
 */
export function subscribeChatBoards(listener: () => void): () => void {
  LISTENERS.add(listener);
  return () => void LISTENERS.delete(listener);
}

/**
 * A number that changes whenever the set of boards does, for a store hook to compare.
 */
export function chatBoardsVersion(): number {
  return version;
}

/**
 * Registers `host` as an open board the chat can dock beside; answers the function that takes it
 * back, which is safe to call twice. A board past the limit is not held, so it is never docked
 * beside (it still works as a board).
 */
export function registerChatBoard(host: ChatBoard): () => void {
  if (BOARDS.size >= MAX_CHAT_BOARDS) return () => {};
  BOARDS.add(host);
  changed();
  return () => {
    if (BOARDS.delete(host)) changed();
  };
}

/**
 * The open board whose id is `id`, or null when none is (a screen with no canvas, a board still
 * opening). The id is read now, since a host's id may not be known when its part is made.
 */
export function chatBoardFor(id: string | null): ChatBoard | null {
  if (id === null) return null;
  for (const board of BOARDS) {
    if (board.board() === id) return board;
  }
  return null;
}

/**
 * How many boards are held, for the tests.
 */
export function chatBoardCount(): number {
  return BOARDS.size;
}
