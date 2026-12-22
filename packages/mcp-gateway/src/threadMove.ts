/**
 * @module
 * Moving an agent's sessions out of a thread the person decided (#827, ADR-0173). A decided
 * thread stays final (ADR-0058), so the work an agent does after the decision goes into a new
 * thread that can be accepted or discarded on its own. This file holds what a move answers and
 * what the agent is told in its next tool answer; the session does the move itself
 * (`AgentSession.moveThread`) and the gateway picks the sessions (`McpGateway.moveThread`).
 *
 * ```mermaid
 * flowchart LR
 *   DECIDE["Core: accept or discard thread T"] --> MOVE["Gateway: sessions in T move to U"]
 *   MOVE --> RETIRE["Each board connection of T takes no new request"]
 *   RETIRE --> DRAIN["Requests already sent are answered"]
 *   DRAIN --> CLOSE["The connection closes"]
 *   CLOSE --> LANDED["Answer: the last change each board took in T"]
 *   LANDED --> PLAN["Core: plans or records the decision"]
 *   MOVE --> NOTICE["Agent's next tool answer: your work is now in U"]
 * ```
 */
import type { ThreadStateView } from "@notorious/protocol";
import type { ToolResult } from "./tools.ts";

/**
 * What the person decided about a thread: its work accepted or discarded.
 */
export type ThreadDecision = Exclude<ThreadStateView["state"], "open">;

/**
 * The last change a board took from a session in the thread it left, before it left: the
 * decision covers it, so the core waits for its own copy of the board to hold it.
 */
export interface LandedChange {
  readonly board: string;
  readonly seq: number;
}

/**
 * What moving a thread's sessions did: how many sessions moved, the thread they moved to (null
 * when none moved), and the last change each board took in the thread they left.
 */
export interface ThreadMove {
  readonly moved: number;
  readonly thread: string | null;
  readonly landed: readonly LandedChange[];
}

/**
 * The answer when no session works in the thread.
 */
export const NOTHING_MOVED: ThreadMove = Object.freeze({
  moved: 0,
  thread: null,
  landed: Object.freeze([]),
});

/**
 * What an agent is told once, in its next tool answer, after its session moved: the thread its
 * work was in, the thread it is in now, and what the person chose.
 */
export interface ThreadMoveNotice {
  readonly from: string;
  readonly to: string;
  readonly decision: ThreadDecision;
}

/**
 * The key the notice is kept under in a tool result's `_meta`.
 */
export const THREAD_MOVED_META = "notorious/threadMoved";

/**
 * The sentence the agent reads: what the person chose, where its work goes now, and that it may
 * still read the thread it left.
 */
export function threadMoveSentence(notice: ThreadMoveNotice): string {
  const chose = notice.decision === "accepted" ? "accept" : "discard";
  return `The person chose to ${chose} the work in your thread ${notice.from}. ` +
    `What you do from now on is in a new thread, ${notice.to}, which they accept or discard ` +
    `on its own. Any locks you held were let go; take them again before long work. You may ` +
    `still read ${notice.from} with thread_read.`;
}

/**
 * The last change of each board, from changes that may name a board more than once, in the
 * order each board first appears. Changes whose number is not a positive whole number are
 * left out.
 */
export function latestByBoard(changes: readonly LandedChange[]): LandedChange[] {
  const latest = new Map<string, number>();
  for (const change of changes) {
    if (!Number.isSafeInteger(change.seq) || change.seq <= 0) continue;
    latest.set(change.board, Math.max(latest.get(change.board) ?? 0, change.seq));
  }
  return [...latest].map(([board, seq]) => ({ board, seq }));
}

/**
 * `result` with the notice added: its sentence as one more text part, and the notice itself in
 * `_meta` under THREAD_MOVED_META, so an agent that reads either learns its thread changed.
 */
export function withThreadNotice(result: ToolResult, notice: ThreadMoveNotice): ToolResult {
  return {
    ...result,
    content: [...result.content, { type: "text", text: threadMoveSentence(notice) }],
    _meta: { ...result._meta, [THREAD_MOVED_META]: { ...notice } },
  };
}
