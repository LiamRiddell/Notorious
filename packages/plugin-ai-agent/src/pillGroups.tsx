/**
 * @module
 * The chat's pill groups (agent chat step 4, docs/features/agent-chat.md sections 5.6 and 10.1): the
 * small cards of icon buttons at the top of the floating panel, the docked column and full screen.
 * Which buttons a group holds depends on the shape and the screen, and each button runs a
 * registered command through `runChatCommand`, so a press is the command a key or an agent would
 * run. The layout group and New chat (ADR-0670) exist; the title, history and more groups arrive
 * with the steps that build what they do, since a button that does nothing is not drawn. Every
 * button has a name equal to its tooltip's first line, and every state of the kit's ghost button.
 */
import { Nui } from "@notorious/ui/kit";
import type { ReactNode } from "react";
import type { ChatScreen, ChatShape } from "./chatShape.ts";
import { type AiAgentTranslate, useTranslate } from "./aiAgentWords.ts";

/**
 * One pill button: what it is called, its icon and the command it runs.
 */
export interface PillSpec {
  readonly id: string;
  readonly icon: string;
  readonly word:
    | "agentChat.pill.dock"
    | "agentChat.pill.float"
    | "agentChat.pill.fullScreen"
    | "agentChat.pill.exitFullScreen"
    | "agentChat.pill.collapse"
    | "agentChat.pill.close"
    | "agentChat.pill.new";
  readonly command: string;
  /**
   * The key the command is bound to, shown in the tooltip.
   */
  readonly keys?: string;
}

/**
 * The New chat button (section 6, ADR-0670): it runs `app.chat.new`.
 */
export const NEW_CHAT_PILL: PillSpec = {
  id: "new-chat",
  icon: "square-pen",
  word: "agentChat.pill.new",
  command: "app.chat.new",
};

/**
 * The layout group's buttons for `shape` on `screen` (section 5.6): the panel docks, goes full
 * screen or collapses; the column floats (on a board), goes full screen or closes; full screen
 * exits or closes. Nothing for the bar and for closed, which draw no pills.
 */
export function layoutPills(shape: ChatShape, screen: ChatScreen, narrow: boolean): PillSpec[] {
  const fullScreen: PillSpec = {
    id: "full-screen",
    icon: "maximize",
    word: "agentChat.pill.fullScreen",
    command: "app.chat.full_screen",
    keys: "Ctrl+Shift+Enter",
  };
  if (shape === "floating") {
    const dock: PillSpec = {
      id: "dock",
      icon: "panel-right",
      word: "agentChat.pill.dock",
      command: "app.chat.dock",
    };
    const collapse: PillSpec = {
      id: "collapse",
      icon: "chevron-down",
      word: "agentChat.pill.collapse",
      command: "app.chat.collapse",
      keys: "Escape",
    };
    return narrow ? [fullScreen, collapse] : [dock, fullScreen, collapse];
  }
  const close: PillSpec = {
    id: "close",
    icon: "close",
    word: "agentChat.pill.close",
    command: "app.chat.close",
  };
  if (shape === "docked") {
    const float: PillSpec = {
      id: "float",
      icon: "layout",
      word: "agentChat.pill.float",
      command: "app.chat.float",
    };
    return screen === "board" ? [float, fullScreen, close] : [fullScreen, close];
  }
  if (shape === "fullScreen") {
    const exit: PillSpec = {
      id: "exit-full-screen",
      icon: "minimize",
      word: "agentChat.pill.exitFullScreen",
      command: "app.chat.full_screen",
      keys: "Ctrl+Shift+Enter",
    };
    return [exit, close];
  }
  return [];
}

/**
 * One group of buttons on a small card, named for assistive technology.
 */
export function PillGroup(
  props: { readonly label: string; readonly children: ReactNode },
): ReactNode {
  return (
    <div
      role="group"
      aria-label={props.label}
      data-pill-group=""
      style={{
        display: "flex",
        gap: "var(--space-0-5)",
        padding: "var(--space-0-5)",
        borderRadius: "var(--radius-island-item)",
        background: "var(--card)",
        border: "var(--stroke-hairline) solid var(--border)",
        boxShadow: "var(--shadow-xs)",
        color: "var(--muted-foreground)",
        pointerEvents: "auto",
      }}
    >
      {props.children}
    </div>
  );
}

/**
 * A chord as `aria-keyshortcuts` writes it: `Ctrl+J` is `Control+J`. The app's one tooltip reads this
 * for the key caps beside the name in `data-tip`.
 */
export function ariaKeyshortcuts(keys: string): string {
  return keys.split("+").map((part) => (part === "Ctrl" ? "Control" : part)).join("+");
}

/**
 * One pill button: a ghost icon button with its name and key in a tooltip. Pressing it runs `run`.
 */
export function PillButton(
  props: {
    readonly spec: PillSpec;
    readonly translate: AiAgentTranslate;
    readonly run: (command: string) => void;
    /**
     * Whether the button is unavailable now; it stays drawn, named and in the tab order's reach of a
     * pointer for its tip, but presses nothing.
     */
    readonly disabled?: boolean;
  },
): ReactNode {
  const { spec, translate } = props;
  const name = translate(spec.word);
  return (
    <Nui.Button
      variant="ghost"
      size="icon-sm"
      icon={spec.icon}
      aria-label={name}
      data-tip={name}
      data-chat-pill={spec.id}
      disabled={props.disabled === true}
      {...(spec.keys === undefined ? {} : { "aria-keyshortcuts": ariaKeyshortcuts(spec.keys) })}
      onClick={() => props.run(spec.command)}
    />
  );
}

/**
 * The pills across the top of the chat in a shape: the layout group at the end, `onRun` called with
 * the command a press runs. Nothing for a shape with no pills.
 */
export function PillGroups(
  props: {
    readonly shape: ChatShape;
    readonly screen: ChatScreen;
    readonly narrow: boolean;
    /**
     * Whether New chat is available: something is said and no turn is running.
     */
    readonly canStartAgain: boolean;
    readonly onRun: (command: string) => void;
  },
): ReactNode {
  const translate = useTranslate();
  const pills = layoutPills(props.shape, props.screen, props.narrow);
  if (pills.length === 0) return null;
  return (
    <>
      <PillGroup label={translate("agentChat.pill.chat")}>
        <PillButton
          spec={NEW_CHAT_PILL}
          translate={translate}
          run={props.onRun}
          disabled={!props.canStartAgain}
        />
      </PillGroup>
      <PillGroup label={translate("agentChat.pill.layout")}>
        {pills.map((spec) => (
          <PillButton key={spec.id} spec={spec} translate={translate} run={props.onRun} />
        ))}
      </PillGroup>
    </>
  );
}
