/**
 * @module
 * The undo and redo toast (design specification §4.11.1, #1715): every step the board takes says
 * what it changed, "Undid: Move 3 blocks" with Redo, "Redid: Move 3 blocks" with Undo. Steps the
 * same way within `duration-toast-hold` of the last update one toast in place ("Undid 4
 * changes") rather than stacking. The label is the history entry's when the board gives one
 * (#1738 adds it), else the blocks it changed; an agent's own undo names the agent, `by`.
 *
 * ```mermaid
 * flowchart LR
 *   STEP["An undo or redo lands"] --> SAME{"Same way, within the hold?"}
 *   SAME -->|"yes"| MANY["One toast: Undid N changes"]
 *   SAME -->|"no"| ONE["A new toast: Undid: label"]
 *   MANY --> ACTION["The opposite action: Redo or Undo"]
 *   ONE --> ACTION
 * ```
 */
import { DURATION } from "@notorious/ui/motion";
import { translate } from "./language.ts";

/**
 * The longest label a toast names, in characters: a longer one is cut with an ellipsis.
 */
export const MAX_STEP_LABEL = 120;

/**
 * Who took a step that was not the person's own: an agent through MCP, named in the toast.
 */
export interface StepAuthor {
  readonly kind: "agent" | "person";
  readonly name: string;
}

/**
 * The toast of the last steps.
 */
export interface UndoToast {
  readonly step: "undo" | "redo";
  /**
   * How many steps the toast stands for: more than one once steps coalesce.
   */
  readonly count: number;
  readonly title: string;
  /**
   * When the toast was last updated, in the page clock's milliseconds.
   */
  readonly at: number;
  /**
   * The agent whose steps the toast names, or "" for the person's own: steps coalesce only with
   * steps of the same author.
   */
  readonly by: string;
}

/**
 * What one step tells the toast.
 */
export interface StepTold {
  readonly step: "undo" | "redo";
  /**
   * The history entry's label, or null when the board gives none.
   */
  readonly label: string | null;
  /**
   * How many blocks the step changed, for the label the board does not give.
   */
  readonly touched: number;
  readonly by?: StepAuthor | undefined;
  readonly now: number;
}

/**
 * The label as the toast says it: trimmed, one line, at most MAX_STEP_LABEL characters, or the
 * blocks the step changed when there is none.
 */
export function stepLabel(label: string | null, touched: number): string {
  const line = (label ?? "").replace(/\s+/g, " ").trim();
  if (line !== "") {
    return line.length > MAX_STEP_LABEL ? `${line.slice(0, MAX_STEP_LABEL - 1)}…` : line;
  }
  const count = Number.isFinite(touched) && touched > 0 ? Math.floor(touched) : 0;
  return translate("undo.toast.blocks", { count });
}

/**
 * The toast after a step: the last one updated in place when this step goes the same way within
 * its hold, else a new one.
 */
export function nextUndoToast(previous: UndoToast | null, told: StepTold): UndoToast {
  const author = told.by?.name.trim().slice(0, MAX_STEP_LABEL) ?? "";
  const coalesces = previous !== null && previous.step === told.step && previous.by === author &&
    told.now - previous.at >= 0 && told.now - previous.at < DURATION["duration-toast-hold"];
  if (coalesces) {
    const count = previous.count + 1;
    const key = told.step === "undo" ? "undo.toast.undidMany" : "undo.toast.redidMany";
    const title = author === ""
      ? translate(key, { count })
      : translate(told.step === "undo" ? "undo.toast.byAgentMany" : "undo.toast.redoByAgentMany", {
        agent: author,
        count,
      });
    return { step: told.step, count, title, at: told.now, by: author };
  }
  const label = stepLabel(told.label, told.touched);
  const title = author !== ""
    ? translate(told.step === "undo" ? "undo.toast.byAgent" : "undo.toast.redoByAgent", {
      agent: author,
      label,
    })
    : translate(told.step === "undo" ? "undo.toast.undid" : "undo.toast.redid", { label });
  return { step: told.step, count: 1, title, at: told.now, by: author };
}

/**
 * The toast's action: the opposite of its step, with its command.
 */
export function undoToastAction(
  toast: UndoToast,
): { readonly label: string; readonly command: "board.history.undo" | "board.history.redo" } {
  return toast.step === "undo"
    ? { label: translate("undo.toast.redo"), command: "board.history.redo" }
    : { label: translate("undo.toast.undo"), command: "board.history.undo" };
}
