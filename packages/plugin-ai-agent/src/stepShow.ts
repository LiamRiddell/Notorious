/**
 * @module
 * The command behind a step's Show (agent chat step 9, docs/features/agent-chat.md sections 5.11
 * and 12): `app.chat.step.show` looks the step up in this chat, refuses by name what cannot be shown
 * (a step this chat does not have, one that named no blocks or no board), and runs `showStep`, which
 * does the work on the board. A key, the command palette, a row's Show and an agent all end here, so
 * each gets the same answer. What Show could not do is said in the board's own status line, in the
 * words of the catalog, as well as answered, so the row can say it where the person is looking.
 *
 * ```mermaid
 * flowchart LR
 *   ROW["Row: Show"] --> BY["showStepOfChat"]
 *   CMD["app.chat.step.show"] --> LOOK["stepToShow: refuse by name"]
 *   BY --> LOOK
 *   LOOK --> DO["showAndSay"]
 *   DO --> BOARD["showStep: select, fit, halo"]
 *   DO -->|"removed, boardGone"| SAY["the board's status line"]
 * ```
 */
import { PageCommandError } from "@notorious/app/plugin";
import { translate } from "./aiAgentWords.ts";
import { type ChatStore, chatStore } from "./chatStore.ts";
import { findStep, type StepLine } from "./chatSession.ts";
import { type ShowDeps, type ShowOutcome, showStep, windowShowDeps } from "./stepBoard.ts";
import { canShow } from "./stepPhrases.ts";

/**
 * The step `id` of `store`'s chat that can be shown, or a refusal by name: an unknown step, or one
 * that named no blocks on a board (a refused step, a chat outside a board, a call that names no
 * block).
 */
export function stepToShow(id: string, store: ChatStore): StepLine {
  const step = findStep(store.snapshot().session, store.live.snapshot()?.steps ?? null, id);
  if (step === null) throw new PageCommandError("app.chat.step.show: this chat has no such step");
  if (!canShow(step)) {
    throw new PageCommandError("app.chat.step.show: that step named no blocks on a board");
  }
  return step;
}

/**
 * Shows `step` and, when it could not, says why in its board's status line.
 */
export async function showAndSay(step: StepLine, deps: ShowDeps): Promise<ShowOutcome> {
  const outcome = await showStep(step, deps);
  // The status line is the board's own: a host that fails to say is no failure of the answer.
  if (outcome !== "shown") {
    const words = translate(
      outcome === "removed" ? "agentChat.step.removed" : "agentChat.step.boardGone",
    );
    deps.host(step.board ?? "")?.say?.(words);
  }
  return outcome;
}

/**
 * What a row's Show runs: the command's work on the window's own chat, answering what it came to.
 * A step the chat no longer has reads as its board not being available, never as a crash.
 */
export async function showStepOfChat(key: string): Promise<ShowOutcome> {
  try {
    return await showAndSay(stepToShow(key, chatStore), windowShowDeps());
  } catch (error) {
    // A refusal by name is expected; anything else goes to the watchdog. Either way the row reads
    // as a board that is not available.
    if (!(error instanceof PageCommandError)) reportError(error);
    return "boardGone";
  }
}
