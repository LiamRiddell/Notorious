/**
 * @module
 * The chat's control for editing without approval (ADR-0543, docs/features/agent-chat.md sections 5.12
 * and 12): a small two-choice control under the conversation, "Ask before edits" or "Edit
 * automatically", for this chat only and kept in memory with the rest of the chat's state. It is the
 * person's on and off of `app.chat.ask`, so a press, a key and a script end in one command, none of
 * which is offered to an agent. Choosing Edit automatically says once, calmly, what it does: changes go
 * straight to the board, each turn still ends with its summary, and Undo still takes the whole turn
 * back. The words are said by a live region that is on the page empty and filled after, so a screen
 * reader hears them; the control is two toggle buttons in a group, each reached by Tab and pressed with Enter or Space,
 * and keeps the keyboard when it is pressed. Only a chat on a board has it: a chat anywhere else changes
 * nothing, so there is nothing to ask.
 */
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslate } from "./aiAgentWords.ts";
import { pressChat } from "./turnActions.ts";

/**
 * The values of the control's two choices.
 */
export type AskChoice = "ask" | "auto";

/**
 * Whether the calm line is shown: right after the person chose to edit automatically, until the next
 * turn begins or they choose to be asked again.
 */
export function noteShown(choice: AskChoice, justChose: boolean, turnRunning: boolean): boolean {
  return choice === "auto" && justChose && !turnRunning;
}

/**
 * The two choices, in the order they are read.
 */
const CHOICES = [
  { value: "ask", words: "agentChat.ask.ask" },
  { value: "auto", words: "agentChat.ask.auto" },
] as const;

/**
 * A choice: `control-sm` less the track's padding high, the width of its words, `text-label`, in the
 * kit's focus ring, pressed and hovered in the muted fill, with the fill's change in a fast ease.
 */
const PART =
  "inline-flex min-h-[calc(var(--control-sm)_-_var(--space-1))] cursor-pointer items-center " +
  "rounded-full border-0 px-[var(--space-3)] text-[length:var(--text-label-size)] " +
  "leading-[var(--text-label-line)] font-[var(--text-label-weight)] outline-none " +
  "focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-selection active:bg-muted";

/**
 * The chosen choice: the muted fill and the foreground.
 */
const CHOSEN = "bg-muted text-foreground";

/**
 * A choice not chosen: no fill, the muted foreground, the fill on hover.
 */
const OTHER = "bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground";

/**
 * The control and its line. `off` is whether asking is off for this chat (Edit automatically), and
 * `turnRunning` whether a turn runs now.
 */
export function AskControl(
  props: { readonly off: boolean; readonly turnRunning: boolean },
): ReactNode {
  const translate = useTranslate();
  const choice: AskChoice = props.off ? "auto" : "ask";
  const [justChose, setJustChose] = useState(false);
  const [said, setSaid] = useState("");
  const before = useRef<AskChoice | null>(null);
  const note = translate("agentChat.ask.autoNote");
  const shown = noteShown(choice, justChose, props.turnRunning);
  // The line is said once: a turn beginning ends it.
  useEffect(() => {
    if (props.turnRunning) setJustChose(false);
  }, [props.turnRunning]);
  // The live region is on the page empty and filled after a change of the choice, never at mount.
  useEffect(() => {
    const changed = before.current !== null && before.current !== choice;
    before.current = choice;
    if (changed) setSaid(choice === "auto" ? note : "");
  }, [choice, note]);
  return (
    <div
      data-chat-ask=""
      data-choice={choice}
      className="flex shrink-0 flex-col gap-[var(--space-1)]"
    >
      <span role="status" className="sr-only" data-chat-ask-said="">{said}</span>
      <div
        role="group"
        aria-label={translate("agentChat.ask.label")}
        className="inline-flex w-fit items-center gap-[var(--space-0-5)] rounded-full border-[length:var(--stroke-hairline)] border-solid border-border p-[var(--space-0-5)]"
      >
        {CHOICES.map((each) => (
          <button
            key={each.value}
            type="button"
            aria-pressed={choice === each.value}
            data-ask-choice={each.value}
            className={choice === each.value ? `${PART} ${CHOSEN}` : `${PART} ${OTHER}`}
            onClick={() => {
              setJustChose(each.value === "auto");
              pressChat("app.chat.ask", { on: each.value !== "auto" });
            }}
          >
            {translate(each.words)}
          </button>
        ))}
      </div>
      {shown
        ? (
          <span
            data-chat-ask-note=""
            dir="auto"
            className="text-[length:var(--text-caption-size)] leading-[var(--text-caption-line)] text-muted-foreground"
          >
            {note}
          </span>
        )
        : null}
    </div>
  );
}
