/**
 * @module
 * The chat's composer (agent chat step 5, docs/features/agent-chat.md sections 5.2 and 5.18): the
 * one card with the field in it that is the bar at rest and, as the same element, the composer in
 * the floating panel, the docked column and full screen. It is one element in every shape, so a
 * change of shape never remounts it and the focus, the caret, the selection and the draft stay.
 * Outside the bar it carries the context chips and the See popover above the field and the length
 * counter and the notes of the field below it; the bar keeps one line and shows what the agent will
 * be asked about in its placeholder instead.
 *
 * The draft lives in the chat's store. Enter sends it (step 6): the chat refuses by name, in the
 * field's note, when there is no model, no board or a turn still running, and keeps the draft. While
 * a turn runs the field stays editable so the next message can be written, and the button is Stop.
 * Shift+Enter makes a new line, and Enter in the middle of an input method's composition does
 * neither. The field takes at most 4,000 characters:
 * a paste past that is cut to fit, without splitting a character, and says so.
 *
 * ```mermaid
 * flowchart TB
 *   CARD["Composer card: one element"] --> CHIPS["Chip row + See button (not in the bar)"]
 *   CARD --> POPOVER["See popover, above the card"]
 *   CARD --> FIELD["Field: grows to 8 lines, never remounts"]
 *   CARD --> FOOT["Counter and notes (not in the bar)"]
 * ```
 */
import {
  type ChangeEvent,
  type ClipboardEvent,
  type CSSProperties,
  forwardRef,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Nui } from "@notorious/ui/kit";
import { useAppStore, useBoardStore } from "@notorious/app/plugin";
import { type AiAgentWordId as WordId, useTranslate } from "./aiAgentWords.ts";
import type { SendRefusal } from "./chatSession.ts";
import type { ContextChipData, ContextInput, DerivedContext } from "./chatContext.ts";
import { placeholderWords } from "./chatContextWords.ts";
import {
  counterFor,
  FIELD_LIMIT,
  FIELD_MAX_LINES,
  isPlainEnter,
  pasteResult,
} from "./composerField.ts";
import { ChipRow, type ChipRun } from "./contextChips.tsx";
import { chipState, offPlaceholderId } from "./modelMenuData.ts";
import { AgentOffLine, ModelPicker } from "./modelPicker.tsx";
import { SeeButton, SeePopover } from "./seePopover.tsx";

export { isPlainEnter } from "./composerField.ts";

/**
 * What the composer is given: whether it is the bar (one line, no chips), whether the key caps are
 * hidden (a bar narrower than `bp-ask-bar-compact`), the draft, and the context.
 */
export interface ComposerProps {
  readonly bar: boolean;
  readonly compact: boolean;
  readonly draft: string;
  readonly onDraft: (draft: string) => void;
  /**
   * The field took the keyboard: at rest this expands the bar.
   */
  readonly onFocusField: () => void;
  readonly derived: DerivedContext;
  readonly input: ContextInput;
  readonly chips: readonly ContextChipData[];
  /**
   * Runs a context command by name, as a chip's button or key does.
   */
  readonly onRun: ChipRun;
  /**
   * Reads the window's context now, for a press into the field.
   */
  readonly onRefresh: () => void;
  /**
   * A refusal the person can fix, said in the field's note until the next command runs.
   */
  readonly notice?: string | null;
  /**
   * Sends the draft (Enter, or the Send button).
   */
  readonly onSend: () => void;
  /**
   * Stops the running turn (the Stop button).
   */
  readonly onStop: () => void;
  /**
   * Whether a turn is running: Send is Stop.
   */
  readonly busy: boolean;
  /**
   * Why the last send was refused, said in the field's note until the draft changes.
   */
  readonly refusal: SendRefusal | null;
}

/**
 * The popover's life: shut, open, or leaving.
 */
type SeeState = "closed" | "open" | "closing";

/**
 * What the foot of the field says besides the counter and a refusal.
 */
type Note = "cut" | null;

/**
 * The words of each refusal of a send, by the refusal.
 */
const REFUSAL_WORDS: Readonly<Record<SendRefusal, WordId | null>> = Object.freeze({
  empty: null,
  busy: "agentChat.send.busy",
  noModel: "agentChat.send.noModel",
  disabled: "agentChat.send.disabled",
  noCore: "agentChat.send.noCore",
  tooLong: "agentChat.send.tooLong",
});

/**
 * The card's classes: the kit's one focus ring, a gap off the card, while the caret is in its field
 * (#4181). A button in the card draws its own ring, so the card draws none for it.
 */
const CARD_CLASSES =
  "has-[textarea:focus-visible]:outline-solid has-[textarea:focus-visible]:outline-[var(--ring)] " +
  "has-[textarea:focus-visible]:outline-[length:var(--focus-ring-width)] " +
  "has-[textarea:focus-visible]:outline-offset-[var(--focus-ring-gap)]";

/**
 * The field's style: a single line in the bar, and in the other shapes as many lines as the text
 * has up to eight, then scrolling, sized by the field itself so no measure runs per key.
 */
function fieldStyle(bar: boolean): CSSProperties {
  const line = "calc(var(--control-sm) - 2 * var(--space-1))";
  const base: CSSProperties = {
    position: "relative",
    flex: "1 1 auto",
    minWidth: 0,
    padding: "var(--space-1)",
    margin: 0,
    border: "none",
    outline: "none",
    resize: "none",
    background: "transparent",
    color: "inherit",
    font: "inherit",
    fontSize: "var(--text-body-size)",
    lineHeight: line,
  };
  if (bar) return { ...base, height: "var(--control-sm)", overflow: "hidden" };
  return {
    ...base,
    fieldSizing: "content",
    minHeight: "var(--control-sm)",
    maxHeight: `calc(${FIELD_MAX_LINES} * ${line} + 2 * var(--space-1))`,
    overflowY: "auto",
  };
}

/**
 * Send, or Stop while a turn runs (section 5.25): an icon button at the end of the field's row.
 * Send is disabled while there is nothing to send or no model is set up; Stop is always there
 * while a turn runs, so the person can end it.
 */
function SendButton(
  props: {
    readonly busy: boolean;
    readonly empty: boolean;
    readonly ready: boolean;
    readonly onSend: () => void;
    readonly onStop: () => void;
  },
): ReactNode {
  const translate = useTranslate();
  const name = props.busy ? translate("agentChat.send.stop") : translate("agentChat.send.button");
  const disabled = !props.busy && (props.empty || !props.ready);
  // At the foot of the row, so a field of many lines keeps its button beside the last line.
  return (
    <span style={{ alignSelf: "flex-end", display: "inline-flex" }}>
      <Nui.Button
        variant={props.busy || !props.empty ? "default" : "secondary"}
        size="icon-sm"
        icon={props.busy ? "stop" : "arrow-up"}
        aria-label={name}
        data-tip={name}
        data-chat-send={props.busy ? "stop" : "send"}
        disabled={disabled}
        onClick={props.busy ? props.onStop : props.onSend}
      />
    </span>
  );
}

/**
 * The composer. The field is handed up through the ref, so the layer can move the keyboard to it
 * without a query.
 */
export const Composer = forwardRef<HTMLTextAreaElement, ComposerProps>(
  function Composer(props, forwarded): ReactNode {
    const translate = useTranslate();
    const ready = useBoardStore((state) => state.agentsReady);
    // A core that reports agents has a model to choose; the chip and its line are drawn only then,
    // and never in the bar, which keeps one line.
    const hasAgents = useAppStore((state) => state.app?.agents !== undefined) && !props.bar;
    const own = useRef<HTMLTextAreaElement | null>(null);
    const caret = useRef<number | null>(null);
    const [note, setNote] = useState<Note>(null);
    const [see, setSee] = useState<SeeState>("closed");
    const anchor = useRef<HTMLSpanElement>(null);
    const card = useRef<HTMLDivElement>(null);
    const popoverId = useId();
    const label = translate("agentChat.composer.field");
    const modelsSetUp = useAppStore((state) => (state.app?.models?.length ?? 0) > 0);
    // A chosen model whose agent is turned off says why, not "Choose a model".
    const offCode = useAppStore((state) => {
      const chip = chipState(state.app);
      return chip !== null && chip.kind === "off" ? chip.reason.code : null;
    });
    const placeholder = ready
      ? placeholderWords(props.chips, translate) ?? label
      : offCode !== null
      ? translate(offPlaceholderId(offCode))
      : translate(modelsSetUp ? "agentChat.bar.chooseModel" : "agentChat.bar.notReady");
    const attach = useCallback((element: HTMLTextAreaElement | null) => {
      own.current = element;
      if (typeof forwarded === "function") forwarded(element);
      else if (forwarded !== null) forwarded.current = element;
    }, [forwarded]);
    // After a paste that was cut, the caret goes where the pasted text ended.
    useLayoutEffect(() => {
      if (caret.current === null || own.current === null) return;
      own.current.setSelectionRange(caret.current, caret.current);
      caret.current = null;
    });
    // Closing gives the keyboard back to the eye button only when the keyboard closed it (Escape or
    // the button); a press elsewhere has taken the keyboard where the person pointed.
    const closeSee = (restoreFocus: boolean) => {
      setSee("closing");
      if (restoreFocus) anchor.current?.querySelector("button")?.focus({ preventScroll: true });
    };
    const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
      const field = event.currentTarget;
      const pasted = event.clipboardData.getData("text/plain");
      if (
        field.value.length - (field.selectionEnd - field.selectionStart) + pasted.length <=
          FIELD_LIMIT
      ) {
        return;
      }
      event.preventDefault();
      const result = pasteResult(field.value, field.selectionStart, field.selectionEnd, pasted);
      caret.current = result.caret;
      props.onDraft(result.value);
      setNote(result.cut ? "cut" : null);
    };
    const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (!isPlainEnter(event)) return;
      event.preventDefault();
      props.onSend();
    };
    const counter = counterFor(props.draft.length);
    const refusalWords = props.refusal === null ? null : REFUSAL_WORDS[props.refusal];
    const noteText = props.notice !== undefined && props.notice !== null
      ? props.notice
      : refusalWords !== null
      ? translate(refusalWords)
      : note === "cut"
      ? translate("agentChat.limit.cut")
      : counter?.reached === true
      ? translate("agentChat.limit.reached")
      : "";
    const showChips = !props.bar && ready;
    // The popover belongs to the chips: with them gone (the bar) it is shut, so it does not come
    // back, or pull the keyboard, when they do.
    useEffect(() => {
      if (!showChips) setSee("closed");
    }, [showChips]);
    // A note about Enter is about the shape it was said in.
    useEffect(() => setNote(null), [props.bar]);
    return (
      <div
        ref={card}
        data-chat-composer=""
        className={CARD_CLASSES}
        style={{
          position: "relative",
          display: "flex",
          flexDirection: "column",
          gap: "var(--space-1)",
          boxSizing: "border-box",
          width: "100%",
          minHeight: "calc(var(--control-sm) + 2 * var(--space-2) + 2 * var(--stroke-hairline))",
          padding: "var(--space-2)",
          borderRadius: "var(--radius-island)",
          background: "var(--card)",
          border: "var(--stroke-hairline) solid var(--border)",
          color: "var(--foreground)",
        }}
      >
        <span
          data-bar-shadow=""
          aria-hidden="true"
          style={{
            position: "absolute",
            inset: 0,
            borderRadius: "var(--radius-island)",
            boxShadow: "var(--shadow-float)",
            pointerEvents: "none",
          }}
        />
        {showChips
          ? (
            <div
              data-chip-strip=""
              style={{
                position: "relative",
                display: "flex",
                alignItems: "center",
                gap: "var(--space-1)",
                minWidth: 0,
              }}
            >
              <ChipRow
                chips={props.chips}
                run={props.onRun}
                toField={() => own.current?.focus({ preventScroll: true })}
              />
              <SeeButton
                open={see === "open"}
                anchor={anchor}
                controls={popoverId}
                onPress={() => see === "open" ? closeSee(true) : setSee("open")}
              />
            </div>
          )
          : null}
        {showChips && see !== "closed"
          ? (
            <SeePopover
              id={popoverId}
              derived={props.derived}
              input={props.input}
              chips={props.chips}
              closing={see === "closing"}
              onClose={closeSee}
              onGone={() => setSee((now) => now === "closing" ? "closed" : now)}
              outside={anchor}
            />
          )
          : null}
        {hasAgents ? <AgentOffLine /> : null}
        <div
          data-composer-row=""
          style={{
            position: "relative",
            display: "flex",
            alignItems: "center",
            gap: "var(--space-1)",
          }}
        >
          <textarea
            ref={attach}
            rows={1}
            maxLength={FIELD_LIMIT}
            aria-label={label}
            aria-keyshortcuts="Control+J"
            readOnly={!ready}
            value={props.draft}
            placeholder={placeholder}
            onFocus={() => {
              props.onRefresh();
              props.onFocusField();
            }}
            onChange={(event: ChangeEvent<HTMLTextAreaElement>) => {
              setNote(null);
              props.onDraft(event.target.value);
            }}
            onPaste={onPaste}
            onKeyDown={onKeyDown}
            style={fieldStyle(props.bar)}
          />
          {props.compact || !ready || !props.bar || props.busy
            ? null
            : <Nui.Kbd keys="Ctrl J" size="sm" />}
          {props.bar && !props.busy ? null : (
            <SendButton
              busy={props.busy}
              empty={props.draft.trim() === ""}
              ready={ready}
              onSend={props.onSend}
              onStop={props.onStop}
            />
          )}
        </div>
        {hasAgents
          ? (
            <div
              data-composer-tools=""
              style={{ display: "flex", alignItems: "center", gap: "var(--space-1)", minWidth: 0 }}
            >
              <ModelPicker />
            </div>
          )
          : null}
        <span role="status" className="sr-only" data-composer-live="">{noteText}</span>
        {props.bar || (noteText === "" && counter === null) ? null : (
          <div
            data-composer-foot=""
            aria-hidden="true"
            style={{
              display: "flex",
              justifyContent: "space-between",
              gap: "var(--space-2)",
              padding: "0 var(--space-1-5)",
              fontSize: "var(--text-caption-size)",
              lineHeight: "var(--text-caption-line)",
              color: "var(--muted-foreground)",
            }}
          >
            <span data-composer-note="">{noteText}</span>
            {counter === null ? null : (
              <span data-composer-counter="">
                {translate("agentChat.limit.left", { count: counter.left })}
              </span>
            )}
          </div>
        )}
      </div>
    );
  },
);
