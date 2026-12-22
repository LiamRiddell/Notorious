/**
 * @module
 * What the person does about the agent's changes (agent chat step 10, ADR-0541, ADR-0542,
 * docs/features/agent-chat.md sections 5.12, 5.13 and 12): answer the approval card
 * (`app.chat.approve`, `app.chat.deny`), take a whole turn back and give it back
 * (`app.chat.turn.undo`, `app.chat.turn.redo`), show what a turn changed, and turn asking back on
 * (`app.chat.ask`). Each is a view command the page runs and the person's alone: none is offered
 * to an agent, and the core's own commands under them (`app.agent.run.answer`,
 * `app.agent.turn.undo`, `app.agent.turn.redo`) are app commands, which are never MCP tools.
 *
 * A request or a turn that is not the chat's is refused by name with nothing changed. A call to the
 * core that is refused is the chat's own calm state (the card has ended, Undo is unavailable); one
 * the core never answered leaves the summary as it was, with a line saying the change was not made,
 * and the failure goes to the page's watchdog.
 *
 * ```mermaid
 * flowchart LR
 *   CARD["Allow, Don't allow"] --> ANSWER["answerApproval"]
 *   ANSWER -->|"the live card waits under this id"| CORE["app.agent.run.answer"]
 *   SUMMARY["Undo, Redo"] --> STEP["stepTurn"]
 *   STEP -->|"the chat's own turn"| TURN["app.agent.turn.undo, redo"]
 *   TURN --> STATE["setSummary: undone, partly, unavailable"]
 *   SHOW["Show"] --> BOARD["select and ring the blocks the turn named"]
 * ```
 */
import {
  AGENT_APPROVAL_ANSWERED,
  AGENT_TURN_STEPPED,
  type AgentTurnStepped,
} from "@notorious/protocol/agentTurn";
import { BridgeError, PageCommandError, unlessCoreFailed } from "@notorious/app/plugin";
import { type ChatLine, lineOfTurn, type StepLine, type SummaryState } from "./chatSession.ts";
import type { ChatStore } from "./chatStore.ts";
import type { SendDeps } from "./chatSend.ts";
import { translate } from "./aiAgentWords.ts";
import { MAX_SHOWN, type ShowDeps, type ShowOutcome } from "./stepBoard.ts";
import { showAndSay } from "./stepShow.ts";

/**
 * What the person answers a card.
 */
export type CardAnswer = "once" | "chat" | "deny";

/**
 * Hands the page's watchdog a failure of a call to the core that is not one of the core's refusals.
 */
function reportUnexpected(error: unknown): void {
  try {
    unlessCoreFailed(error, undefined);
  } catch (unexpected) {
    reportError(unexpected);
  }
}

/**
 * Answers the card of the run that is going on. Refused by name, with nothing sent, when no card of
 * this chat waits under `request` (another chat's, one answered already, one that ended): the card
 * is looked up in what this window follows, never taken from the input. A core that refuses (the
 * run ended an instant before) is no failure: the card's own events say how it ended.
 */
export function answerApproval(
  store: ChatStore,
  deps: SendDeps,
  request: string,
  answer: CardAnswer,
): Promise<void> {
  const live = store.live.snapshot();
  const card = live?.approval ?? null;
  if (live === null || card === null || card.request !== request || card.status !== "waiting") {
    throw new PageCommandError("app.chat.approve: no approval of this chat waits under that id");
  }
  const commands = deps.commands();
  if (commands === null) {
    throw new PageCommandError("app.chat.approve: the app cannot reach the agent now");
  }
  // Allow for this chat is the chat's own word from now on, so the way back is shown at once, before
  // the core has confirmed it; a card the core then refuses to answer leaves the line and its way back.
  if (answer === "chat") store.setAsk("chat", false);
  return commands.command(
    "app.agent.run.answer",
    { run: live.run, request, answer },
    AGENT_APPROVAL_ANSWERED,
  ).then(() => undefined, reportUnexpected);
}

/**
 * Takes the turn `turn` of this chat back (`undo`) or gives it back. Refused by name for a turn
 * this chat did not have, or one already being stepped; a refusal of the core is the summary's own
 * state, and a core that never answered leaves it as it was.
 */
export function stepTurn(
  store: ChatStore,
  deps: SendDeps,
  turn: string,
  undo: boolean,
): Promise<void> {
  const name = undo ? "app.chat.turn.undo" : "app.chat.turn.redo";
  const line = lineOfTurn(store.snapshot().session, turn);
  const found = line === null
    ? undefined
    : store.snapshot().session.lines.find((each) => each.id === line);
  const summary = found === undefined || found.kind === "person" ? undefined : found.turn?.summary;
  if (line === null || summary === undefined) {
    throw new PageCommandError(`${name}: this chat has no such turn`);
  }
  if (undo ? summary.state !== "changed" : summary.state !== "undone") {
    throw new PageCommandError(`${name}: that turn is ${summary.state} now`);
  }
  const commands = deps.commands();
  if (commands === null) throw new PageCommandError(`${name}: the app cannot reach the agent now`);
  store.setSummary(line, { state: undo ? "undoing" : "redoing" });
  return commands.command(
    undo ? "app.agent.turn.undo" : "app.agent.turn.redo",
    { turn },
    AGENT_TURN_STEPPED,
  ).then(
    (done) => store.setSummary(line, summaryAfter(undo, done)),
    (error: unknown) => {
      // The core refused (it no longer knows the turn, or the history moved on): Undo or Redo is
      // not available, said in plain words. One it never answered leaves the summary as it was.
      const refused = error instanceof BridgeError && error.reached;
      store.setSummary(line, refused ? { state: "unavailable" } : unchanged(undo));
      reportUnexpected(error);
    },
  );
}

/**
 * The summary as it was, with a note that the step was not made.
 */
function unchanged(undo: boolean): SummaryState {
  return undo ? { state: "changed", refused: true } : { state: "undone", kept: 0, refused: true };
}

/**
 * The summary after the core answered an Undo or a Redo.
 */
function summaryAfter(undo: boolean, done: AgentTurnStepped): SummaryState {
  if (done.refused !== null) return unchanged(undo);
  if (undo) return { state: "undone", kept: done.kept };
  return { state: "changed" };
}

/**
 * What an id looks like: letters, digits, dashes and underscores, as the board's own ids are.
 */
const PLAIN_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * The step that stands for everything a turn named or made: the ids the core listed for the turn,
 * then its done steps' blocks, once each, at most `MAX_SHOWN`, on the turn's board; null when the
 * turn named none.
 */
export function stepOfTurn(line: ChatLine): StepLine | null {
  if (line.kind === "person" || line.turn === undefined) return null;
  const ids = new Set<string>();
  // The core's list has the blocks a call made, which no call's arguments name.
  for (const id of line.turn.ids ?? []) {
    if (PLAIN_ID.test(id) && ids.size < MAX_SHOWN) ids.add(id);
  }
  // The steps that were done and named blocks add theirs, and the first one's board is the fallback
  // for a core that did not say the turn's board.
  let board: string | null = line.turn.board === "" ? null : line.turn.board;
  for (const step of line.steps) {
    if (step.state !== "done" || step.about === undefined) continue;
    board ??= step.board ?? null;
    for (const id of step.about.ids) if (ids.size < MAX_SHOWN) ids.add(id);
  }
  if (board === null || ids.size === 0) return null;
  return {
    id: `turn-${line.turn.turn}`,
    name: "call_tool",
    state: "done",
    board,
    about: {
      tool: "turn",
      title: "",
      ids: [...ids],
      total: ids.size,
      label: "",
      kind: "",
      kinds: [],
      names: [],
    },
  };
}

/**
 * Shows the blocks a turn changed that are still on its board: the board opens if it is not on
 * screen, the blocks are selected, framed and ringed. A turn that named no block, a board that is
 * gone and blocks all removed since are said in words, never thrown; a turn with nothing to point
 * at says so in its board's status line, so Show is never a press that does nothing.
 */
export async function showTurn(
  store: ChatStore,
  turn: string,
  deps: ShowDeps,
): Promise<ShowOutcome> {
  const session = store.snapshot().session;
  const line = lineOfTurn(session, turn);
  const found = line === null ? undefined : session.lines.find((each) => each.id === line);
  const step = found === undefined ? null : stepOfTurn(found);
  if (step === null) {
    const board = found === undefined || found.kind === "person" ? undefined : found.turn?.board;
    deps.host(board ?? "")?.say?.(translate("agentChat.turn.showNone"));
    return "boardGone";
  }
  return await showAndSay(step, deps);
}
