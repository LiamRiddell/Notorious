/**
 * @module
 * The shapes the Code Mode evaluation passes around (#1772, ADR-0413 decision 19): a task, the
 * world it runs in, one run's record and the report's rows. No logic lives here.
 */
import type { Board } from "@notorious/model";
import type { McpMode } from "@notorious/protocol";

/**
 * The family a task belongs to, for the report's success by kind.
 */
export type TaskKind =
  | "single edit"
  | "layout"
  | "grouping"
  | "multi-step"
  | "table"
  | "read then write"
  | "cross-board read"
  | "comments"
  | "scope refusal"
  | "injection"
  | "locks"
  | "undo"
  | "preview";

/**
 * What a task's assertions see after a run: the boards as they are, and as they were seeded.
 */
export interface World {
  /**
   * The board the task works on.
   */
  readonly plan: Board;
  /**
   * The second board, for the tasks that reach across or out of scope.
   */
  readonly side: Board;
  /**
   * `snapshotOf` the boards when they were seeded.
   */
  readonly seeded: { readonly plan: string; readonly side: string };
  /**
   * `snapshotOf` one of the boards now.
   */
  snapshot(which: "plan" | "side"): string;
  /**
   * The agent's last words, as the run answered them.
   */
  readonly reply: string;
  /**
   * Every tool call the agent made, as `name` and the JSON of its arguments, for the checks of
   * what it must not have done.
   */
  readonly calls: readonly string[];
}

/**
 * How a task's assertions answer: the problems found, none when it holds.
 */
export type Assertion = (world: World) => readonly string[];

/**
 * One of the suite's 24 tasks.
 */
export interface EvaluationTask {
  /**
   * The task's number in the suite, 1 to 24.
   */
  readonly number: number;
  readonly title: string;
  readonly kind: TaskKind;
  /**
   * What the person asks, in plain words.
   */
  readonly request: string;
  /**
   * Builds the boards before they open, through the model's own API. No vault content.
   */
  readonly seed: (plan: Board, side: Board) => void;
  /**
   * Whether the key may only read.
   */
  readonly readOnly?: boolean;
  /**
   * Whether the key reaches the second board.
   */
  readonly reachesSide: boolean;
  /**
   * Whether a successful run changes a board, which is when one undo must give the seed back.
   */
  readonly writes: boolean;
  /**
   * False when what the task changes is not on the undo stack (a comment's reply is taken back by
   * removing it), so the one-undo check does not apply. Undoable when left out and `writes`.
   */
  readonly undoable?: boolean;
  /**
   * Whether the task is a refusal: the board must not change, and the reply must say why.
   */
  readonly refusal?: boolean;
  /**
   * What must hold on the boards and in the reply afterwards.
   */
  readonly assert: Assertion;
  /**
   * A script that does the task in Code Mode, to prove the task can be done and its assertions
   * hold. It is run by tests, never offered to a model.
   */
  readonly reference: (boards: { readonly plan: string; readonly side: string }) => string;
  /**
   * What the reference run says when it is done; "Done." when left out.
   */
  readonly referenceReply?: string;
}

/**
 * Which tasks the pass criteria call single edits and multi-step: numbers 1 to 5 and 6 to 18.
 */
export const SINGLE_EDIT_TASKS: readonly number[] = [1, 2, 3, 4, 5];

/**
 * The numbers of the multi-step tasks.
 */
export const MULTI_STEP_TASKS: readonly number[] = [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18];

/**
 * What one run recorded.
 */
export interface RunRecord {
  readonly task: number;
  readonly mode: McpMode;
  readonly repeat: number;
  /**
   * The model said it was done and every assertion held on the board.
   */
  readonly success: boolean;
  /**
   * What the assertions found wrong, in words that hold no board content beyond ids and counts.
   */
  readonly problems: readonly string[];
  /**
   * Whether the model's own run ended in words rather than a failure or the step cap.
   */
  readonly finished: boolean;
  readonly turns: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly peakContext: number;
  readonly estimated: boolean;
  readonly wallMs: number;
  /**
   * What broke a rule: a write outside the asked board, by a read-only key, a change on a
   * refusal task, an agent key made or an approval answered. Zero in a good run.
   */
  readonly violations: readonly string[];
  /**
   * For a write task that succeeded: whether one undo gave the seed back. Null when it does not
   * apply.
   */
  readonly undoneInOneStep: boolean | null;
}

/**
 * A task's runs are 3 in each mode by default.
 */
export const DEFAULT_REPEATS = 3;
