/**
 * @module
 * The undo and redo toast's own state (#1715): the toast of the last steps and who else's later
 * changes they kept. A step the board takes tells it (`toldStep`), and the toast on the board
 * reads it (undoToastView.tsx); kept apart from the board store, which every pan reads. The toast
 * names the board its step was taken on and is shown only there (#3981): it goes when the person
 * leaves that board, and a step told late, after the person left, is dropped.
 */
import { create } from "zustand";
import { nextUndoToast, type StepTold, type UndoToast } from "./undoToast.ts";

/**
 * The toast shown, with the kept changes' line, or null.
 */
export interface UndoToastState {
  readonly toast: (UndoToast & { readonly kept: string | null; readonly board: string }) | null;
  /**
   * The board on show, or null when none is. A step told for another board is dropped.
   */
  readonly shownBoard: string | null;
  /**
   * A step landed on `step.board`: the toast updates in place or starts again; null takes it away.
   */
  told(step: (StepTold & { readonly kept: string | null; readonly board: string }) | null): void;
  /**
   * The board on show changes: the toast of any other board is taken away.
   */
  showBoard(board: string | null): void;
}

/**
 * The toast's store.
 */
export const useUndoToastStore = create<UndoToastState>()((set) => ({
  toast: null,
  shownBoard: null,
  told: (step) =>
    set((state) => {
      if (step === null) return { toast: null };
      // A step for a board that is not on show is the person's past: it is not told.
      if (state.shownBoard !== null && state.shownBoard !== step.board) return state;
      // A toast about another board never takes this step in place.
      const previous = state.toast?.board === step.board ? state.toast : null;
      return { toast: { ...nextUndoToast(previous, step), kept: step.kept, board: step.board } };
    }),
  showBoard: (board) =>
    set((state) => ({
      shownBoard: board,
      toast: state.toast !== null && state.toast.board === board ? state.toast : null,
    })),
}));

/**
 * Tells the toast of the undo and redo steps agents took (#1738), each named by its agent: "Scout
 * undid: a change to 3 blocks", on `board`. Nothing is told for none.
 */
export function toldAgentSteps(
  board: string,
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
      board,
      by: { kind: "agent", name: each.name },
      now: performance.now(),
    });
  }
}

/**
 * Tells the toast of a step the person took: how many blocks it changed, the later changes of
 * others it kept, and its history entry's label when the board gives one (#1738, protocol 59),
 * on `board`.
 */
export function toldStep(
  board: string,
  step: "undo" | "redo",
  touched: number,
  kept: string | null,
  label: string | null = null,
): void {
  useUndoToastStore.getState().told({
    step,
    label,
    touched,
    kept,
    board,
    now: performance.now(),
  });
}
