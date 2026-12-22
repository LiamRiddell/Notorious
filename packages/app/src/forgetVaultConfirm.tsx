/**
 * @module
 * The confirmation before Remove from list (app-flows.md, section 3; #464). Removing a vault
 * from the list only forgets it on this device: its folder and everything in it stay where they
 * are. The confirmation names the vault and says so in those words, so a slip of the pointer
 * never drops a vault from the list unasked.
 */
import type { ReactNode } from "react";
import { Nui } from "@notorious/ui/kit";
import { rowActions } from "./buttonRow.tsx";
import { type Translate, translate, useTranslate } from "./language.ts";
import { inVaultMessages } from "./vaultMessages.tsx";

/**
 * The confirmation's words for the vault called `name`; `open` when it is the vault shown now,
 * which removing also closes.
 */
export function forgetVaultWording(
  name: string,
  open: boolean,
  say: Translate = translate,
): { title: string; description: string } {
  return {
    title: say("forgetVault.title", { name }),
    description: say(open ? "forgetVault.descriptionOpen" : "forgetVault.descriptionListed", {
      name,
    }),
  };
}

/**
 * The confirmation: Remove forgets the vault, Cancel (or Escape) keeps it. Remove is drawn as
 * destructive, so focus arrives on Cancel and Enter on arrival keeps the vault (#1192).
 */
export const ForgetVaultConfirm = inVaultMessages(ForgetVaultDialog);

/**
 * The dialog itself, drawn once the messages are in.
 */
function ForgetVaultDialog(
  props: {
    readonly name: string;
    /**
     * The vault is the one open now, so removing it also closes it.
     */
    readonly open?: boolean;
    readonly onRemove: () => void;
    readonly onCancel: () => void;
  },
): ReactNode {
  const say = useTranslate();
  const wording = forgetVaultWording(props.name, props.open === true, say);
  const remove = say("forgetVault.remove");
  const cancel = say("forgetVault.cancel");
  return (
    <Nui.Dialog
      open
      size="sm"
      icon="info"
      destructive
      title={wording.title}
      description={wording.description}
      actions={rowActions([remove, cancel], "destructive")}
      closeLabel={cancel}
      onAction={(value) => (value === remove ? props.onRemove() : props.onCancel())}
      onClose={props.onCancel}
    />
  );
}
