/**
 * @module
 * What the card's and the summary's buttons run (agent chat step 10): each press is the registered
 * view command, run on the window's own chat, so a button, a key and the palette end in one place. A
 * command the chat refuses by name (a card that ended an instant ago, a turn it no longer has) is the
 * chat's own calm state and says nothing more; anything else goes to the page's watchdog.
 */
import { PageCommandError, useAppStore } from "@notorious/app/plugin";
import { translate } from "./aiAgentWords.ts";
import type { CardChoice } from "./approvalCard.tsx";
import { runChatCommand } from "./chatRun.ts";
import type { TurnActions } from "./turnSummary.tsx";

/**
 * Runs the chat command `name` with `input` for a press; a refusal by name is expected.
 */
export function pressChat(name: string, input: Readonly<Record<string, unknown>>): void {
  try {
    runChatCommand(name, input);
  } catch (error) {
    if (!(error instanceof PageCommandError)) reportError(error);
  }
}

/**
 * The commands a card's button runs, for the request it carries.
 */
export function answerCard(request: string, choice: CardChoice): void {
  if (choice === "deny") pressChat("app.chat.deny", { request });
  else pressChat("app.chat.approve", { request, scope: choice });
}

/**
 * The summary row's buttons, as the window's own commands.
 */
export const TURN_ACTIONS: TurnActions = Object.freeze({
  undo: (turn: string) => pressChat("app.chat.turn.undo", { turn }),
  redo: (turn: string) => pressChat("app.chat.turn.redo", { turn }),
  show: (turn: string) => pressChat("app.chat.turn.show", { turn }),
});

/**
 * The name of the board `board` as the vault's tree names it, or "this board" for one it does not
 * hold (a chat outside a board, a board removed since). Read again when the tree changes.
 */
export function useBoardName(board: string | null | undefined): string {
  const name = useAppStore((state) =>
    board === null || board === undefined
      ? null
      : state.app?.entries.find((entry) => entry.kind === "board" && entry.documentId === board)
        ?.name ?? null
  );
  return name === null || name === "" ? translate("agentChat.approval.boardFallback") : name;
}
