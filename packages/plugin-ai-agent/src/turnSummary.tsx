/**
 * @module
 * What a turn changed, and the way back (agent chat step 10, ADR-0542, docs/features/agent-chat.md
 * section 5.13): one row after the turn, "Changed 8 blocks on Planning", with Show and Undo. Undo
 * takes the whole turn back in one step; the row then says the board is as it was before the turn,
 * or "Undone, except 2 blocks someone changed since" when another writer got to some first, and
 * offers Redo, which gives the turn back. Each press is one command (`app.chat.turn.undo`,
 * `app.chat.turn.redo`, `app.chat.turn.show`), so the keyboard, the palette and the buttons end in
 * the same place. The row's words live in a status region that is on the page already, so each
 * result is heard once, and a button rests while its step runs.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Changed
 *   Changed --> Undoing: Undo
 *   Undoing --> Undone: put back
 *   Undoing --> Changed: the board refused (said, Undo stays)
 *   Undoing --> Unavailable: the turn is not known any more
 *   Undone --> Redoing: Redo
 *   Redoing --> Changed: done again
 *   Redoing --> Unavailable: the history moved on
 * ```
 */
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { animateSurface } from "@notorious/ui/motion";
import { type AiAgentTranslate, useTranslate } from "./aiAgentWords.ts";
import type { SummaryState, TurnSummaryState } from "./chatSession.ts";

/**
 * What the row's buttons run: the turn's id, which the commands name.
 */
export interface TurnActions {
  readonly undo: (turn: string) => void;
  readonly redo: (turn: string) => void;
  readonly show: (turn: string) => void;
}

/**
 * The row's classes: `space-2` between its parts and `control-sm` high at least, in `text-small`.
 */
const ROW_CLASSES = "flex min-h-[var(--control-sm)] flex-wrap items-center " +
  "gap-x-[var(--space-2)] gap-y-[var(--space-1)] text-[length:var(--text-small-size)] " +
  "leading-[var(--text-small-line)] text-foreground";

/**
 * What the row says for its state: the sentence, and the second line when a step was refused.
 */
export function summaryWords(
  turn: TurnSummaryState,
  board: string,
  translate: AiAgentTranslate,
): { readonly text: string; readonly note: string } {
  const { summary } = turn;
  switch (summary.state) {
    case "undoing":
      return { text: translate("agentChat.undoing"), note: "" };
    case "redoing":
      return { text: translate("agentChat.redoing"), note: "" };
    case "unavailable":
      return { text: translate("agentChat.undo.unavailable"), note: "" };
    case "undone":
      return {
        text: summary.kept > 0
          ? translate("agentChat.undonePartly", { count: summary.kept })
          : translate("agentChat.undone", { board }),
        note: summary.refused === true ? translate("agentChat.redo.failed") : "",
      };
    case "changed":
      return {
        text: turn.blocks > 0
          ? translate("agentChat.summary.changed", { count: turn.blocks, board })
          : translate("agentChat.summary.steps", { count: turn.steps, board }),
        note: summary.refused === true ? translate("agentChat.undo.failed") : "",
      };
  }
}

/**
 * Whether the row is waiting on a step it ran.
 */
function busy(summary: SummaryState): boolean {
  return summary.state === "undoing" || summary.state === "redoing";
}

/**
 * Where the keyboard goes once a step of the row has run, when it was in the row: to the button the
 * new state offers (Redo after an Undo, Undo after a Redo or a refusal), or to the row itself when
 * the state offers none, so it never falls to the page when a button is replaced.
 */
export function focusAfter(state: SummaryState["state"]): "undo" | "redo" | "row" {
  if (state === "undone") return "redo";
  if (state === "changed") return "undo";
  return "row";
}

/**
 * The turn's summary row, in whichever state its Undo is in. `board` is the name the words say.
 */
export function TurnSummary(
  props: {
    readonly turn: TurnSummaryState;
    readonly board: string;
    readonly actions: TurnActions;
  },
): ReactNode {
  const translate = useTranslate();
  const box = useRef<HTMLDivElement>(null);
  const inside = useRef(false);
  const before = useRef<string | null>(null);
  const [said, setSaid] = useState("");
  useLayoutEffect(() => {
    if (box.current !== null) void animateSurface(box.current, "row.add");
  }, []);
  const { turn } = props;
  const { summary } = turn;
  const words = summaryWords(turn, props.board, translate);
  const resting = busy(summary);
  const showable = summary.state === "changed" ||
    (summary.state === "undone" && summary.kept > 0);
  const spoken = `${words.text} ${words.note}`.trim();
  // The row's live region is on the page empty and filled when the state changes, never at mount; and
  // when a press left the keyboard in the row, it goes to the button the new state offers.
  useEffect(() => {
    const changed = before.current !== null && before.current !== summary.state;
    before.current = summary.state;
    if (!changed) return;
    setSaid(spoken);
    if (!inside.current || busy(summary)) return;
    inside.current = false;
    const target = focusAfter(summary.state);
    const button = target === "row"
      ? null
      : box.current?.querySelector<HTMLElement>(`[data-turn-action='${target}'] button`);
    (button ?? box.current)?.focus({ preventScroll: true });
  }, [summary.state, spoken]);
  return (
    <div
      ref={box}
      tabIndex={-1}
      data-turn-summary={summary.state}
      role="group"
      aria-label={translate("agentChat.summary.label")}
      className="flex flex-col gap-[var(--space-1)] outline-none"
      onFocus={() => void (inside.current = true)}
    >
      <span role="status" className="sr-only" data-turn-said="">{said}</span>
      <div className={ROW_CLASSES}>
        {resting
          ? <Nui.WorkingIcon size="sm" label="" />
          : (
            <span className="text-muted-foreground" aria-hidden="true">
              <Nui.Icon name="check" size="sm" />
            </span>
          )}
        <span className="min-w-0 flex-1" dir="auto" data-turn-words="">{words.text}</span>
        {showable
          ? (
            <Nui.Button size="sm" variant="ghost" onClick={() => props.actions.show(turn.turn)}>
              {translate("agentChat.show")}
            </Nui.Button>
          )
          : null}
        {summary.state === "changed" || summary.state === "undoing"
          ? (
            <span key="undo" data-turn-action="undo" className="contents">
              <Nui.Button
                size="sm"
                variant="outline"
                disabled={resting}
                onClick={() => props.actions.undo(turn.turn)}
              >
                {translate("agentChat.undo")}
              </Nui.Button>
            </span>
          )
          : null}
        {summary.state === "undone" || summary.state === "redoing"
          ? (
            <span key="redo" data-turn-action="redo" className="contents">
              <Nui.Button
                size="sm"
                variant="outline"
                disabled={resting}
                onClick={() => props.actions.redo(turn.turn)}
              >
                {translate("agentChat.redo")}
              </Nui.Button>
            </span>
          )
          : null}
      </div>
      {words.note === ""
        ? null
        : (
          <span className="text-[length:var(--text-caption-size)] leading-[var(--text-caption-line)] text-muted-foreground">
            {words.note}
          </span>
        )}
    </div>
  );
}
