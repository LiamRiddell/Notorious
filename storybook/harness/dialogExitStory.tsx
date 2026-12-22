/**
 * @module
 * A dialog and a sheet opened and closed by a button (#1713), so a story sees each enter and, as
 * the page's watcher keeps a copy for one beat, leave.
 */
import { type ReactNode, useState } from "react";
import { Nui } from "@notorious/ui/kit";

/**
 * Which surface the story opens.
 */
export interface DialogExitStoryArgs {
  readonly surface: "dialog" | "sheet";
}

/**
 * The opener and the surface it opens.
 */
export function DialogExitStory(props: DialogExitStoryArgs): ReactNode {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <div className="relative h-[var(--launcher-height)]">
      <Nui.Button data-dialog-opener="" onClick={() => setOpen(true)}>Open</Nui.Button>
      {!open ? null : props.surface === "dialog"
        ? (
          <Nui.Dialog
            open
            title="Rename board"
            description="A dialog that closes leaves over one beat."
            actions={[{ label: "Cancel", value: "cancel" }, { label: "Rename", value: "rename" }]}
            onAction={close}
            onClose={close}
          />
        )
        : (
          <Nui.Sheet open title="Board details" onClose={close}>
            <p className="text-body">A sheet slides back to its edge.</p>
          </Nui.Sheet>
        )}
    </div>
  );
}
