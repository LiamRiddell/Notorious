/**
 * @module
 * How the core remembers where a chat's turns are in the vault (ADR-0670, issue #3928). A turn of a
 * chat on a board is kept in a vault thread as it runs; the core tells this memory when the thread
 * holds the question and again when the turn has ended, so a page that reloaded can read the board's last
 * conversation back. Only ids pass through here: no word of the conversation and no key.
 */
import { loggedFallback } from "@notorious/validation/errorReports";

/**
 * A turn of a chat on a board, named by the thread the core kept it in.
 */
export interface ChatTurnLink {
  readonly board: string;
  readonly chat: string;
  readonly thread: string;
}

/**
 * How the core remembers where a chat's turns are in the vault.
 */
export interface ChatTurnLinks {
  /**
   * The turn's thread holds the person's question and the turn has not ended.
   */
  readonly begin: (turn: ChatTurnLink) => Promise<unknown>;
  /**
   * The turn ended, with its end in its thread.
   */
  readonly end: (turn: ChatTurnLink) => Promise<unknown>;
}

/**
 * Tells `links` that a turn began or ended, when there is a board, a chat the page named and a
 * thread to name. Answers whether it was told; a failure is logged and never fails the run.
 */
export async function tellChatTurn(
  links: ChatTurnLinks | undefined,
  which: "begin" | "end",
  turn: {
    readonly board: string | null;
    readonly chat?: string | undefined;
    readonly thread: string | null;
  },
): Promise<boolean> {
  const { board, chat, thread } = turn;
  if (links === undefined || board === null || chat === undefined || thread === null) return false;
  return await links[which]({ board, chat, thread }).then(
    () => true,
    (error) => loggedFallback(error, false, "core"),
  );
}
