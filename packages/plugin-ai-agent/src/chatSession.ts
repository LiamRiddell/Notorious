/**
 * @module
 * What a chat holds of its conversation (agent chat step 6, docs/features/agent-chat.md sections
 * 3.2 and 5.8 to 5.10): the lines of the transcript, oldest first, and the one turn that may be
 * running. Pure data and functions with no DOM and no store, so each rule is tested on its own and
 * the store only holds the answer.
 *
 * A turn begins with the person's line and ends with exactly one line of the agent's or the
 * system's: the reply, a calm line for a failure, or the stopped line. A second turn does not
 * begin while one runs, and the draft the person was writing stays in the store, never in a line.
 * The transcript is kept in memory for the window; a chat saved in the vault is a later step.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Idle
 *   Idle --> Running: beginTurn (the person's line)
 *   Running --> Running: requestStop (Stop pressed, the end still awaited)
 *   Running --> Idle: endTurn (one line: reply, failure or stopped)
 * ```
 */
import type { ContextChipData, KindCount } from "./chatContext.ts";

/**
 * The most lines a transcript keeps; the oldest are let go past it, so a long chat cannot fill
 * memory.
 */
export const MAX_LINES = 400;

/**
 * What a step is about, as the run told the page and the board it was on showed: the registered
 * tool, the ids of the blocks it names (at most 1,000), how many that is in all, a short label, the
 * kinds of those blocks as the board drew them when the step began and the names of the first two.
 */
export interface StepAbout {
  readonly tool: string;
  readonly title: string;
  readonly ids: readonly string[];
  readonly total: number;
  readonly label: string;
  /**
   * The kind of block the call adds, or an empty string.
   */
  readonly kind: string;
  readonly kinds: readonly KindCount[];
  readonly names: readonly string[];
}

/**
 * One step the agent took, as the transcript shows it. The transcript closes any step that is
 * open when a turn ends, so a step the model asked for and was stopped before it ended never
 * reads as running for ever.
 */
export interface StepLine {
  readonly id: string;
  /**
   * The command the step ran, as the core named it.
   */
  readonly name: string;
  readonly state: "running" | "done" | "refused" | "failed" | "closed";
  /**
   * What the step is about, once the run told it; none for a step that names no tool.
   */
  readonly about?: StepAbout;
  /**
   * The one sentence a refused or failed step gave, cleaned; empty or absent otherwise.
   */
  readonly sentence?: string;
  /**
   * The board the run was on, which Show opens; null for a chat outside a board.
   */
  readonly board?: string | null;
  /**
   * The run the step belongs to, the page's own id for one turn, so a call id a provider reuses in
   * every turn (`call_0`) still names one step.
   */
  readonly run?: string;
}

/**
 * The key that names one step in the whole chat: its run and its call id, or the call id alone for
 * a step with no run. `app.chat.step.show` takes it.
 */
export function stepKey(step: StepLine): string {
  return step.run === undefined ? step.id : `${step.run}/${step.id}`;
}

/**
 * An approval card as the page holds it (agent chat step 10, ADR-0541): the core's request id, where
 * the card is, and the call ids of the steps it holds for the person.
 */
export interface ApprovalCardState {
  readonly request: string;
  readonly status: "waiting" | "allowed" | "allowedChat" | "denied" | "expired";
  readonly steps: readonly string[];
}

/**
 * What a turn changed on its board, as the core said it when the turn ended: the turn's id (which
 * Undo names), the board, how many blocks and how many changing steps.
 */
export interface TurnChangeState {
  readonly turn: string;
  readonly board: string;
  readonly blocks: number;
  readonly steps: number;
  /**
   * The ids of the blocks the turn named or made, which Show points at (the board names the blocks
   * a turn adds as it makes them, so only the core's answer has them); absent from an older core.
   */
  readonly ids?: readonly string[];
}

/**
 * Where a turn's summary is: its changes are in place, Undo is running, they were undone (all, or
 * all but some blocks another writer changed since), Redo is running, or Undo is not available.
 */
export type SummaryState =
  | { readonly state: "changed"; readonly refused?: boolean }
  | { readonly state: "undoing" }
  | { readonly state: "undone"; readonly kept: number; readonly refused?: boolean }
  | { readonly state: "redoing" }
  | { readonly state: "unavailable" };

/**
 * A turn's summary: what it changed and where Undo stands.
 */
export interface TurnSummaryState extends TurnChangeState {
  readonly summary: SummaryState;
}

/**
 * One line of the transcript.
 */
export type ChatLine =
  | {
    readonly kind: "person";
    readonly id: number;
    readonly text: string;
    /**
     * The context the message was sent with, as the chips said it, so the line names exactly what
     * went (section 5.9).
     */
    readonly chips: readonly ContextChipData[];
  }
  | {
    readonly kind: "agent";
    readonly id: number;
    readonly text: string;
    readonly model: string;
    readonly steps: readonly StepLine[];
    /**
     * The card the agent's changes waited at, as it ended, when one was shown.
     */
    readonly approval?: ApprovalCardState;
    /**
     * What the turn changed and where its Undo stands, when it changed a board.
     */
    readonly turn?: TurnSummaryState;
    /**
     * True when the model's length limit cut the reply short, so the line says so and offers to go
     * on; absent for a reply that ended by itself.
     */
    readonly cut?: true;
  }
  | {
    readonly kind: "system";
    readonly id: number;
    /**
     * Why the turn ended without a reply: the person stopped it, or it failed with `code` (a
     * typed error's code, or the chat's own: `chat.core`, `chat.refused`, `agent.step-limit`).
     */
    readonly tone: "stopped" | "error";
    readonly code: string | null;
    readonly model: string;
    /**
     * The words the agent had written when the turn ended without a reply, kept under the notice;
     * empty when it had written none.
     */
    readonly text: string;
    /**
     * The steps the agent had taken, kept under the notice.
     */
    readonly steps: readonly StepLine[];
    readonly approval?: ApprovalCardState;
    /**
     * What the turn changed before it stopped or failed: Undo is there whatever the end was.
     */
    readonly turn?: TurnSummaryState;
  };

/**
 * The turn that is running.
 */
export interface ChatTurn {
  readonly id: number;
  /**
   * Whether the person pressed Stop and the end is still awaited.
   */
  readonly stopping: boolean;
  /**
   * The model the turn asked, as the person named it.
   */
  readonly model: string;
}

/**
 * What a transcript is.
 */
export interface ChatSession {
  readonly lines: readonly ChatLine[];
  readonly turn: ChatTurn | null;
  /**
   * The number the next line and the next turn take, so none is ever reused.
   */
  readonly next: number;
}

/**
 * A chat with nothing said.
 */
export const EMPTY_SESSION: ChatSession = Object.freeze({ lines: [], turn: null, next: 1 });

/**
 * How a turn came out, as the page reads the core's answer.
 */
export interface TurnOutcome {
  readonly ok: boolean;
  readonly text: string;
  readonly code: string | null;
  /**
   * The steps the run told the page of while it worked, which the reply's line keeps; any still
   * running when the turn ends are closed. None when the page followed none.
   */
  readonly steps?: readonly StepLine[];
  /**
   * The words the run had streamed when the turn ended, which a stopped or failed turn keeps
   * under its notice; none when the page followed none.
   */
  readonly streamed?: string;
  /**
   * The card the run last told of, which the line keeps as a resolved line; a card still waiting
   * when the turn ends reads as expired.
   */
  readonly approval?: ApprovalCardState;
  /**
   * What the turn changed, from the core's answer.
   */
  readonly changes?: TurnChangeState;
  /**
   * True when the core said the model's length limit cut the reply short.
   */
  readonly cut?: boolean;
}

/**
 * A card as it is once its turn is over: one still waiting expired, since nothing can answer it.
 */
export function settledCard(card: ApprovalCardState | undefined): ApprovalCardState | undefined {
  return card === undefined || card.status !== "waiting" ? card : { ...card, status: "expired" };
}

/**
 * What a turn that changed something starts its summary as.
 */
function summaryOf(changes: TurnChangeState | undefined): { readonly turn?: TurnSummaryState } {
  return changes === undefined ? {} : { turn: { ...changes, summary: { state: "changed" } } };
}

/**
 * Why a message was not sent: nothing to send, a turn running already, no model set up, no way to
 * reach the core now (the page is not connected to one, on any screen), or a message past the limit.
 */
export type SendRefusal = "empty" | "busy" | "noModel" | "disabled" | "noCore" | "tooLong";

/**
 * The lines kept, the newest `MAX_LINES`.
 */
function kept(lines: readonly ChatLine[]): readonly ChatLine[] {
  return lines.length > MAX_LINES ? lines.slice(lines.length - MAX_LINES) : lines;
}

/**
 * The step whose key (`stepKey`) is `id`, newest first: the running turn's steps (`live`) and then
 * the agent's and the system's lines from the end, or null when none has it. A key with a run is
 * one step of one turn; a step with no run is named by its call id and the newest wins.
 */
export function findStep(
  session: ChatSession,
  live: readonly StepLine[] | null,
  id: string,
): StepLine | null {
  const running = live?.find((step) => stepKey(step) === id);
  if (running !== undefined) return running;
  for (let place = session.lines.length - 1; place >= 0; place -= 1) {
    const line = session.lines[place];
    if (line === undefined || line.kind === "person") continue;
    const found = line.steps.find((step) => stepKey(step) === id);
    if (found !== undefined) return found;
  }
  return null;
}

/**
 * Closes every step that is still running: a turn that ends leaves none open.
 */
export function closeOpenSteps(steps: readonly StepLine[]): readonly StepLine[] {
  return steps.every((step) => step.state !== "running")
    ? steps
    : steps.map((step): StepLine => step.state === "running" ? { ...step, state: "closed" } : step);
}

/**
 * Begins a turn with the person's `text` and the `chips` it goes with, as `model`. Refused with
 * `busy` while a turn runs.
 */
export function beginTurn(
  session: ChatSession,
  text: string,
  chips: readonly ContextChipData[],
  model: string,
): { readonly session: ChatSession; readonly turn: number } | "busy" {
  if (session.turn !== null) return "busy";
  const line: ChatLine = { kind: "person", id: session.next, text, chips };
  const turn: ChatTurn = { id: session.next + 1, stopping: false, model };
  return {
    session: { lines: kept([...session.lines, line]), turn, next: session.next + 2 },
    turn: turn.id,
  };
}

/**
 * Marks the running turn as being stopped; nothing changes with no turn running or one already
 * stopping, and the answer says whether Stop was taken.
 */
export function requestStop(
  session: ChatSession,
): { readonly session: ChatSession; readonly taken: boolean } {
  const turn = session.turn;
  if (turn === null || turn.stopping) return { session, taken: false };
  return { session: { ...session, turn: { ...turn, stopping: true } }, taken: true };
}

/**
 * Ends turn `id` with `outcome`: one line follows the person's, the turn is over and no step is
 * left open. A turn that is not the running one (a late answer of one already ended) changes
 * nothing, so an answer never lands in the wrong place.
 */
export function endTurn(session: ChatSession, id: number, outcome: TurnOutcome): ChatSession {
  const turn = session.turn;
  if (turn === null || turn.id !== id) return session;
  const line = endLine(session.next, turn, outcome);
  return { lines: kept([...session.lines, line]), turn: null, next: session.next + 1 };
}

/**
 * The one line a turn ends with. A reply that arrived is shown whatever Stop was pressed; a
 * stop with no reply is the stopped line; anything else is the failure, by its code.
 */
function endLine(next: number, turn: ChatTurn, outcome: TurnOutcome): ChatLine {
  if (outcome.ok && outcome.text !== "") {
    const steps = closeOpenSteps(outcome.steps ?? []);
    const approval = settledCard(outcome.approval);
    return {
      kind: "agent",
      id: next,
      text: outcome.text,
      model: turn.model,
      steps,
      ...(approval === undefined ? {} : { approval }),
      ...summaryOf(outcome.changes),
      ...(outcome.cut === true ? { cut: true as const } : {}),
    };
  }
  // The core ends a run the person stopped with no code, and a stop the person pressed wins over
  // whatever failure the dropped request left behind.
  const stopped = turn.stopping || (!outcome.ok && outcome.code === null);
  const approval = settledCard(outcome.approval);
  return {
    kind: "system",
    id: next,
    tone: stopped ? "stopped" : "error",
    code: stopped ? null : outcome.code ?? "chat.refused",
    model: turn.model,
    text: outcome.streamed ?? "",
    steps: closeOpenSteps(outcome.steps ?? []),
    ...(approval === undefined ? {} : { approval }),
    ...summaryOf(outcome.changes),
  };
}

/**
 * `session` with the summary of the line `line` set to `summary`; the same session when no line
 * of that number holds a turn's summary.
 */
export function withSummary(
  session: ChatSession,
  line: number,
  summary: SummaryState,
): ChatSession {
  const place = session.lines.findIndex((each) => each.id === line);
  const found = session.lines[place];
  if (found === undefined || found.kind === "person" || found.turn === undefined) return session;
  const next: ChatLine = { ...found, turn: { ...found.turn, summary } };
  return { ...session, lines: session.lines.with(place, next) };
}

/**
 * The line whose turn is `turn`, or null.
 */
export function lineOfTurn(session: ChatSession, turn: string): number | null {
  for (const line of session.lines) {
    if (line.kind !== "person" && line.turn?.turn === turn) return line.id;
  }
  return null;
}

/**
 * The most earlier messages a question carries, and (below) of each its characters: the limits of
 * `app.agent.run`'s `history` (`AGENT_RUN_INPUT`), which refuses more, so a long chat sends its newest
 * messages and a long reply its start, and never a history the core would not read.
 */
export const HISTORY_MESSAGES = 20;

/**
 * The most characters of each earlier message a question carries.
 */
export const HISTORY_TEXT = 8_000;

/**
 * `text` cut to `HISTORY_TEXT` characters, never between the two halves of one character.
 */
export function clipped(text: string): string {
  if (text.length <= HISTORY_TEXT) return text;
  const last = text.charCodeAt(HISTORY_TEXT - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? HISTORY_TEXT - 1 : HISTORY_TEXT);
}

/**
 * The earlier messages the model is given with a new question: the person's and the agent's own
 * lines, oldest first, as the core takes them, the newest `HISTORY_MESSAGES` each clipped to
 * `HISTORY_TEXT`. System lines are the app's words, never the model's, so none goes.
 */
export function historyOf(
  session: ChatSession,
): ReadonlyArray<{ readonly role: "user" | "assistant"; readonly text: string }> {
  const said: Array<{ readonly role: "user" | "assistant"; readonly text: string }> = [];
  for (const line of session.lines) {
    if (line.kind === "person") said.push({ role: "user", text: clipped(line.text) });
    else if (line.kind === "agent") said.push({ role: "assistant", text: clipped(line.text) });
  }
  return said.slice(-HISTORY_MESSAGES);
}
