/**
 * @module
 * What the agent and the app say in the chat (agent chat steps 6 and 9, sections 5.10, 5.11 and 13):
 * the agent's reply under its name with the steps it took above it, the thinking line while a turn
 * runs, and the app's own lines for a turn that was stopped or failed, in calm words with Open
 * settings when the fix is in Settings, under the words and steps the agent had when it stopped. The
 * reply is drawn as text, never as markup (the Markdown subset is a later step), and the words of
 * a failure come from the catalog by the code, never from the server.
 */
import { memo, type ReactNode, startTransition, useEffect, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { rowActions, useAppStore } from "@notorious/app/plugin";
import { useTranslate } from "./aiAgentWords.ts";
import { failureSentence, failureWords } from "./chatErrors.ts";
import type { ApprovalCardState, ChatLine, TurnSummaryState } from "./chatSession.ts";
import type { LiveStore } from "./chatLive.ts";
import type { LiveState } from "./chatStream.ts";
import { type ShowStep, StepGroup } from "./stepGroup.tsx";
import { showStepOfChat } from "./stepShow.ts";
import type { StepLine } from "./chatSession.ts";
import { ApprovalCard } from "./approvalCard.tsx";
import { TurnSummary } from "./turnSummary.tsx";
import { answerCard, pressChat, TURN_ACTIONS, useBoardName } from "./turnActions.ts";

/**
 * How long a turn waits for the model before the line says so, in milliseconds: a model on this
 * computer may be loading, which can take a minute, and the person is told rather than left to
 * wonder.
 */
export const LONG_WAIT_MS = 8_000;

/**
 * The reply's content takes the line's whole width, so the steps above a short reply are as wide as
 * above a long one and the group does not change width as words arrive.
 */
const FULL_CONTENT = String.raw`[&_.nui-chat-message\_\_content]:w-full`;

/**
 * The agent's reply, under its name and the model's.
 */
export function AgentReply(
  props: {
    readonly text: string;
    readonly model: string;
    readonly steps?: readonly StepLine[];
    readonly show?: ShowStep;
    readonly approval?: ApprovalCardState | undefined;
    readonly board?: string | null | undefined;
  },
): ReactNode {
  const translate = useTranslate();
  return (
    <div data-chat-line="agent" className={FULL_CONTENT}>
      <Nui.ChatMessage
        role="assistant"
        author={translate("agentChat.agentName")}
        time={props.model}
      >
        <TurnSteps steps={props.steps} open={false} show={props.show} />
        <TurnApproval approval={props.approval} steps={props.steps} board={props.board} />
        {props.text}
      </Nui.ChatMessage>
    </div>
  );
}

/**
 * The note under a reply the model's length limit cut short: calm words saying the reply is not
 * finished, and Continue while it is the last thing said, which asks the agent to go on as the next
 * message of the chat (`app.chat.send`, so a press and a command end in the same place).
 */
export function CutNote(props: { readonly canContinue: boolean }): ReactNode {
  const translate = useTranslate();
  return (
    <div data-chat-line="cut" className="mt-[var(--space-2)] w-full min-w-0">
      <Nui.ChatMessage
        role="system"
        {...(props.canContinue
          ? {
            actions: rowActions([{
              label: translate("agentChat.action.continue"),
              value: "continue",
            }]),
            onAction: () => pressChat("app.chat.send", { text: translate("agentChat.cut.ask") }),
          }
          : {})}
      >
        {translate("agentChat.cut")}
      </Nui.ChatMessage>
    </div>
  );
}

/**
 * The approval card of a turn, drawn between its steps and its words: the card while it waits, and
 * the line it settled into after. Nothing for a turn that asked nothing.
 */
function TurnApproval(
  props: {
    readonly approval: ApprovalCardState | undefined | null;
    readonly steps: readonly StepLine[] | undefined;
    readonly board: string | null | undefined;
  },
): ReactNode {
  const board = useBoardName(props.board);
  const approval = props.approval;
  if (approval === undefined || approval === null) return null;
  return (
    <div className="mb-[var(--space-2)]">
      <ApprovalCard
        card={approval}
        steps={props.steps ?? []}
        board={board}
        answer={(choice) => answerCard(approval.request, choice)}
      />
    </div>
  );
}

/**
 * What the turn changed and the way back, under the turn's last line; nothing for a turn that
 * changed nothing.
 */
export function TurnSummaryRow(props: { readonly turn: TurnSummaryState | undefined }): ReactNode {
  const board = useBoardName(props.turn?.board);
  if (props.turn === undefined) return null;
  return (
    <div className="mt-[var(--space-2)] w-full min-w-0" data-chat-turn="">
      <TurnSummary turn={props.turn} board={board} actions={TURN_ACTIONS} />
    </div>
  );
}

/**
 * The steps of a turn above its words, folded into one line once the turn is over; nothing for a
 * turn with none.
 */
function TurnSteps(
  props: {
    readonly steps: readonly StepLine[] | undefined;
    readonly open: boolean;
    readonly show: ShowStep | undefined;
  },
): ReactNode {
  const show = props.show ?? showStepOfChat;
  if (props.steps === undefined || props.steps.length === 0) return null;
  return (
    <div className="mb-[var(--space-2)]">
      <StepGroup steps={props.steps} open={props.open} show={show} />
    </div>
  );
}

/**
 * One block of the words being written. A block that has not changed is not drawn again, so a
 * reply of 100,000 characters costs a frame what its last paragraph costs.
 */
const LiveBlock = memo(function LiveBlock(props: { readonly text: string }): ReactNode {
  return <span>{props.text}</span>;
});

/**
 * The reply as far as it is written: its steps, its blocks, each keyed by its place (blocks only
 * ever grow at the end), and the caret at the end, under the agent's name as the finished reply
 * will be, so the line does not change shape when the final answer replaces it.
 */
export function StreamingReply(
  props: {
    readonly blocks: readonly string[];
    readonly model: string;
    readonly steps?: readonly StepLine[];
    readonly ended?: boolean;
    readonly show?: ShowStep;
    readonly approval?: ApprovalCardState | null;
    readonly board?: string | null;
  },
): ReactNode {
  const translate = useTranslate();
  return (
    <div data-chat-line="agent" data-chat-streaming="" className={FULL_CONTENT}>
      <Nui.ChatMessage
        role="assistant"
        author={translate("agentChat.agentName")}
        time={props.model}
      >
        <TurnSteps steps={props.steps} open show={props.show} />
        <TurnApproval approval={props.approval} steps={props.steps} board={props.board} />
        {props.blocks.map((block, place) => <LiveBlock key={place} text={block} />)}
        {props.blocks.length === 0 ? null : (
          <span
            className="nui-streaming-caret"
            data-leaving={props.ended === true ? "true" : undefined}
            aria-hidden="true"
          />
        )}
      </Nui.ChatMessage>
    </div>
  );
}

/**
 * What the live store holds, drawn at the animation frame's pace: the store publishes at most once a
 * frame and each update is a transition, so a keystroke or a pan is never made to wait for words.
 */
export function useLive(store: LiveStore): LiveState | null {
  const [state, setState] = useState(store.snapshot);
  useEffect(() => {
    setState(store.snapshot());
    return store.subscribe(() => startTransition(() => setState(store.snapshot())));
  }, [store]);
  return state;
}

/**
 * The line of the turn that is running: the words as they arrive, or Thinking until the first.
 */
export function LiveTurnLine(
  props: { readonly live: LiveStore; readonly model: string; readonly turn: number },
): ReactNode {
  const state = useLive(props.live);
  if (
    state === null ||
    (state.blocks.length === 0 && state.steps.length === 0 && state.approval === null)
  ) {
    return <ThinkingLine model={props.model} turn={props.turn} />;
  }
  return (
    <StreamingReply
      blocks={state.blocks}
      model={props.model}
      steps={state.steps}
      ended={state.ended}
      approval={state.approval}
      board={state.board}
    />
  );
}

/**
 * The line shown while a turn runs: Thinking, and after a long wait that the model is slow to
 * answer.
 */
export function ThinkingLine(props: { readonly model: string; readonly turn: number }): ReactNode {
  const translate = useTranslate();
  const [long, setLong] = useState(false);
  useEffect(() => {
    setLong(false);
    const timer = setTimeout(() => setLong(true), LONG_WAIT_MS);
    return () => clearTimeout(timer);
  }, [props.turn]);
  return (
    <div data-chat-line="thinking" data-chat-working="">
      <Nui.ChatMessage role="system" tone="working">
        {long
          ? translate("agentChat.thinking.long", { model: props.model })
          : <span className="nui-thinking-shimmer">{translate("agentChat.thinking")}</span>}
      </Nui.ChatMessage>
    </div>
  );
}

/**
 * What the agent had written and done when its turn ended without a reply, kept above the notice:
 * its steps and its words, under its name, as the reply would have been.
 */
function PartialWork(
  props: {
    readonly text: string;
    readonly steps: readonly StepLine[];
    readonly model: string;
    readonly approval: ApprovalCardState | undefined;
    readonly board: string | null | undefined;
  },
): ReactNode {
  if (props.text === "" && props.steps.length === 0 && props.approval === undefined) return null;
  return (
    <div className="mb-[var(--space-2)] w-full min-w-0">
      <AgentReply
        text={props.text}
        model={props.model}
        steps={props.steps}
        approval={props.approval}
        board={props.board}
      />
    </div>
  );
}

/**
 * The app's line for a turn that was stopped or failed, under what the agent had written and done
 * before it ended.
 */
export function SystemLine(
  props: { readonly line: Extract<ChatLine, { readonly kind: "system" }> },
): ReactNode {
  const { line } = props;
  return (
    <div data-chat-system={line.tone} className="w-full min-w-0">
      <PartialWork
        text={line.text}
        steps={line.steps}
        model={line.model}
        approval={line.approval}
        board={line.turn?.board ?? line.steps[0]?.board}
      />
      <SystemNotice line={line} />
      <TurnSummaryRow turn={line.turn} />
    </div>
  );
}

/**
 * The notice itself: calm words by the code, with Open settings where the fix is there.
 */
function SystemNotice(
  props: { readonly line: Extract<ChatLine, { readonly kind: "system" }> },
): ReactNode {
  const translate = useTranslate();
  const { line } = props;
  if (line.tone === "stopped") {
    return (
      <div data-chat-line="stopped">
        <Nui.ChatMessage role="system">{translate("agentChat.stopped")}</Nui.ChatMessage>
      </div>
    );
  }
  const words = failureWords(line.code);
  return (
    <div data-chat-line="error" data-chat-code={line.code ?? undefined}>
      <Nui.ChatMessage
        role="system"
        tone="danger"
        {...(words.settings
          ? {
            actions: rowActions([{
              label: translate("agentChat.action.openSettings"),
              value: "settings",
            }]),
            onAction: () => useAppStore.getState().openSettings("agents"),
          }
          : {})}
      >
        {failureSentence(line.code, line.model, translate)}
      </Nui.ChatMessage>
    </div>
  );
}
