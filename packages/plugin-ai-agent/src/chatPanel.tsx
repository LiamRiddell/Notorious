/**
 * @module
 * What the chat holds above the composer (agent chat steps 4 and 6, sections 5.5, 5.8 and 5.26):
 * the content area of the floating panel, the docked column and full screen. With nothing said it
 * is the empty state, a heading and one honest line about what is true now: a model is set up and
 * a board, the vault's home, a project's home or Settings is on show and the agent can be asked
 * (and what it can do there), or there is no model (and where to add one). Once a message has been sent it is the
 * conversation (`messageLog.tsx`). The area keeps the height the panel gives it and never changes
 * it, so a reply arriving into it cannot make the panel jump.
 */
import type { ReactNode } from "react";
import { useAppStore } from "@notorious/app/plugin";
import { runningRuns } from "./codeRunLine.tsx";
import { useTranslate } from "./aiAgentWords.ts";
import { MessageLog } from "./messageLog.tsx";
import type { ChatSession } from "./chatSession.ts";
import type { ScreenKind } from "./chatContextSource.ts";
import type { LiveStore } from "./chatLive.ts";
import { chatStore } from "./chatStore.ts";
import { AskControl } from "./askControl.tsx";

/**
 * What the empty state says is true: the model is missing, or a model is set up and the screen is a
 * board, the vault's home, a project's home or Settings, each with what the agent can do there.
 */
export type EmptyWords = "noModel" | "chooseModel" | "ready" | "vault" | "project" | "settings";

/**
 * Which line the empty state says: a missing model first, since it is the one thing to do before
 * anything else, then what the agent can do on the screen shown. When models are set up but the
 * agent has none chosen, the line says to choose one, not to add one that is already there.
 */
export function emptyWords(
  ready: boolean,
  screen: ScreenKind,
  modelsSetUp: boolean = false,
): EmptyWords {
  if (!ready) return modelsSetUp ? "chooseModel" : "noModel";
  return screen === "board" ? "ready" : screen;
}

/**
 * The content area: the empty state, or the conversation.
 */
export function ChatContent(
  props: {
    readonly session: ChatSession;
    readonly ready: boolean;
    readonly screen: ScreenKind;
    /**
     * The reply being written; the window's own unless a story or a test hands another.
     */
    readonly live?: LiveStore;
    /**
     * How far down the content starts, clear of the title row; `chat-header-height` unless the
     * shape asks for more (`contentInsetStart`).
     */
    readonly insetStart?: string;
    /**
     * Whether asking before edits is off for this chat (Edit automatically, or Allow for this chat),
     * which the control under the conversation shows.
     */
    readonly askOff?: boolean;
  },
): ReactNode {
  const { session } = props;
  // A Code Mode run under way (#3561) is something to show, so the empty state gives way to it.
  const running = runningRuns(useAppStore((state) => state.app?.codeModeRuns)).length > 0;
  const modelsSetUp = useAppStore((state) => (state.app?.models?.length ?? 0) > 0);
  const empty = session.lines.length === 0 && session.turn === null && !running;
  return (
    <div
      data-chat-content=""
      data-chat-empty={empty ? "" : undefined}
      style={{
        display: "flex",
        flexDirection: "column",
        justifyContent: "flex-end",
        gap: "var(--space-2)",
        minHeight: 0,
        flex: "1 1 auto",
        overflow: "hidden",
        boxSizing: "border-box",
        paddingBlockStart: props.insetStart ?? "var(--chat-header-height)",
        paddingInline: "var(--space-4)",
        paddingBlockEnd: "var(--space-4)",
      }}
    >
      {empty
        ? <EmptyState words={emptyWords(props.ready, props.screen, modelsSetUp)} />
        : <MessageLog session={session} live={props.live ?? chatStore.live} />}
      {props.screen === "board" && props.ready
        ? <AskControl off={props.askOff === true} turnRunning={session.turn !== null} />
        : null}
    </div>
  );
}

/**
 * The line each state says, by the message id.
 */
const EMPTY_LINES = Object.freeze(
  {
    noModel: "agentChat.empty.noModel",
    chooseModel: "agentChat.empty.chooseModel",
    ready: "agentChat.empty.board",
    vault: "agentChat.empty.vault.ready",
    project: "agentChat.empty.project.ready",
    settings: "agentChat.empty.settings.ready",
  } as const,
);

/**
 * The empty state: the heading and the line of `words`.
 */
function EmptyState(props: { readonly words: EmptyWords }): ReactNode {
  const translate = useTranslate();
  const line = translate(EMPTY_LINES[props.words]);
  return (
    <div data-chat-empty-state={props.words} role="status" style={{ display: "contents" }}>
      <h2
        data-chat-heading=""
        style={{
          margin: 0,
          fontSize: "var(--text-heading-size)",
          lineHeight: "var(--text-heading-line)",
          fontWeight: 600,
          color: "var(--foreground)",
        }}
      >
        {translate("agentChat.empty.vault")}
      </h2>
      <p
        style={{
          margin: 0,
          fontSize: "var(--text-small-size)",
          lineHeight: "var(--text-small-line)",
          color: "var(--muted-foreground)",
        }}
      >
        {line}
      </p>
    </div>
  );
}

/**
 * The title the pills show beside the layout buttons.
 */
export function ChatTitle(): ReactNode {
  const translate = useTranslate();
  return (
    <span
      data-chat-title=""
      style={{
        // The title's text starts where the messages' text does (`space-4`), the row's inset; it
        // shortens with an ellipsis before it can push the layout buttons out.
        flex: "1 1 auto",
        minWidth: 0,
        fontSize: "var(--text-label-size)",
        lineHeight: "var(--text-label-line)",
        color: "var(--muted-foreground)",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
      }}
    >
      {translate("agentChat.title")}
    </span>
  );
}
