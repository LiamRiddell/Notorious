/**
 * @module
 * The card the agent's changes wait at (agent chat step 10, ADR-0541, docs/features/agent-chat.md
 * section 5.12). While asking is on, the turn's first changing call is held and this card says what
 * the agent plans, in the same plain words the steps use, with three buttons: Don't allow, Allow
 * once (the primary) and Allow for this chat. It never takes the keyboard: it is a group with a
 * heading the screen reader finds, its buttons are the next stop after the log, and a short assertive
 * region says once that it waits. When it is answered it becomes one line: "Allowed", "Allowed for
 * this chat", "Not allowed. The agent was told." or, when the turn stopped first, "Stopped before you
 * answered. Nothing was changed." Escape is not taken here: it leaves the chat as it does everywhere
 * (ADR-0534) and the card keeps waiting, shown on the chat's button as "Waiting for you".
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Waiting: run.approval waiting
 *   Waiting --> Pressed: a button is pressed
 *   Pressed --> Allowed: allowed
 *   Pressed --> AllowedChat: allowedChat
 *   Pressed --> Denied: denied
 *   Waiting --> Expired: Stop, the run ends
 *   Pressed --> Expired: the run ended first
 * ```
 */
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { animateSurface } from "@notorious/ui/motion";
import { type AiAgentTranslate, type AiAgentWordId, useTranslate } from "./aiAgentWords.ts";
import type { ApprovalCardState, StepLine } from "./chatSession.ts";
import { stepWords } from "./stepPhrases.ts";

/**
 * What the buttons of a card answer.
 */
export type CardChoice = "deny" | "once" | "chat";

/**
 * The most planned lines the card draws; the rest are said as a count, so a turn of hundreds of
 * calls does not make a card taller than the panel.
 */
export const MAX_PLANNED_LINES = 8;

/**
 * The words of each state a card settles into.
 */
const SETTLED: Readonly<Record<Exclude<ApprovalCardState["status"], "waiting">, AiAgentWordId>> = {
  allowed: "agentChat.approval.allowed",
  allowedChat: "agentChat.approval.allowedChat",
  denied: "agentChat.approval.denied",
  expired: "agentChat.approval.expired",
};

/**
 * The card's classes: the card, a 1 px strong border, `space-4` of padding, the island item's
 * corners and `space-2` between its parts.
 */
const CARD_CLASSES = "flex flex-col gap-[var(--space-2)] rounded-[var(--radius-island-item)] " +
  "bg-card border-[length:var(--stroke-hairline)] border-solid border-[color:var(--border-strong)] " +
  "p-[var(--space-4)] text-foreground";

/**
 * The planned lines, one for each call held, in the words the steps use; the lines past
 * `MAX_PLANNED_LINES` are one more line that counts them.
 */
export function plannedLines(
  card: ApprovalCardState,
  steps: readonly StepLine[],
  translate: AiAgentTranslate,
): { readonly lines: readonly string[]; readonly more: number } {
  const byId = new Map(steps.map((step) => [step.id, step]));
  const lines: string[] = [];
  let more = 0;
  for (const id of card.steps) {
    const step = byId.get(id);
    if (step === undefined) continue;
    if (lines.length >= MAX_PLANNED_LINES) more += 1;
    else lines.push(stepWords({ ...step, state: "running" }, translate).text);
  }
  return { lines, more };
}

/**
 * The card for a request that waits, with its buttons.
 */
function WaitingCard(
  props: {
    readonly card: ApprovalCardState;
    readonly steps: readonly StepLine[];
    readonly board: string;
    readonly answer: (choice: CardChoice) => void;
    readonly leaving: boolean;
    readonly boxRef: React.RefObject<HTMLDivElement | null>;
  },
): ReactNode {
  const translate = useTranslate();
  const [pressed, setPressed] = useState<CardChoice | null>(null);
  const titleId = `approval-${props.card.request}`;
  const agent = translate("agentChat.agentName");
  const planned = plannedLines(props.card, props.steps, translate);
  const choose = (choice: CardChoice): void => {
    // One press is one answer: the buttons rest while the core takes it.
    if (pressed !== null || props.leaving) return;
    setPressed(choice);
    props.answer(choice);
  };
  const resting = pressed !== null || props.leaving;
  return (
    <div
      ref={props.boxRef}
      role="group"
      aria-labelledby={titleId}
      aria-busy={resting}
      data-approval-card={props.card.status}
      className={CARD_CLASSES}
    >
      <h3
        id={titleId}
        className="m-0 text-[length:var(--text-label-size)] leading-[var(--text-label-line)] font-semibold"
        dir="auto"
      >
        {translate("agentChat.approval.title", { agent, board: props.board })}
      </h3>
      {planned.lines.length === 0 ? null : (
        <ul
          aria-label={translate("agentChat.approval.list")}
          className="m-0 list-disc ps-[var(--space-4)] text-[length:var(--text-small-size)] leading-[var(--text-small-line)]"
        >
          {planned.lines.map((line, place) => <li key={place} dir="auto">{line}</li>)}
          {planned.more === 0
            ? null
            : <li>{translate("agentChat.chip.more", { count: planned.more })}</li>}
        </ul>
      )}
      <p className="m-0 text-[length:var(--text-caption-size)] leading-[var(--text-caption-line)] text-muted-foreground">
        {translate("agentChat.approval.note")}
      </p>
      <div className="flex flex-wrap items-center justify-end gap-[var(--space-2)]">
        <Nui.Button size="sm" variant="outline" disabled={resting} onClick={() => choose("deny")}>
          {translate("agentChat.approval.deny")}
        </Nui.Button>
        <Nui.Button size="sm" variant="outline" disabled={resting} onClick={() => choose("chat")}>
          {translate("agentChat.approval.chat")}
        </Nui.Button>
        <Nui.Button size="sm" variant="default" disabled={resting} onClick={() => choose("once")}>
          {translate("agentChat.approval.once")}
        </Nui.Button>
      </div>
    </div>
  );
}

/**
 * The request whose answer was given with the keyboard in the card: the line that card settles into
 * takes the keyboard, and it may be a new line (the live row is replaced by the finished turn's), so
 * the wish is kept here and not in the card that was pressed.
 */
let focusRequest: string | null = null;

/**
 * The card an answered request settles into: one calm line. When the keyboard was in the card the
 * line takes it, so focus never falls to the page; the words are said by the card's own live region.
 */
function SettledLine(
  props: { readonly status: ApprovalCardState["status"]; readonly request: string },
): ReactNode {
  const translate = useTranslate();
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (box.current === null) return;
    void animateSurface(box.current, "row.add");
    const line = box.current;
    if (focusRequest === props.request) {
      focusRequest = null;
      line.focus({ preventScroll: true });
    }
    // A line that goes while it holds the keyboard (the live row gives way to the finished turn's)
    // hands the wish on to the line that replaces it.
    return () => {
      if (line.contains(document.activeElement)) focusRequest = props.request;
    };
  }, [props.request]);
  // A card that still waits is not a line: the waiting card is drawn instead.
  if (props.status === "waiting") return null;
  return (
    <div ref={box} tabIndex={-1} data-approval-card={props.status} data-approval-line="">
      <Nui.ChatMessage role="system" tone="neutral">
        {translate(SETTLED[props.status])}
      </Nui.ChatMessage>
    </div>
  );
}

/**
 * What the card's two live regions say now: the assertive one when a card has just begun to wait,
 * and the polite one when it has just been answered. Both regions are on the page empty first and
 * filled afterward, since a region inserted already holding its text may not be announced; a card
 * drawn already answered (a line of an earlier turn) says nothing.
 */
export function cardSaying(
  was: ApprovalCardState["status"] | null,
  now: ApprovalCardState["status"],
): { readonly alert: boolean; readonly status: boolean } {
  return { alert: now === "waiting", status: was === "waiting" && now !== "waiting" };
}

/**
 * The approval card of a turn, in whichever state its request is in. `answer` is what a press
 * runs; the steps give the planned lines their words, and `board` is the name the title says.
 */
export function ApprovalCard(
  props: {
    readonly card: ApprovalCardState;
    readonly steps: readonly StepLine[];
    readonly board: string;
    readonly answer: (choice: CardChoice) => void;
  },
): ReactNode {
  const translate = useTranslate();
  const waiting = props.card.status === "waiting";
  const box = useRef<HTMLDivElement>(null);
  const [leaving, setLeaving] = useState(false);
  const was = useRef(waiting);
  const before = useRef<ApprovalCardState["status"] | null>(null);
  const [said, setSaid] = useState({ alert: "", status: "" });
  const agent = translate("agentChat.agentName");
  // The card comes in as a row does, and a card that is answered goes out as one leaves, then
  // gives way to its line, so neither surface just appears or vanishes.
  useLayoutEffect(() => {
    if (waiting && box.current !== null) void animateSurface(box.current, "row.add");
  }, [waiting]);
  useLayoutEffect(() => {
    if (!was.current || waiting) {
      was.current = waiting;
      return;
    }
    was.current = false;
    if (box.current === null) return;
    setLeaving(true);
    void animateSurface(box.current, "row.remove").then(() => setLeaving(false));
  }, [waiting]);
  // The live regions are filled after they are on the page, once for each change of the card.
  useEffect(() => {
    const saying = cardSaying(before.current, props.card.status);
    before.current = props.card.status;
    setSaid({
      alert: saying.alert
        ? translate("agentChat.approval.announce", { agent, board: props.board })
        : "",
      status: saying.status && props.card.status !== "waiting"
        ? translate(SETTLED[props.card.status])
        : "",
    });
  }, [props.card.status, props.board, agent, translate]);
  const answer = (choice: CardChoice): void => {
    // The keyboard goes to the line the card becomes, if it was in the card when it was answered.
    if (box.current?.contains(document.activeElement) === true) focusRequest = props.card.request;
    props.answer(choice);
  };
  return (
    <div data-approval-slot="">
      <span role="alert" className="sr-only" data-approval-announce="">{said.alert}</span>
      <span role="status" className="sr-only" data-approval-said="">{said.status}</span>
      {waiting || leaving
        ? (
          <WaitingCard
            card={props.card}
            steps={props.steps}
            board={props.board}
            answer={answer}
            leaving={leaving}
            boxRef={box}
          />
        )
        : <SettledLine status={props.card.status} request={props.card.request} />}
    </div>
  );
}
