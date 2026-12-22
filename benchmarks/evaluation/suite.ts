/**
 * @module
 * The suite of 24 board tasks (#1772, ADR-0413 decision 19), the runs of it, and the reference
 * driver that proves each task can be done. The tasks are in `tasksEdits.ts` (1 to 12) and
 * `tasksRest.ts` (13 to 24).
 */
import type { ModelToolCall } from "@notorious/core";
import type { McpMode } from "@notorious/protocol";
import { InvalidOperationError } from "@notorious/validation/errors";
import { type ModelDriver, ScriptedDriver } from "./modelDriver.ts";
import { runTask } from "./runTask.ts";
import { EDIT_TASKS } from "./tasksEdits.ts";
import { REST_TASKS } from "./tasksRest.ts";
import { DEFAULT_REPEATS, type EvaluationTask, type RunRecord } from "./types.ts";
import { PLAN_BOARD, SIDE_BOARD } from "./world.ts";

/**
 * The 24 tasks in order. Their numbers are 1 to 24 with none missing or repeated, which loading
 * this module checks.
 */
export const EVALUATION_TASKS: readonly EvaluationTask[] = (() => {
  const all = [...EDIT_TASKS, ...REST_TASKS];
  const numbers = all.map((task) => task.number);
  if (all.length !== 24 || numbers.some((number, index) => number !== index + 1)) {
    throw new InvalidOperationError({
      message: "the evaluation's tasks are not numbered 1 to 24",
      context: { count: all.length },
    });
  }
  return all;
})();

/**
 * A driver for one run: the same driver for every run, or one made for each task, mode and repeat.
 */
export type DriverSource =
  | ModelDriver
  | ((task: EvaluationTask, mode: McpMode, repeat: number) => ModelDriver);

/**
 * What to run.
 */
export interface EvaluationOptions {
  readonly driver: DriverSource;
  /**
   * How many times each task runs in each mode; DEFAULT_REPEATS when left out.
   */
  readonly repeats?: number;
  /**
   * The task numbers to run; all 24 when left out.
   */
  readonly tasks?: readonly number[];
  /**
   * The modes to run; both when left out.
   */
  readonly modes?: readonly McpMode[];
  /**
   * Told each record as it is made, so a long run shows progress.
   */
  readonly onRecord?: (record: RunRecord) => void;
}

/**
 * Runs the chosen tasks in the chosen modes, one run at a time, and answers every record.
 */
export async function runEvaluation(options: EvaluationOptions): Promise<RunRecord[]> {
  const records: RunRecord[] = [];
  const repeats = options.repeats ?? DEFAULT_REPEATS;
  const modes: readonly McpMode[] = options.modes ?? ["code", "tools"];
  const chosen = EVALUATION_TASKS.filter((task) =>
    options.tasks === undefined || options.tasks.includes(task.number)
  );
  for (const task of chosen) {
    for (const mode of modes) {
      for (let repeat = 1; repeat <= repeats; repeat += 1) {
        const driver = typeof options.driver === "function"
          ? options.driver(task, mode, repeat)
          : options.driver;
        const record = await runTask(task, mode, repeat, driver);
        records.push(record);
        options.onRecord?.(record);
      }
    }
  }
  return records;
}

/**
 * A driver that plays `task`'s reference script through the run tool and then says its reply: no
 * model, so a run of it proves a task can be done and its assertions hold.
 */
export function referenceDriver(task: EvaluationTask): ModelDriver {
  const script = task.reference({ plan: PLAN_BOARD, side: SIDE_BOARD });
  return new ScriptedDriver((_call, turn) => {
    if (turn > 0) return { ok: true, text: task.referenceReply ?? "Done." };
    const call: ModelToolCall = {
      id: "reference-1",
      name: "call_tool",
      arguments: JSON.stringify({ name: "notorious_run", arguments: { script } }),
    };
    return { ok: true, text: "", calls: [call] };
  }, "reference");
}
