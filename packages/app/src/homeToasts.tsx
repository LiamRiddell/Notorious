/**
 * @module
 * Home's toasts (vaultHome.tsx, #466, #483, #1735): the export's outcome, in the success tone or,
 * for an export that carried on after its dialog closed and did not finish, the danger tone with no
 * folder to show, and the Undo after a delete, stacked when both are up; nothing while a dialog has
 * shelved them.
 */
import type { ReactNode } from "react";
import { Nui } from "@notorious/ui/kit";
import { SHOW_IN_EXPLORER } from "./explorer.tsx";
import { useTranslate } from "./language.ts";

/**
 * Home's toasts: the export's outcome and the Undo after a delete, stacked when both are up
 * (#466), so a delete always offers Undo; nothing while a dialog has shelved them (#483).
 */
export function HomeToasts(
  props: {
    readonly shelved: boolean;
    readonly exported: {
      readonly summary: string;
      readonly folder: string;
      /**
       * An export that carried on after its dialog closed and did not finish: a danger toast with
       * no folder to show.
       */
      readonly failed?: boolean;
    } | null;
    readonly dismissExported: () => void;
    /**
     * Opens a folder in File Explorer, where the window can.
     */
    readonly showFolder?: (folder: string) => void;
    /**
     * The name of what was just deleted, or null.
     */
    readonly deleted: string | null;
    readonly undo: () => void;
    readonly dismissDeleted: () => void;
  },
): ReactNode {
  const { exported, showFolder } = props;
  if (props.shelved || (exported === null && props.deleted === null)) return null;
  return (
    <>
      <UndoToast name={props.deleted} undo={props.undo} dismiss={props.dismissDeleted} />
      {exported === null ? null : (
        <Nui.Toast
          tone={exported.failed === true ? "danger" : "success"}
          title={exported.summary}
          {...(showFolder === undefined || exported.failed === true ? {} : {
            action: SHOW_IN_EXPLORER,
            onAction: () => showFolder(exported.folder),
          })}
          onDismiss={props.dismissExported}
        />
      )}
    </>
  );
}

/**
 * The undo toast after a delete, or nothing.
 */
function UndoToast(
  props: {
    readonly name: string | null;
    readonly undo: () => void;
    readonly dismiss: () => void;
  },
): ReactNode {
  const translate = useTranslate();
  if (props.name === null) return null;
  return (
    <Nui.Toast
      title={translate("vaultHome.deleted", { name: props.name })}
      action={translate("boardMenu.edit.undo")}
      onAction={props.undo}
      onDismiss={props.dismiss}
    />
  );
}
