/**
 * @module
 * Fit height to content (#3281, ADR-0087, open question 80): the handler of `app.note.fit_height`,
 * the note's row in its right-click menu. It stores the selected notes, or the one the input names,
 * at the height their cards measured, as one change and so one undo step. The height is the one
 * the double click on an edge handle stored (`fittedReshape` in `@notorious/canvas`), never a
 * second measurement. What it leaves alone it says, each for its real reason: a locked note, a
 * note someone else holds, a folded note, a card not drawn yet, a read only board, a note being
 * edited (its card then measures text not yet stored), a selection with no note.
 *
 * ```mermaid
 * flowchart LR
 *   ROW["Fit height to content"] --> HANDLER["NOTE_FIT_HANDLER"]
 *   HANDLER -->|"the unlocked ones"| SCENE["scene.fitPlan: the card's measured height"]
 *   SCENE -->|"one change"| RESIZE["board.block.resize"]
 *   SCENE -->|"what it left alone"| WORDS["the status line says why"]
 * ```
 */
import { type BoardMessage, failure } from "./boardMessage.ts";
import type { FitPlan, Reshape, SceneBlock } from "@notorious/canvas";
import { NOTE_FIT_INPUT } from "@notorious/commands";
import type { BoardPort, ViewHandler } from "./pageCommands/pageCommandTypes.ts";
import { translate } from "./language.ts";
import { changeableSelection, unlockedOf } from "./lockSelection.ts";

/**
 * What Fit height to content reads and does through.
 */
export interface NoteFit {
  /**
   * The selected blocks' ids, in the order selected.
   */
  readonly selection: readonly string[];
  /**
   * Whether a block is being edited, whose card then measures text that is not stored yet.
   */
  editing(): boolean;
  /**
   * A block as the board holds it, or undefined.
   */
  block(id: string): SceneBlock | undefined;
  /**
   * What storing each of `ids` at its content's height changes, and what it left alone.
   */
  plan(ids: readonly string[]): FitPlan;
  /**
   * Runs `changes` as one change; true when the board took it.
   */
  run(changes: readonly Reshape[]): Promise<boolean>;
  say(message: BoardMessage): void;
}

/**
 * The words for what a plan left alone, the most useful reason first, or null when it left
 * nothing a person can act on.
 */
function leftAlone(plan: FitPlan, locked: number): string | null {
  if (plan.readOnly) return translate("ctx.fitReadOnly");
  // Some fitted: one line names every kind that was left as it is, locked ones included.
  if (plan.changes.length > 0) {
    const left = locked + plan.held + plan.folded + plan.unmeasured;
    return left > 0 ? translate("ctx.fitSkipped") : null;
  }
  if (plan.held > 0) return translate("ctx.fitHeld");
  if (plan.folded > 0) return translate("ctx.fitFolded");
  if (plan.unmeasured > 0) return translate("ctx.fitUnmeasured");
  return translate("ctx.noNoteToFit");
}

/**
 * Fits the notes among `id`, or the selection when it names none, to their content: true when it
 * stored a height, false when nothing was fitted (each said) or the board refused.
 */
export async function fitNoteHeights(fit: NoteFit, id?: string): Promise<boolean> {
  if (fit.editing()) {
    fit.say(failure(translate("ctx.fitEditing")));
    return false;
  }
  const ids = id === undefined ? fit.selection : [id];
  // A locked block stays as it is; the hint or "Locked items were skipped" says so.
  const { free, locked } = unlockedOf(ids, fit.block);
  if (free.length === 0) {
    // Nothing selected says so; only locked blocks say how to unlock them.
    if (ids.length === 0) fit.say(failure(translate("ctx.noNoteToFit")));
    else changeableSelection(ids, fit.block, fit.say);
    return false;
  }
  const plan = fit.plan(free);
  const words = leftAlone(plan, locked + plan.locked);
  if (words !== null) fit.say(failure(words));
  if (plan.changes.length === 0) return false;
  return await fit.run(plan.changes);
}

/**
 * Fits as `fitNoteHeights` does and hands a failure it did not expect to `report`, the page's
 * watchdog, so a handler fired and forgotten never leaves a rejection unhandled.
 */
export function fitNoteHeightsSafely(
  fit: NoteFit,
  id: string | undefined,
  report: (error: unknown) => void = reportError,
): Promise<void> {
  return fitNoteHeights(fit, id).then(() => undefined, (error: unknown) => report(error));
}

/**
 * The handler of `app.note.fit_height`: offered while a block is selected or a note is named.
 */
export const NOTE_FIT_HANDLER: ViewHandler = Object.freeze({
  run: (input: unknown, port: BoardPort) =>
    void port.fitNoteHeight?.(NOTE_FIT_INPUT.read(input, "input").id),
  available: (input: unknown, port: BoardPort) =>
    port.fitNoteHeight !== undefined &&
    (NOTE_FIT_INPUT.read(input, "input").id !== undefined || port.selection.length > 0),
});

/**
 * The page's handlers with Fit height to content's joined.
 */
export function withNoteFit(handlers: [string, ViewHandler][]): [string, ViewHandler][] {
  return [...handlers, ["app.note.fit_height", NOTE_FIT_HANDLER]];
}
