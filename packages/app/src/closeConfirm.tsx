/**
 * @module
 * The one confirmation for closing the window (app-flows.md, section 14): undo covers almost
 * everything, so closing asks first only when it would lose changes the vault can't save (a
 * full drive, a vault that can't be reached) or interrupt an agent in the middle of a change.
 */
import type { ReactNode } from "react";
import { Nui } from "@notorious/ui/kit";
import { rowActions } from "./buttonRow.tsx";
import type { CLOSE_CHECK } from "@notorious/protocol";
import type { InferReadonly } from "@notorious/validation";
import { type Translate, translate, useTranslate } from "./language.ts";
import { inVaultMessages } from "./vaultMessages.tsx";

/**
 * What the core says closing now would cost, as `app.close.check` answers it.
 */
export type CloseCheck = InferReadonly<typeof CLOSE_CHECK>;

/**
 * Agents named in a sentence: "Research agent", "Research agent and Planner", "A, B and C". Each
 * join is a message of its own, so a language puts its own words between the names.
 */
export function agentList(agents: readonly string[], say: Translate = translate): string {
  let joined = "";
  for (const [index, name] of agents.entries()) {
    if (index === 0) joined = name;
    else {
      const id = index === agents.length - 1 ? "closeConfirm.listLast" : "closeConfirm.listNext";
      joined = say(id, { head: joined, next: name });
    }
  }
  return joined;
}

/**
 * The confirmation's words, or null when closing loses nothing and interrupts no one.
 */
export function closeWarning(
  check: CloseCheck,
  vault: string,
  say: Translate = translate,
): { title: string; description: string } | null {
  const working = check.agents.length === 0 ? "" : say("closeConfirm.working", {
    count: check.agents.length,
    agents: agentList(check.agents, say),
  });
  const title = say("closeConfirm.title");
  if (check.unsaved) {
    const lost = say("closeConfirm.unsaved", { vault });
    return {
      title,
      description: working === "" ? lost : say("closeConfirm.unsavedAndWorking", { lost, working }),
    };
  }
  if (working === "") return null;
  return { title, description: working };
}

/**
 * The confirmation over the window: Close anyway, or Cancel to keep it open. It is an alert
 * dialog with Close anyway drawn as destructive, so focus arrives on Cancel and Enter on arrival
 * keeps the window (#1192).
 */
export const CloseConfirm = inVaultMessages(CloseDialog);

/**
 * The dialog itself, drawn once the messages are in.
 */
function CloseDialog(
  props: {
    readonly warning: { readonly title: string; readonly description: string };
    readonly onClose: () => void;
    readonly onCancel: () => void;
  },
): ReactNode {
  const say = useTranslate();
  const closeAnyway = say("closeConfirm.closeAnyway");
  const cancel = say("closeConfirm.cancel");
  return (
    <Nui.Dialog
      open
      size="sm"
      icon="triangle-alert"
      tone="warning"
      destructive
      title={props.warning.title}
      description={props.warning.description}
      actions={rowActions([closeAnyway, cancel], "destructive")}
      closeLabel={cancel}
      onAction={(value) => (value === closeAnyway ? props.onClose() : props.onCancel())}
      onClose={props.onCancel}
    />
  );
}
