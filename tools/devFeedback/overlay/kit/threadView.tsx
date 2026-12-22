/**
 * @module
 * One thread as a surface (ADR-0618), drawn the same in the docked inbox and in the floating card
 * beside a pin: a header with back or close, the task's title, its status and its actions as icon
 * buttons; the conversation; the line that says what Claude is doing now with a spinner and the time
 * it has taken; and the composer that replies on the thread. Made of the kit's components.
 */
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { FeedbackView } from "../../schema.ts";
import type { ChangeState } from "../changeBar.ts";
import { fieldIntent } from "../fieldKeys.ts";
import { threadColorAttribute } from "../threadColor.ts";
import {
  awaitingRunAnyway,
  holdsNoVariations,
  lastOwnerWords,
  threadTitle,
  waitsForPick,
} from "../threadModel.ts";
import { conversationOf, elapsedClock, nowLineOf } from "./conversation.ts";
import { Conversation } from "./conversationView.tsx";
import { elementLabel, statusLook } from "./inboxModel.ts";
import { Nui } from "./kitInstance.ts";
import type { PictureCache } from "./pictureCache.ts";
import { Pictures } from "./pictureView.tsx";
import type { StyleDiffStore } from "../styleDiff.ts";
import { StyleDiffCard } from "./styleDiffView.tsx";
import { IconAction, useNow } from "./primitives.tsx";

/**
 * What a thread's controls do. The overlay answers each; a view never reaches the network itself.
 */
export interface ThreadActions {
  readonly back: () => void;
  readonly close: () => void;
  readonly locate: (id: string) => void;
  readonly stop: (id: string) => void;
  readonly reopen: (id: string) => void;
  readonly dismiss: (id: string) => void;
  readonly runAnyway: (id: string) => void;
  /**
   * What became of the agent's change in a thread (ADR-0619); absent, no Done or Revert is drawn.
   */
  readonly changeOf?: (id: string) => ChangeState | undefined;
  /**
   * Commits the thread's files (`done`) or puts them back (`revert`).
   */
  readonly conclude?: (id: string, action: "done" | "revert") => void;
  /**
   * Sends words on a thread (`id`) or to Claude with no thread (null); answers whether it was sent, so
   * the field is emptied only then.
   */
  readonly send: (id: string | null, text: string) => Promise<boolean>;
  /**
   * Tells the overlay the unsent words, so a reload loses nothing.
   */
  readonly draft: (id: string | null, text: string) => void;
  /**
   * Where the thread's pictures are loaded from (ADR-0621); absent, a picture says it is unavailable.
   */
  readonly pictures?: PictureCache;
  /**
   * What the page's style changes did to the element of each thread; absent, no style card is drawn.
   */
  readonly styleDiffs?: StyleDiffStore;
}

/**
 * Done and Revert for a thread whose agent changed files (ADR-0619): both while the change is ready,
 * held off while a run is going or a press is on its way, and a calm line once committed or reverted.
 */
function ChangeButtons(
  props: { readonly view: FeedbackView; readonly actions: ThreadActions },
): ReactNode {
  const { view, actions } = props;
  const state = actions.changeOf?.(view.id);
  if (state === undefined || state.summary.state === "none" || actions.conclude === undefined) {
    return null;
  }
  if (state.summary.state !== "ready") {
    const short = state.summary.commit?.slice(0, 9) ?? "";
    return (
      <span className="element-label">
        {state.summary.state === "committed" ? `Committed ${short}`.trim() : "Reverted"}
      </span>
    );
  }
  const files = state.summary.files.length;
  const count = files === 1 ? "1 file" : `${files} files`;
  // A press on its way and an agent run in progress each hold both buttons, and each says why.
  const wait = state.pending !== null
    ? "Working on it"
    : state.summary.running
    ? "Wait for the run to finish"
    : undefined;
  const conclude = actions.conclude;
  return (
    <>
      <IconAction
        icon="check"
        label={`Done: commit ${count} of this thread`}
        unavailable={wait}
        onPress={() => conclude(view.id, "done")}
      />
      <IconAction
        icon="undo-2"
        label={`Revert: put ${count} back as they were`}
        unavailable={wait}
        onPress={() => conclude(view.id, "revert")}
      />
    </>
  );
}

/**
 * The header of an open thread: where to go back, what the task is, how it stands and what can be
 * done with it. Every action is an icon button with its name in a tooltip.
 */
function ThreadHeader(
  props: {
    readonly view: FeedbackView;
    readonly mode: "dock" | "card";
    readonly actions: ThreadActions;
  },
): ReactNode {
  const { view, mode, actions } = props;
  const look = statusLook(view.status, holdsNoVariations(view) ? "none" : waitsForPick(view));
  const closed = view.status === "dismissed";
  const reopenable = view.status !== "open" && view.status !== "reopened";
  return (
    <header className="thread-head">
      <div className="thread-head-row">
        {mode === "dock"
          ? <IconAction icon="arrow-left" label="Back to all threads" onPress={actions.back} />
          : null}
        <h2 className="thread-title">{threadTitle(view)}</h2>
        <div className="thread-actions">
          {view.capture === undefined ? null : (
            <IconAction
              icon="scan"
              label="Show the element on the page"
              onPress={() => actions.locate(view.id)}
            />
          )}
          {reopenable
            ? (
              <IconAction
                icon="rotate-ccw"
                label="Reopen"
                onPress={() => actions.reopen(view.id)}
              />
            )
            : null}
          <ChangeButtons view={view} actions={actions} />
          {closed ? null : (
            <IconAction
              icon="circle-x"
              label="Set aside"
              onPress={() => actions.dismiss(view.id)}
            />
          )}
          {mode === "card"
            ? <IconAction icon="x" label="Close" kbd="Esc" onPress={actions.close} />
            : null}
        </div>
      </div>
      <div className="thread-meta">
        <span
          className="number"
          data-thread-color={threadColorAttribute(view.number)}
          aria-label={`Thread ${view.number}`}
        >
          {view.number}
        </span>
        <Nui.Badge tone={look.tone} dot size="sm">{look.words}</Nui.Badge>
        {view.capture === undefined
          ? null
          : (
            <span className="element-label" title={view.capture.element.selector}>
              {elementLabel(view)}
            </span>
          )}
      </div>
    </header>
  );
}

/**
 * The time on a step and on the whole run, as one clock when they are the same to the second and as
 * both when the run is older than the step.
 */
function timesOf(
  line: { readonly kind: string; readonly since: number; readonly runSince: number },
  now: number,
): string {
  const step = line.since === 0 ? "" : elapsedClock(now - line.since);
  const run = line.runSince === 0 || line.kind === "thinking"
    ? ""
    : elapsedClock(now - line.runSince);
  return run === "" || run === step ? step || run : step === "" ? run : `${step} · ${run}`;
}

/**
 * The line above the composer that says what Claude is doing now: its working mark, the words of
 * what it is doing, the time it has taken and a Stop. While the loop waits for the owner it says so
 * with the one control that answers. The live region is always on the page; only its words change.
 */
export function NowLine(
  props: { readonly view: FeedbackView; readonly actions: ThreadActions },
): ReactNode {
  const { view, actions } = props;
  const line = useMemo(() => nowLineOf(view), [view]);
  const now = useNow(line !== null);
  const waiting = awaitingRunAnyway(view);
  return (
    <div className="now-slot">
      <span className="visually-hidden" role="status">
        {waiting ? "Waiting for you" : line === null ? "" : line.label}
      </span>
      {line !== null
        ? (
          <div className="now" data-kind={line.kind}>
            <Nui.WorkingIcon size="sm" label="" />
            <span className="now-label">{line.label}</span>
            <span className="now-time" title="Time on this step, and on the whole run">
              {timesOf(line, now)}
            </span>
            <IconAction
              icon="square"
              label="Stop this run"
              onPress={() => actions.stop(view.id)}
            />
          </div>
        )
        : null}
      {waiting
        ? (
          <div className="now" data-kind="waiting">
            <Nui.Icon name="info" size="sm" />
            <span className="now-label">
              Waiting for you: your files have changes that are not saved.
            </span>
            <Nui.Button
              variant="default"
              size="sm"
              icon="play"
              onClick={() => actions.runAnyway(view.id)}
            >
              Run anyway
            </Nui.Button>
          </div>
        )
        : null}
    </div>
  );
}

/**
 * What the composer needs.
 */
export interface ComposerProps {
  readonly label: string;
  readonly placeholder: string;
  readonly initialText: string;
  /**
   * Changes each time the field should take focus.
   */
  readonly focusToken: number;
  readonly rows?: number;
  readonly hint?: string;
  /**
   * The owner's last words here, for Up in an empty field to bring back; null when there are none.
   */
  readonly lastWords: () => string | null;
  /**
   * Sends the words; answers whether they were sent, so the field is emptied only then.
   */
  readonly onSend: (text: string) => Promise<boolean>;
  readonly onDraft: (text: string) => void;
  /**
   * What Escape does when it leaves the field; the field loses focus when this is absent.
   */
  readonly onLeave?: () => void;
  /**
   * Controls placed before the send button.
   */
  readonly extra?: ReactNode;
}

/**
 * The composer: a field and a send button. Enter sends, Shift+Enter adds a line, Escape leaves the field
 * and never stops a run (the Stop button does), and Up in an empty field brings back the last
 * message to edit.
 */
export function Composer(props: ComposerProps): ReactNode {
  const [text, setText] = useState(props.initialText);
  const box = useRef<HTMLDivElement>(null);
  const field = (): HTMLTextAreaElement | null => box.current?.querySelector("textarea") ?? null;
  useEffect(() => {
    if (props.focusToken > 0) field()?.focus();
  }, [props.focusToken]);
  const change = (value: string): void => {
    setText(value);
    props.onDraft(value);
  };
  const send = async (): Promise<void> => {
    const words = text.trim();
    if (words === "") return;
    if (await props.onSend(words)) change("");
  };
  const key = (event: ReactKeyboardEvent): void => {
    // Only the field decides: a key on the send or cancel button next to it is that button's own.
    if (!(event.target instanceof HTMLTextAreaElement)) return;
    const intent = fieldIntent(event.nativeEvent, text === "");
    if (intent === "send") {
      event.preventDefault();
      void send();
    } else if (intent === "leave") {
      if (props.onLeave === undefined) field()?.blur();
      else props.onLeave();
    } else if (intent === "edit-last") {
      const words = props.lastWords();
      if (words === null) return;
      event.preventDefault();
      change(words);
      requestAnimationFrame(() => field()?.setSelectionRange(words.length, words.length));
    }
  };
  return (
    <div className="composer" ref={box} onKeyDown={key}>
      <Nui.Textarea
        rows={props.rows ?? 2}
        value={text}
        placeholder={props.placeholder}
        aria-label={props.placeholder}
        onChange={(event) => change(event.target.value)}
      />
      <div className="composer-foot">
        <span className="composer-hint">
          {props.hint ?? "Enter sends, Shift+Enter adds a line"}
        </span>
        {props.extra}
        <IconAction
          icon="arrow-up"
          label={props.label}
          kbd="Enter"
          variant="default"
          size="icon-sm"
          side="top"
          unavailable={text.trim() === "" ? "Write something first" : undefined}
          onPress={() => void send()}
        />
      </div>
    </div>
  );
}

/**
 * Keeps a scrolling log at its foot while the reader is there, and leaves it where they scrolled to
 * when they are not.
 */
export function useStickyFoot(dependency: unknown): RefObject<HTMLDivElement | null> {
  const scroller = useRef<HTMLDivElement>(null);
  const atFoot = useRef(true);
  useEffect(() => {
    const element = scroller.current;
    if (element === null) return;
    const onScroll = (): void => {
      atFoot.current = element.scrollHeight - element.scrollTop - element.clientHeight < 48;
    };
    element.addEventListener("scroll", onScroll, { passive: true });
    return () => element.removeEventListener("scroll", onScroll);
  }, []);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element !== null && atFoot.current) element.scrollTop = element.scrollHeight;
  }, [dependency]);
  return scroller;
}

/**
 * The whole thread surface.
 */
export function ThreadView(
  props: {
    readonly view: FeedbackView;
    readonly mode: "dock" | "card";
    readonly actions: ThreadActions;
    readonly initialText: string;
    readonly focusToken: number;
    readonly missing?: boolean;
  },
): ReactNode {
  const { view, actions } = props;
  const blocks = useMemo(() => conversationOf(view), [view]);
  const scroller = useStickyFoot(blocks);
  return (
    <div className="thread-view" data-mode={props.mode}>
      <ThreadHeader view={view} mode={props.mode} actions={actions} />
      {props.missing === true
        ? (
          <Nui.Notice tone="warning" icon>
            The element is no longer on this page. The pin shows where it was.
          </Nui.Notice>
        )
        : null}
      {actions.styleDiffs === undefined
        ? null
        : <StyleDiffCard id={view.id} number={view.number} store={actions.styleDiffs} />}
      <div
        className="log"
        data-thread-color={threadColorAttribute(view.number)}
        role="log"
        aria-label={`Thread ${view.number}`}
        tabIndex={0}
        ref={scroller}
      >
        <Pictures view={view} pictures={actions.pictures} />
        <Conversation blocks={blocks} />
      </div>
      <NowLine view={view} actions={actions} />
      <Composer
        label="Send"
        placeholder="Reply to Claude"
        initialText={props.initialText}
        focusToken={props.focusToken}
        lastWords={() => lastOwnerWords(view)}
        onSend={(words) => actions.send(view.id, words)}
        onDraft={(words) => actions.draft(view.id, words)}
        {...(props.mode === "card" ? { onLeave: actions.close } : {})}
      />
    </div>
  );
}
