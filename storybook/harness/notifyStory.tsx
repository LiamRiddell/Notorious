/**
 * @module
 * The page's toasts over the app as it is laid out, with the agent chat in each of its shapes: the
 * real chat story (chatStory.tsx) and, over it, toasts in the page's own toast layer. One toast, a
 * stack of five (three show), toasts of long text, and one the person dismisses. Nothing here draws
 * a toast itself: every pixel of it is the kit's and the layer's.
 */
import { type ReactNode, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { ToastLayer } from "../../packages/app/src/toastLayer.tsx";
import { ChatStory } from "./chatStory.tsx";

/**
 * What a notification story draws.
 */
export interface NotifyStoryArgs {
  /**
   * The chat's shape under the toasts: the bar at rest, the floating panel or the docked column.
   */
  readonly chat: "bar" | "floating" | "docked";
  /**
   * The toasts: one with an action, a stack of five, one of long words, or one to dismiss.
   */
  readonly toasts: "one" | "many" | "long" | "dismissible";
}

/**
 * Words long enough to fill a toast's clamp and past it.
 */
const LONG_TITLE = "The export of Trip budget to the Documents folder could not finish because " +
  "the folder is on a drive that is no longer connected to this computer";
const LONG_DESCRIPTION =
  "Your work is safe in the vault. Connect the drive again and export once " +
  "more, or choose another folder in the export dialog. Nothing was written to the folder that " +
  "was chosen, and nothing in the vault changed, so there is nothing to clean up afterwards.";

/**
 * One toast with an action.
 */
function OneToast(): ReactNode {
  return (
    <ToastLayer>
      <Nui.Toast
        title="Undid: Move 3 blocks"
        action="Redo"
        onDismiss={() => {}}
      />
    </ToastLayer>
  );
}

/**
 * Five toasts, oldest first; the layer draws the newest three.
 */
function ManyToasts(): ReactNode {
  return (
    <>
      <ToastLayer>
        <Nui.Toast
          tone="success"
          title="Exported Trip budget"
          onDismiss={() => {}}
        />
      </ToastLayer>
      <ToastLayer>
        <Nui.Toast title="Saved a copy to Documents" onDismiss={() => {}} />
      </ToastLayer>
      <ToastLayer>
        <Nui.Toast
          title="Undid: Move 3 blocks"
          action="Redo"
          onDismiss={() => {}}
        />
      </ToastLayer>
      <ToastLayer>
        <Nui.Toast
          tone="warning"
          title="One file was skipped"
          description="It is damaged. The rest of the vault opened."
          action="Details"
          onDismiss={() => {}}
        />
      </ToastLayer>
      <ToastLayer>
        <Nui.Toast
          tone="danger"
          title="The vault could not be saved"
          onDismiss={() => {}}
        />
      </ToastLayer>
    </>
  );
}

/**
 * A toast of long words, with a long action and a dismiss.
 */
function LongToast(): ReactNode {
  return (
    <ToastLayer>
      <Nui.Toast
        tone="danger"
        title={LONG_TITLE}
        description={LONG_DESCRIPTION}
        action="Show the exported folder in File Explorer"
        onDismiss={() => {}}
      />
    </ToastLayer>
  );
}

/**
 * A toast that goes when dismissed, as the app's own do, and a button before it for the keyboard
 * to come from.
 */
function DismissibleToast(): ReactNode {
  const [shown, setShown] = useState(true);
  return (
    <>
      <button
        type="button"
        data-notify-origin=""
        style={{
          position: "fixed",
          insetBlockStart: "var(--space-16)",
          insetInlineStart: "50%",
        }}
      >
        Origin
      </button>
      {shown
        ? (
          <ToastLayer>
            <Nui.Toast
              title="Exported Trip budget"
              tone="success"
              onDismiss={() => setShown(false)}
            />
          </ToastLayer>
        )
        : null}
    </>
  );
}

/**
 * The toasts of `kind`.
 */
function Toasts(
  props: { readonly kind: NotifyStoryArgs["toasts"] },
): ReactNode {
  if (props.kind === "many") return <ManyToasts />;
  if (props.kind === "long") return <LongToast />;
  if (props.kind === "dismissible") return <DismissibleToast />;
  return <OneToast />;
}

/**
 * The chat story with the toasts over it.
 */
export function NotifyStory(args: NotifyStoryArgs): ReactNode {
  return (
    <>
      <ChatStory
        screen="board"
        {...(args.chat === "bar" ? {} : { start: args.chat })}
      />
      <Toasts kind={args.toasts} />
    </>
  );
}
