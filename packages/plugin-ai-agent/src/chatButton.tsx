/**
 * @module
 * The chat's button in the title bar before Search (agent chat step 4, section 5.1): a round ghost
 * icon button with the `assistant` mark that opens and closes the chat, and says when the board
 * agent is working or waiting for the person. Pressing it runs `app.chat.toggle`, the same command
 * Ctrl+J runs, so on a board it grows the bar into the panel with the keyboard in the field, and
 * on a screen with no canvas it opens or closes the docked chat. It is drawn only while the plugin
 * is on, since the plugin's `titleBarItems` are, and carries `data-chat-button`.
 */
import { Nui } from "@notorious/ui/kit";
import { type ReactNode, useSyncExternalStore } from "react";
import { PageCommandError } from "@notorious/app/plugin";
import { ignoreExpected } from "@notorious/validation/errors";
import { useTranslate } from "./aiAgentWords.ts";
import { runChatCommand } from "./chatRun.ts";
import { chatStore } from "./chatStore.ts";

/**
 * What waits for the person while the chat is closed or collapsed: nothing, a reply or an approval.
 */
export type ChatWaiting = "none" | "reply" | "approval";

/**
 * What the button shows.
 */
export interface ChatButtonViewProps {
  readonly open: boolean;
  readonly working: boolean;
  readonly waiting: ChatWaiting;
  readonly onPress: () => void;
}

/**
 * The button's name, which states what is happening when the chat is not open to show it.
 */
export function buttonDescription(
  words: (id: "agentChat.titleButton.working" | "agentChat.titleButton.waiting") => string,
  props: Pick<ChatButtonViewProps, "open" | "working" | "waiting">,
): string | null {
  if (!props.open && props.waiting !== "none") return words("agentChat.titleButton.waiting");
  if (!props.open && props.working) return words("agentChat.titleButton.working");
  return null;
}

/**
 * The button for the state it is given; the title bar's `ChatButton` below hands it the window's.
 */
export function ChatButtonView(props: ChatButtonViewProps): ReactNode {
  const translate = useTranslate();
  const name = translate("agentChat.titleButton");
  const description = buttonDescription(translate, props);
  const marked = !props.open && props.waiting !== "none";
  return (
    <span
      data-chat-working={!props.open && props.working ? "" : undefined}
      style={{ position: "relative", display: "inline-flex" }}
    >
      <Nui.Button
        variant="ghost"
        size="icon"
        icon="assistant"
        aria-label={name}
        aria-pressed={props.open}
        aria-keyshortcuts="Control+J"
        data-tip={name}
        data-chat-button=""
        {...(description === null ? {} : { "aria-description": description })}
        onClick={props.onPress}
      />
      {marked
        ? (
          <span
            data-chat-dot=""
            aria-hidden="true"
            style={{
              position: "absolute",
              insetBlockStart: "var(--space-1)",
              insetInlineEnd: "var(--space-1)",
              width: "var(--space-2)",
              height: "var(--space-2)",
              borderRadius: "var(--radius-full)",
              background: "var(--tone-signal-fg)",
              pointerEvents: "none",
            }}
          />
        )
        : null}
    </span>
  );
}

/**
 * The title bar's button: open while the chat is on screen in a shape that shows it. A press runs
 * `app.chat.toggle`; a refusal the command names has nowhere to be said here and is left to the
 * command's own handlers, so the press does nothing.
 */
export function ChatButton(): ReactNode {
  const snapshot = useSyncExternalStore(
    chatStore.subscribe,
    chatStore.snapshot,
    chatStore.snapshot,
  );
  const shape = snapshot.shape.shape;
  const open = shape === "floating" || shape === "docked" || shape === "fullScreen";
  const press = () => {
    try {
      runChatCommand("app.chat.toggle");
    } catch (error) {
      // A refusal the command names has nowhere to be said from here; anything else is a fault.
      ignoreExpected(error, PageCommandError);
    }
  };
  // The button says the agent is working while a turn runs and the chat is not open to show it, and
  // that it waits for the person while an approval card waits (agent chat step 10).
  const working = snapshot.session.turn !== null;
  const live = useSyncExternalStore(
    chatStore.live.subscribe,
    chatStore.live.snapshot,
    chatStore.live.snapshot,
  );
  const waiting = live?.approval?.status === "waiting" ? "approval" : "none";
  return <ChatButtonView open={open} working={working} waiting={waiting} onPress={press} />;
}
