/**
 * @module
 * The undo and redo toast's own state (#1715): the toast of the last steps and who else's later
 * changes they kept. A step the board takes tells it (`toldStep`), and the toast on the board
 * reads it (undoToastView.tsx); kept apart from the board store, which every pan reads.
 */
import { create } from "zustand";
import { nextUndoToast, type StepTold, type UndoToast } from "./undoToast.ts";

/**
 * The toast shown, with the kept changes' line, or null.
 */
export interface UndoToastState {
  readonly toast: (UndoToast & { readonly kept: string | null }) | null;
  /**
   * A step landed: the toast updates in place or starts again; null takes it away.
   */
  told(step: (StepTold & { readonly kept: string | null }) | null): void;
}

/**
 * The toast's store.
 */
export const useUndoToastStore = create<UndoToastState>()((set) => ({
  toast: null,
  told: (step) =>
    set((state) => ({
      toast: step === null ? null : { ...nextUndoToast(state.toast, step), kept: step.kept },
    })),
}));

/**
 * Tells the toast of the undo and redo steps agents took (#1738), each named by its agent: "Scout
 * undid: a change to 3 blocks". Nothing is told for none.
 */
export function toldAgentSteps(
  steps:
    | readonly { readonly step: "undo" | "redo"; readonly name: string; readonly touched: number }[]
    | undefined,
): void {
  for (const each of steps ?? []) {
    useUndoToastStore.getState().told({
      step: each.step,
      label: null,
      touched: each.touched,
      kept: null,
      by: { kind: "agent", name: each.name },
      now: performance.now(),
    });
  }
}

/**
 * Tells the toast of a step the person took: how many blocks it changed, the later changes of
 * others it kept, and its history entry's label when the board gives one (#1738, protocol 59).
 */
export function toldStep(
  step: "undo" | "redo",
  touched: number,
  kept: string | null,
  label: string | null = null,
): void {
  useUndoToastStore.getState().told({ step, label, touched, kept, now: performance.now() });
}
