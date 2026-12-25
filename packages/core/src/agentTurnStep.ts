/**
 * @module
 * Taking a whole turn of the built-in agent back, and giving it back (agent chat step 10, ADR-0542,
 * docs/features/agent-chat.md section 5.13). Undo is the board writer's author undo
 * (`vault.board.writer.undo`, ADR-0245) scoped to the turn's thread, so it puts back exactly what
 * the agent changed in that turn and keeps every part another writer changed since, which it counts
 * and the chat names. It runs as one change by the person (or two when tags, a link card's size
 * or a changed block's lock go back), so the person's own Undo can also take it back. Redo is
 * that step taken back, and is allowed only while the Undo is still the last step of the person's history, so Redo can never undo something else:
 * the depth and the label the history showed right after the Undo must be what it shows now.
 *
 * The page names a turn and nothing else. The core looks the board and the author up from what it
 * ran in that window, so a hostile id, another window's turn, or an author that is not the agent
 * never reaches the writer.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Page
 *   participant Core
 *   participant Writer as Board writer
 *   Page->>Core: app.agent.turn.undo (turn)
 *   Core->>Core: find the turn: board and author
 *   Core->>Writer: author undo, scoped to the turn's thread
 *   Writer-->>Core: put back, kept, or refused
 *   Core->>Core: note the person's history after
 *   Page->>Core: app.agent.turn.redo (turn)
 *   Core->>Core: still the last step? else refused
 *   Core->>Writer: the person's undo, once for each step
 * ```
 */
import { InvalidOperationError } from "@notorious/validation/errors";
import type { BoardAuthorUndoView, WriteResultView } from "@notorious/protocol";
import type { AgentTurnStepped } from "@notorious/protocol/agentTurn";
import { ownField } from "@notorious/validation";
import type { AgentRuns } from "./agentRuns.ts";
import { approvalAnswerOf } from "./agentRunInput.ts";
import type { AgentTurns, HistoryMark } from "./agentTurns.ts";
import type { StepDepth } from "./personHistory.ts";

/**
 * What stepping a turn needs from the core.
 */
export interface TurnStepDeps {
  readonly turns: AgentTurns;
  readonly window: string;
  readonly turn: string;
  /**
   * True to take the turn back, false to give it back.
   */
  readonly undo: boolean;
  /**
   * Plans and runs (`run`) the author undo of `author` on `board`, scoped to `thread`.
   */
  readonly undoAuthor: (
    board: string,
    author: string,
    thread: string,
    run: boolean,
  ) => Promise<BoardAuthorUndoView>;
  /**
   * The person's undo and redo depth on `board`.
   */
  readonly depth: (board: string) => Promise<StepDepth>;
  /**
   * One step of the person's history on `board`.
   */
  readonly step: (board: string, direction: "undo" | "redo") => Promise<WriteResultView>;
}

/**
 * The longest reason told to the page, in characters.
 */
const MAX_REASON = 400;

/**
 * The answer when nothing happened and nothing was refused.
 */
function nothing(): AgentTurnStepped {
  return { done: false, blocks: 0, kept: 0, nothing: true, refused: null };
}

/**
 * The answer when the board refused, with the reason cut.
 */
function refused(reason: string): AgentTurnStepped {
  return {
    done: false,
    blocks: 0,
    kept: 0,
    nothing: false,
    refused: reason.slice(0, MAX_REASON),
  };
}

/**
 * Takes a turn back or gives it back, as `deps` says.
 */
export async function stepTurn(deps: TurnStepDeps): Promise<AgentTurnStepped> {
  // A turn found, and held for this one step: a second press while it runs is refused by name.
  deps.turns.find(deps.window, deps.turn);
  if (!deps.turns.claim(deps.window, deps.turn)) {
    throw new InvalidOperationError({
      code: "agent.turn-moved",
      message: "That turn is being undone or redone already",
    });
  }
  try {
    return deps.undo ? await undoTurn(deps) : await redoTurn(deps);
  } finally {
    deps.turns.unclaim(deps.window, deps.turn);
  }
}

/**
 * The person's history as a mark, with how many steps the Undo took.
 */
function markOf(depth: StepDepth, steps: number): HistoryMark {
  return { undo: depth.undo, redo: depth.redo, label: depth.undoLabel ?? null, steps };
}

/**
 * Takes the turn back: a turn already undone is nothing to do, and the plan's `kept` blocks are
 * those another writer changed since, which stay.
 */
async function undoTurn(deps: TurnStepDeps): Promise<AgentTurnStepped> {
  const kept = deps.turns.find(deps.window, deps.turn);
  if (kept.undone !== null) return nothing();
  const before = await deps.depth(kept.board);
  const view = await deps.undoAuthor(kept.board, kept.author, kept.turn, true);
  if (view.refused !== null) return refused(view.refused);
  if (view.nothing || !view.undone) return { ...nothing(), kept: view.kept };
  const after = await deps.depth(kept.board);
  deps.turns.mark(deps.window, deps.turn, markOf(after, Math.max(1, after.undo - before.undo)));
  return {
    done: true,
    blocks: view.blocks + view.connectors,
    kept: view.kept,
    nothing: false,
    refused: null,
  };
}

/**
 * A Redo that was refused after `taken` of its `steps` steps: nothing changes when none was taken;
 * otherwise the turn is partly back, so the note of the person's history is made again as it stands
 * and the steps left are what a later Redo takes, never more.
 */
async function partlyRedone(
  deps: TurnStepDeps,
  taken: number,
  steps: number,
  reason: string,
): Promise<AgentTurnStepped> {
  if (taken > 0) {
    const kept = deps.turns.find(deps.window, deps.turn);
    deps.turns.mark(deps.window, deps.turn, markOf(await deps.depth(kept.board), steps - taken));
  }
  return refused(taken > 0 ? `Part of it was done again: ${reason}` : reason);
}

/**
 * Gives the turn back: only while the Undo is still the last step of the person's history.
 */
async function redoTurn(deps: TurnStepDeps): Promise<AgentTurnStepped> {
  const kept = deps.turns.find(deps.window, deps.turn);
  const mark = kept.undone;
  if (mark === null) return nothing();
  const now = await deps.depth(kept.board);
  if (
    now.undo !== mark.undo || now.redo !== mark.redo || (now.undoLabel ?? null) !== mark.label
  ) {
    throw new InvalidOperationError({
      code: "agent.turn-moved",
      message: "The history moved on since this turn was undone",
    });
  }
  for (let taken = 0; taken < mark.steps; taken++) {
    const result = await deps.step(kept.board, "undo");
    if (!result.ok) return await partlyRedone(deps, taken, mark.steps, result.message);
  }
  deps.turns.mark(deps.window, deps.turn, null);
  return { done: true, blocks: 0, kept: 0, nothing: false, refused: null };
}

/**
 * The commands of a card and a turn that the core answers: answering the approval card, and taking a
 * turn back and giving it back.
 */
export const TURN_COMMANDS: ReadonlySet<string> = new Set([
  "app.agent.run.answer",
  "app.agent.turn.undo",
  "app.agent.turn.redo",
]);

/**
 * What a turn command answers: that the card's answer was taken, or how the turn was stepped.
 */
export type TurnAnswer = { readonly answered: boolean } | AgentTurnStepped;

/**
 * What the turn commands need from the core.
 */
export interface TurnCommandHost extends Omit<TurnStepDeps, "turns" | "turn" | "undo"> {
  readonly runs: Pick<AgentRuns, "answer" | "turns">;
}

/**
 * Runs the turn command `name` with its already read `input`: an answer to the card of a run of
 * `window`, or an Undo or a Redo of a turn the core ran there.
 */
export async function runTurnCommand(
  host: TurnCommandHost,
  name: string,
  input: unknown,
): Promise<TurnAnswer> {
  const text = (key: string): string => {
    const value = ownField(input, key);
    return typeof value === "string" ? value : "";
  };
  if (name === "app.agent.run.answer") {
    host.runs.answer(host.window, text("run"), text("request"), approvalAnswerOf(input));
    return { answered: true };
  }
  const { runs, ...deps } = host;
  return await stepTurn({
    ...deps,
    turns: runs.turns,
    turn: text("turn"),
    undo: name.endsWith(".undo"),
  });
}
