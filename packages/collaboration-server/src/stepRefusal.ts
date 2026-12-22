/**
 * @module
 * An undo or redo the board refuses, in words (#839). The board checks a step's edits as it
 * checks any command's, and its reason names the edit it refused by number (`edit 2: no block
 * x`, `Locked by Cy. Unlock block x to change it (edit 1)`), which helps whoever wrote a command
 * but means nothing to a person who pressed Ctrl+Z: they sent no edits. So a refused step is told
 * without the edit's number, and a reason that started with it is told as the step: `can't undo:
 * no block x`. A reason that names no edit is told as it is.
 */
import type { HistoryStep } from "@notorious/protocol";

/**
 * The number a refusal of one edit starts with, and the spaces after it.
 */
const LEADING_EDIT = /^edit \d+:\s*/;

/**
 * The number a refusal of one edit ends with, in brackets; the space before it is trimmed after.
 */
const TRAILING_EDIT = /\(edit \d+\)$/;

/**
 * What a writer is told when the board refuses their undo or redo for `reason`: the reason
 * without the number of the edit it names, after the step when the number led it. A reason left
 * empty reads as the board refusing the step.
 */
export function stepRefusal(step: HistoryStep, reason: string): string {
  const trimmed = reason.trim();
  const words = trimmed.replace(LEADING_EDIT, "").replace(TRAILING_EDIT, "").trim();
  if (words === "") return `can't ${step}: the board refused it`;
  return LEADING_EDIT.test(trimmed) ? `can't ${step}: ${words}` : words;
}
