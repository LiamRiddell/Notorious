/**
 * @module
 * The undo and redo toast on the board (#1715, undoToast.ts): what the last steps changed, the
 * later changes of others they kept as its description, and the opposite step as its action. It
 * stays twice `duration-toast-hold`, held while the stack is, and leaves with every toast. An
 * agent's step (#1738) names the agent and offers no action, held `duration-toast-hold`.
 */
import type { ReactNode } from "react";
import { Nui } from "@notorious/ui/kit";
import { useUndoToastStore } from "./undoToastStore.ts";
import { ToastLayer } from "./toastLayer.tsx";
import { useToastHold } from "./toastHold.ts";
import { undoToastAction } from "./undoToast.ts";

/**
 * The toast, while a step is told.
 */
export function UndoStepToast(
  props: { readonly step: (step: "undo" | "redo") => void },
): ReactNode {
  const toast = useUndoToastStore((state) => state.toast);
  // An agent's step offers no action: the person's own Undo and Redo take their own steps.
  const own = toast !== null && toast.by === "";
  useToastHold(toast !== null, own, () => useUndoToastStore.getState().told(null), toast?.at);
  if (toast === null) return null;
  const action = undoToastAction(toast);
  return (
    <ToastLayer>
      <Nui.Toast
        tone="neutral"
        title={toast.title}
        {...(toast.kept === null ? {} : { description: toast.kept })}
        {...(own
          ? {
            action: action.label,
            onAction: () => props.step(action.command === "board.history.undo" ? "undo" : "redo"),
          }
          : {})}
        onDismiss={() => useUndoToastStore.getState().told(null)}
      />
    </ToastLayer>
  );
}
