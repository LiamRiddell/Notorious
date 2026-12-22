/**
 * @module
 * The undo and redo depth as the core reports it (#145), with what the next undo and redo would
 * take (#1738, protocol 59): whether two reports say the same, and what Undo and Redo read in a
 * menu ("Undo Move blocks") and why each is off ("Nothing to undo").
 */
import type { HistoryDepth } from "@notorious/protocol";
import { translate } from "./language.ts";

/**
 * Whether two depths say the same, labels included, so the store keeps its value and nothing
 * redraws.
 */
export function sameDepth(known: HistoryDepth, next: HistoryDepth): boolean {
  return known.undo === next.undo && known.redo === next.redo &&
    known.undoLabel === next.undoLabel && known.redoLabel === next.redoLabel;
}

/**
 * What Undo or Redo reads: "Undo Move blocks" when the core names the step, else plain "Undo";
 * and, with nothing to take, the reason it is off.
 */
export function stepControl(
  step: "undo" | "redo",
  depth: HistoryDepth,
): { readonly label: string; readonly disabled: string | null } {
  const count = step === "undo" ? depth.undo : depth.redo;
  const named = (step === "undo" ? depth.undoLabel : depth.redoLabel)?.trim() ?? "";
  const plain = translate(step === "undo" ? "boardMenu.edit.undo" : "boardMenu.edit.redo");
  if (count <= 0) {
    return {
      label: plain,
      disabled: translate(
        step === "undo" ? "boardMenu.edit.nothingToUndo" : "boardMenu.edit.nothingToRedo",
      ),
    };
  }
  return {
    label: named === ""
      ? plain
      : translate(step === "undo" ? "undo.tooltip.step" : "redo.tooltip.step", { label: named }),
    disabled: null,
  };
}

/**
 * What the rail's Undo or Redo is given to read (#1715): the step it would take, as the kit's
 * "Undo {step}" tooltip and name read it, and why it is off, from the same catalog words as the
 * main menu's Edit rows. The step is empty with nothing to take or no name; the reason is always
 * a catalog sentence, shown only while the control is off.
 */
export function railStep(
  step: "undo" | "redo",
  depth: HistoryDepth,
): { readonly step: string; readonly reason: string } {
  const count = step === "undo" ? depth.undo : depth.redo;
  const named = count > 0
    ? ((step === "undo" ? depth.undoLabel : depth.redoLabel)?.trim() ?? "")
    : "";
  const reason = translate(
    step === "undo" ? "boardMenu.edit.nothingToUndo" : "boardMenu.edit.nothingToRedo",
  );
  return { step: named, reason };
}
