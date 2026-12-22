/**
 * @module
 * The comment composer (ADR-0485, #1910): a box to write in. Enter posts and Shift+Enter starts a
 * line; Esc leaves, the draft kept when it holds text; `@` offers the people who can be mentioned.
 * The composer has an emoji button before Send, as the reference whiteboard's has, in its one row and in the reply: it opens a grid of the
 * bundled emoji the reaction picker offers (no network), and a choice is written at the caret and
 * the caret put after it, so typing goes on from there. Esc on the grid closes it and leaves the
 * composer as it was.
 *
 * ```mermaid
 * flowchart LR
 *   TYPE["Typing"] --> BOX["The field"]
 *   AT["@"] --> PEOPLE["People to mention"] --> BOX
 *   FACE["Emoji button"] --> GRID["The bundled emoji"] -->|"insertAtCaret"| BOX
 *   BOX -->|"Enter or Send"| POST["onSubmit"]
 * ```
 */
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { type CommentAuthor, MAX_COMMENT_TEXT, namesAuthor } from "@notorious/protocol";
import { Nui } from "@notorious/ui/kit";
import { PICKABLE_EMOJI } from "@notorious/app/plugin";
import { translate } from "./commentsWords.ts";
import type { BoardComments } from "./boardComments.ts";
import { cardStepOf } from "./commentStepKeys.ts";
import type { StepDirection } from "./commentStepping.ts";
import {
  applyMention,
  insertAtCaret,
  mentionOptions,
  mentionQuery,
  postable,
} from "./commentModel.ts";

/**
 * What a composer is given: its words, the draft it starts with and what it tells its host.
 */
export interface ComposerProps {
  /**
   * One row, as the reference whiteboard's comment composer is (ADR-0485): the field, the emoji
   * button and the send arrow inside the card's one line, the send dimmed while the field is empty.
   */
  readonly row?: boolean;
  readonly label: string;
  readonly placeholder: string;
  readonly initial: string;
  readonly submit: string;
  readonly comments: BoardComments;
  readonly onType: (text: string) => void;
  readonly onSubmit: (text: string, mentions: readonly CommentAuthor[]) => Promise<boolean>;
  readonly onCancel: (text: string) => void;
  /**
   * Steps to the next or previous thread on Alt+PageDown and Alt+PageUp, for the reply box of a
   * thread's card only (#1907): left out for a new comment and for a message being edited, whose
   * words a step would leave behind.
   */
  readonly onStep?: (direction: StepDirection) => void;
}

/**
 * The grid of emoji a choice is made from: each is a button named for its emoji, Esc closes it.
 */
function EmojiGrid(
  props: { readonly onPick: (emoji: string) => void; readonly onClose: () => void },
): ReactNode {
  return (
    <div
      role="dialog"
      aria-label={translate("thr.emojiPicker")}
      data-elevation="raised"
      data-emoji-grid=""
      className="nui-float absolute bottom-full end-0 z-[var(--z-popover)] mb-[var(--space-1)] grid max-h-[calc(var(--control-md)*5)] grid-cols-6 gap-[var(--space-0-5)] overflow-y-auto p-[var(--space-1)]"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        props.onClose();
      }}
    >
      {PICKABLE_EMOJI.map((entry) => (
        <button
          key={entry.emoji}
          type="button"
          aria-label={entry.name}
          data-tip={entry.name}
          className="nui-focus size-[var(--control-md)] rounded-[var(--radius-island-item)] text-body hover:bg-muted"
          onClick={() => props.onPick(entry.emoji)}
        >
          {entry.emoji}
        </button>
      ))}
    </div>
  );
}

/**
 * A box to write in: Enter posts, Shift+Enter starts a line, Esc leaves (the draft kept when it
 * holds text), `@` offers the people who can be mentioned and, in its one row, the emoji button
 * writes an emoji at the caret.
 */
export function Composer(props: ComposerProps): ReactNode {
  const [text, setText] = useState(props.initial);
  const [caret, setCaret] = useState(props.initial.length);
  const [picked, setPicked] = useState<readonly CommentAuthor[]>([]);
  const [choice, setChoice] = useState(0);
  const [sending, setSending] = useState(false);
  const [faces, setFaces] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  // The press that placed the pin gives the board the keyboard as it ends, after this mounts: the
  // field takes it a frame later, so typing goes in with no click (#1861).
  useEffect(() => {
    // Not for a card already leaving: Escape a frame after it opened has given the keyboard back.
    const frame = requestAnimationFrame(() => {
      const field = box.current;
      if (field !== null && field.closest("[data-leaving]") === null) field.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const query = mentionQuery(text, caret);
  const options = query === null
    ? []
    : mentionOptions(props.comments.people(), query.query, props.comments.me());
  const choose = (author: CommentAuthor) => {
    if (query === null) return;
    const next = applyMention(text, caret, query.start, author);
    setText(next.text);
    setCaret(next.caret);
    setPicked([
      ...picked.filter((one) => one.name !== author.name || one.kind !== author.kind),
      author,
    ]);
    props.onType(next.text);
    queueMicrotask(() => box.current?.setSelectionRange(next.caret, next.caret));
  };
  const insertEmoji = (emoji: string) => {
    // The caret the field holds now, which a press on the emoji button has not moved.
    const at = box.current?.selectionStart ?? caret;
    const next = insertAtCaret(text, at, emoji);
    setFaces(false);
    if (next === null) return;
    setText(next.text);
    setCaret(next.caret);
    props.onType(next.text);
    queueMicrotask(() => {
      box.current?.focus();
      box.current?.setSelectionRange(next.caret, next.caret);
    });
  };
  const send = async () => {
    if (!postable(text) || sending) return;
    setSending(true);
    const mentions = picked.filter((one) => namesAuthor(text, one));
    const done = await props.onSubmit(text, mentions);
    setSending(false);
    if (done) setText("");
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    // Alt+PageDown and Alt+PageUp step on from a thread's card, once for a held key.
    const step = props.onStep === undefined ? null : cardStepOf(event, options.length > 0);
    if (step !== null) {
      event.preventDefault();
      event.stopPropagation();
      if (step.run) props.onStep?.(step.direction);
      return;
    }
    const offered = options[choice] ?? options[0];
    if (options.length > 0 && event.key === "ArrowDown") {
      event.preventDefault();
      setChoice((choice + 1) % options.length);
    } else if (options.length > 0 && event.key === "ArrowUp") {
      event.preventDefault();
      setChoice((choice + options.length - 1) % options.length);
    } else if (offered !== undefined && (event.key === "Enter" || event.key === "Tab")) {
      event.preventDefault();
      choose(offered);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (options.length > 0) setCaret(0);
      else props.onCancel(text);
    } else if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  };
  const row = props.row === true;
  const emojiControls = (
    <>
      <Nui.Button
        variant="ghost"
        size="icon-sm"
        icon="smile"
        label={translate("thr.emoji")}
        className="nui-composer__emoji"
        aria-expanded={faces}
        onClick={() => setFaces(!faces)}
      />
      {faces ? <EmojiGrid onPick={insertEmoji} onClose={() => setFaces(false)} /> : null}
    </>
  );
  return (
    <div
      className={row
        ? "relative flex min-w-0 flex-1 items-center gap-[var(--space-2)]"
        : "relative flex flex-col gap-[var(--space-2)]"}
    >
      <textarea
        ref={box}
        aria-label={props.label}
        placeholder={props.placeholder}
        rows={row ? 1 : 2}
        autoFocus
        maxLength={MAX_COMMENT_TEXT}
        value={text}
        className={row ? "nui-composer__field text-body" : "nui-comment-composer text-body"}
        onChange={(event) => {
          setText(event.target.value);
          setCaret(event.target.selectionStart);
          setChoice(0);
          props.onType(event.target.value);
        }}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
        onKeyDown={onKeyDown}
      />
      {options.length > 0
        ? (
          <ul
            role="listbox"
            aria-label={translate("thr.mentions")}
            data-elevation="raised"
            className="nui-float absolute inset-x-0 bottom-full z-[var(--z-popover)] mb-[var(--space-1)] p-[var(--space-1)]"
          >
            {options.map((author, index) => (
              <li
                key={`${author.kind}:${author.name}`}
                role="option"
                aria-selected={index === choice}
                className={`cursor-pointer rounded-[var(--radius-island-item)] px-[var(--space-2)] py-[var(--space-1)] text-body ${
                  index === choice ? "bg-muted" : ""
                }`}
                onPointerDown={(event) => {
                  event.preventDefault();
                  choose(author);
                }}
              >
                {author.kind === "agent"
                  ? translate("thr.mentionBot", { name: author.name })
                  : author.name}
              </li>
            ))}
          </ul>
        )
        : null}
      {row
        ? (
          <>
            {emojiControls}
            <Nui.Button
              variant="ghost"
              size="icon-sm"
              icon="arrow-up"
              label={props.submit}
              className="nui-composer__send"
              disabled={!postable(text) || sending}
              onClick={() => void send()}
            />
          </>
        )
        : (
          <div className="flex justify-end gap-[var(--space-2)]">
            {emojiControls}
            <Nui.Button
              variant="default"
              size="sm"
              disabled={!postable(text) || sending}
              onClick={() => void send()}
            >
              {props.submit}
            </Nui.Button>
          </div>
        )}
    </div>
  );
}
