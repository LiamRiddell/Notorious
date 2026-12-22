/**
 * @module
 * Comment pins and their cards over the board (#208, ADR-0192). A pin is a real button, 28 pixels
 * at every zoom, so it can be reached with the keyboard, named for a screen reader and hit-tested
 * by the browser; its place is written to its element directly by `BoardComments`, so panning and
 * zooming cost no React render. A click opens the thread's card beside the pin: the messages
 * oldest first, each with its writer, its age and, for the person's own, Edit and Delete; a box to
 * reply in; and the composer for a new thread. Enter posts and Shift+Enter starts a new line; Esc
 * on an empty composer takes the pin back, and on text keeps it as a draft, drawn as a dashed
 * pin, on this device only. Typing `@` offers the people and agents who can be mentioned. A pin
 * can be dragged to another block or to the empty board.
 *
 * ```mermaid
 * flowchart LR
 *   STATE["BoardComments state"] --> PINS["One PinView per thread and draft"]
 *   PINS -->|"click"| CARD["ThreadCard or the composer"]
 *   CARD -->|"Enter"| POST["board.comment.add, reply, edit"]
 *   PINS -->|"drag"| MOVE["board.comment.move"]
 * ```
 */
import { isoTimeOf } from "@notorious/common";
import {
  memo,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { type CommentMessage, type CommentThread, plainPreviewText } from "@notorious/protocol";
import { Nui } from "@notorious/ui/kit";
import { DURATION } from "@notorious/ui/motion";
import {
  focusBoard,
  initialsOf,
  prefersReducedMotion,
  screenToBoard,
  translate as translateCore,
  useBoardStore,
  VirtualRows,
} from "@notorious/app/plugin";
import { translate, useTranslate } from "./commentsWords.ts";
import { menuPoint, PinMenu } from "./pinMenu.tsx";
import { type LayerElement, listenToPinLayer, STATUS_HOLD_MS } from "./pinSurface.ts";
import { Composer } from "./commentComposer.tsx";
import { usePinsMounted } from "./pinMounting.ts";
import type { BoardComments, CommentDraftThread } from "./boardComments.ts";
import {
  cardSide,
  detachedNote,
  fullDate,
  messageParts,
  type PinTone,
  relativeTime,
  replyBadge,
} from "./commentModel.ts";

/**
 * How far, in screen pixels, the pointer travels before a press on a pin is a drag.
 */
const DRAG_START = 4;

/**
 * The comment pins and the open card, over the board. It draws again only when the comments change,
 * never for a camera that moves: the pins are moved directly (`BoardComments.place`), so a pan or a
 * zoom costs no React render of 10,000 pins (#2926).
 */
export const CommentLayer = memo(function CommentLayer(
  props: { readonly comments: BoardComments },
): ReactNode {
  const { comments } = props;
  const translate = useTranslate();
  const state = useSyncExternalStore(comments.subscribe, comments.state, comments.state);
  const shown = useBoardStore((store) => store.commentsShown);
  const resolved = useBoardStore((store) => store.commentsResolvedShown);
  const drawn = drawnThreads(state.threads, state.open, shown, resolved);
  const threads = usePinsMounted(drawn, state.open, comments);
  // The wheel over a pin zooms the board, as over the canvas (a pin's button would stop it), except
  // a wheel that scrolls an open card; the keyboard coming to a pin keeps that pin drawn.
  const layer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = layer.current;
    if (element === null) return undefined;
    return listenToPinLayer(element, {
      surface: (surface) => comments.listenToSurface(surface),
      focused: (id) => comments.focused(id),
    }, scrollsVertically);
  }, [comments]);
  return (
    <div
      ref={layer}
      className="pointer-events-none absolute inset-0 overflow-hidden"
      data-comment-layer=""
      data-comments-shown={shown ? "true" : "false"}
      role="group"
      aria-label={translate("u.comments")}
    >
      <ThinnedNote comments={comments} />
      {threads.map((thread) => (
        <PinView
          key={thread.id}
          id={thread.id}
          comments={comments}
          open={state.open === thread.id}
          reply={state.replies.get(thread.id) ?? ""}
          draft={null}
        />
      ))}
      {state.drafts.map((draft) => (
        <PinView
          key={draft.id}
          id={draft.id}
          comments={comments}
          open={state.open === draft.id}
          reply=""
          draft={draft}
        />
      ))}
    </div>
  );
});

/**
 * Whether an element scrolls its content up and down (its overflow is auto or scroll).
 */
function scrollsVertically(element: LayerElement): boolean {
  if (!(element instanceof Element)) return false;
  const overflow = getComputedStyle(element).overflowY;
  return overflow === "auto" || overflow === "scroll";
}

/**
 * Whether the note is said: while pins are left out of the drawing, and not while the comments are
 * hidden, when nothing is drawn and nothing is left out.
 */
export function noteSaid(grouped: boolean, shown: boolean): boolean {
  return grouped && shown;
}

/**
 * The note that says pins close together are shown as one, while they are (#2926): the person is told
 * that pins are left out and where every comment still is, and it goes when zooming in draws them.
 * It is a chip with no pointer, painted under the pins, and a status region that is always on the
 * page and filled when pins start to be left out, so a screen reader hears it once, the way it hears
 * a toast; the chip enters over `duration-base`, leaves over `duration-swap` and only fades under
 * reduced motion. While the comments are hidden nothing is left out and nothing is said.
 */
export function ThinnedNote(props: { readonly comments: BoardComments }): ReactNode {
  const { comments } = props;
  const translate = useTranslate();
  const shown = useBoardStore((store) => store.commentsShown);
  const grouped = useSyncExternalStore(
    comments.subscribeThinned,
    comments.thinned,
    comments.thinned,
  );
  const thinned = noteSaid(grouped, shown);
  const note = useExitHold(thinned);
  // The status line keeps its words a few seconds after the pins stop being left out, so a pan across
  // the edge of a crowded region does not clear it and say it again each time it is crossed.
  const [said, setSaid] = useState(thinned);
  useEffect(() => {
    if (thinned) {
      setSaid(true);
      return undefined;
    }
    const timer = setTimeout(() => setSaid(false), STATUS_HOLD_MS);
    return () => clearTimeout(timer);
  }, [thinned]);
  return (
    <>
      <div role="status" aria-atomic="true" className="sr-only" data-comment-status="">
        {said ? translate("cmt.thinned") : ""}
      </div>
      {note.shown
        ? (
          <div
            aria-hidden="true"
            data-comment-thinned=""
            data-leaving={note.leaving ? "" : undefined}
            className="nui-comment-thinned text-caption"
          >
            {translate("cmt.thinned")}
          </div>
        )
        : null}
    </>
  );
}

/**
 * The threads whose pins are drawn (#209): none while the pins are hidden (Shift+C) and resolved
 * ones only when shown, but always the open thread, so a thread picked in the panel, or resolved a
 * moment ago and undone, still shows where it is.
 */
export function drawnThreads(
  threads: readonly CommentThread[],
  open: string | null,
  shown: boolean,
  resolved: boolean,
): readonly CommentThread[] {
  return threads.filter((thread) =>
    thread.id === open || shown && (resolved || thread.resolved === undefined)
  );
}

/**
 * A pin, in an element `BoardComments` moves, with its card when open. It reads its own thread and
 * its own tone, and its props are values, so a change to one thread draws that pin and no other
 * (#2983): with 10,000 pins, a patch, an opened card or a thread marked read drew every pin again.
 */
export const PinView = memo(function PinView(
  props: {
    readonly id: string;
    readonly comments: BoardComments;
    readonly open: boolean;
    /**
     * The reply typed in the thread's card, kept while the card is closed.
     */
    readonly reply: string;
    /**
     * The unsent thread this pin stands for, or null for a thread the board holds.
     */
    readonly draft: CommentDraftThread | null;
  },
): ReactNode {
  const { id, comments, open, draft } = props;
  const thread = useThread(comments, id);
  const tone = useTone(comments, id);
  // Every word of the pin's label is said through the hook, which draws the pin again when the
  // language changes, so the label a screen reader hears follows it.
  const say = useTranslate();
  const side = open
    ? cardSide(comments.screenOf(id) ?? { x: 0, y: 0 }, comments.viewport() ?? NO_VIEWPORT)
    : null;
  const label = draft === null
    ? pinLabel(thread, tone, say)
    : say(draft.text.length > 0 ? "thr.draft" : "thr.newComment");
  const children = open ? pinCard(comments, thread, draft, props.reply) : null;
  // The card is kept for its exit once the pin closes it.
  const card = useExitHold(open);
  const kept = useKept(open, { side, children });
  // Where the pin's menu is open, a right-click or the Menu key on the pin (#1834).
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  // One function for the pin's life, so a render does not take the element away and give it back.
  const keep = useCallback(
    (element: HTMLDivElement | null) => comments.element(id, element),
    [comments, id],
  );
  return (
    <div
      ref={keep}
      data-comment-pin={id}
      className={`absolute top-0 left-0 ${open ? "z-[var(--z-raised)]" : ""}`}
      hidden
    >
      <PinButton
        id={id}
        comments={comments}
        open={open}
        draft={draft !== null}
        label={label}
        tone={tone}
        onMenu={setMenu}
      >
        {thread === undefined
          ? "+"
          : tone === "resolved"
          ? <Nui.Icon name="check" size="sm" />
          : initialsOf(thread.createdBy.name)}
        {thread === undefined ? null : <PinBadges thread={thread} />}
      </PinButton>
      {menu === null ? null : (
        <PinMenu
          id={id}
          comments={comments}
          thread={thread}
          open={open}
          at={menu}
          onClose={closeMenu}
        />
      )}
      {card.shown && kept.side !== null
        ? (
          <div
            className="nui-comment-card-place"
            data-side={kept.side.horizontal}
            data-vertical={kept.side.vertical}
            data-leaving={card.leaving ? "" : undefined}
          >
            {/* The leader: a 1 px line from the pin to its card, as the reference whiteboard draws. */}
            <span aria-hidden="true" className="nui-comment-leader" />
            {kept.children}
          </div>
        )
        : null}
    </div>
  );
});

/**
 * The card a pin opens: a thread's messages, or a draft's composer, or nothing for a pin whose thread
 * is gone.
 */
function pinCard(
  comments: BoardComments,
  thread: CommentThread | undefined,
  draft: CommentDraftThread | null,
  reply: string,
): ReactNode {
  if (draft !== null) return <NewThreadCard draft={draft} comments={comments} />;
  if (thread === undefined) return null;
  return <ThreadCard thread={thread} comments={comments} reply={reply} />;
}

/**
 * What a pin carries besides its initials (#208): its reply count at the top right, and a robot
 * at the bottom right when an agent started the thread. Both are drawn, not read: the pin's label
 * says them.
 */
function PinBadges(props: { readonly thread: CommentThread }): ReactNode {
  const replies = replyBadge(props.thread.messages.length);
  return (
    <>
      {replies === null ? null : (
        <span
          aria-hidden="true"
          data-comment-replies={replies}
          className="nui-comment-replies text-mono-small"
        >
          {replies}
        </span>
      )}
      {props.thread.createdBy.kind === "agent"
        ? (
          <span
            aria-hidden="true"
            data-comment-agent=""
            className="nui-comment-agent"
          >
            <Nui.Icon name="bot" size="xs" />
          </span>
        )
        : null}
    </>
  );
}

/**
 * Whether a card is drawn and whether it is leaving: drawn from the moment it opens, and for
 * `duration-swap` after it closes, so it leaves over its exit; under reduced motion it goes at once.
 */
export function useExitHold(open: boolean): { readonly shown: boolean; readonly leaving: boolean } {
  const [held, setHeld] = useState(open);
  useEffect(() => {
    if (open) {
      setHeld(true);
      return;
    }
    if (prefersReducedMotion()) {
      setHeld(false);
      return;
    }
    const timer = setTimeout(() => setHeld(false), DURATION["duration-swap"]);
    return () => clearTimeout(timer);
  }, [open]);
  return { shown: open || held, leaving: !open && held };
}

/**
 * The last value given while `open`, kept for a card that is leaving.
 */
function useKept<Value>(open: boolean, value: Value): Value {
  const kept = useRef(value);
  if (open) kept.current = value;
  return kept.current;
}

/**
 * The messages on screen when their card opened: only one that arrives after rises in.
 */
const SEEN = new Set<string>();

/**
 * Whether `id` arrived after its card opened, so it fades and rises in once.
 */
function useArrived(id: string): boolean {
  const [arrived] = useState(() => SEEN.size > 0 && !SEEN.has(id));
  useEffect(() => {
    SEEN.add(id);
    return () => {
      SEEN.delete(id);
    };
  }, [id]);
  return arrived;
}

/**
 * The viewport a card is placed in before the board has one.
 */
const NO_VIEWPORT = Object.freeze({ width: 1280, height: 800 });

/**
 * The thread a pin shows, or undefined for a draft.
 */
function useThread(comments: BoardComments, id: string): CommentThread | undefined {
  const read = useCallback(() => comments.threadOf(id), [comments, id]);
  return useSyncExternalStore(comments.subscribe, read, read);
}

/**
 * How a pin looks for the person, read for this pin alone: a string, so a change to another thread
 * is no change here.
 */
function useTone(comments: BoardComments, id: string): PinTone {
  const read = useCallback(() => comments.tone(id), [comments, id]);
  return useSyncExternalStore(comments.subscribe, read, read);
}

/**
 * What a screen reader hears for a pin: who started the thread, how many messages it holds and,
 * for a thread with unread messages or one that is resolved, that. `say` is the translate function
 * of the component drawing it (`useTranslate`), so the pin draws again with the language; the
 * page's own is the default for code that draws no React.
 */
export function pinLabel(
  thread: CommentThread | undefined,
  tone: PinTone = "read",
  say: typeof translate = translate,
): string {
  if (thread === undefined) return say("thr.newComment");
  return say("thr.pin", {
    // The name is a person's or an agent's own words: hidden and reordering characters are taken
    // out and it is cut, as the mirror cuts a name.
    name: plainPreviewText(thread.createdBy.name, 60),
    agent: thread.createdBy.kind === "agent" ? "yes" : "no",
    count: thread.messages.length,
    state: tone,
  });
}

/**
 * The state a pin is drawn in (`COMMENT_PIN_CSS`): `selection` with `selection-foreground` while
 * unread, `card` with `muted-foreground` once read, `muted` once resolved, and a dashed `border`
 * for a draft.
 */
export function pinState(tone: PinTone, draft: boolean): PinTone | "draft" {
  return draft ? "draft" : tone;
}

/**
 * The pin: a round button whose lower left corner is the point, dragged to move it.
 */
function PinButton(
  props: {
    readonly id: string;
    readonly comments: BoardComments;
    readonly open: boolean;
    readonly draft: boolean;
    readonly label: string;
    readonly tone: PinTone;
    /**
     * Opens the pin's menu at a point in viewport pixels; a draft has none.
     */
    readonly onMenu: (at: { x: number; y: number }) => void;
    readonly children: ReactNode;
  },
): ReactNode {
  const { id, comments } = props;
  const press = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const start = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (props.draft || event.button !== 0) return;
    press.current = { x: event.clientX, y: event.clientY, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const held = press.current;
    if (held === null) return;
    const dx = event.clientX - held.x;
    const dy = event.clientY - held.y;
    if (!held.moved && Math.hypot(dx, dy) < DRAG_START) return;
    held.moved = true;
    button.current?.style.setProperty("translate", `${dx}px ${dy}px`);
  };
  const end = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const held = press.current;
    press.current = null;
    button.current?.style.removeProperty("translate");
    if (held === null || !held.moved) return;
    const view = comments.cameraNow();
    const from = comments.screenOf(id);
    if (view === null || from === undefined) return;
    // The pin's point moves by what the pointer moved.
    const point = screenToBoard(view, {
      x: from.x + event.clientX - held.x,
      y: from.y + event.clientY - held.y,
    });
    void comments.move(id, point);
  };
  return (
    <button
      ref={button}
      type="button"
      aria-label={props.label}
      aria-expanded={props.open}
      data-comment-state={pinState(props.tone, props.draft)}
      data-clip-reason="the message count and the unread dot sit on the pin's corner, outside its circle"
      className="nui-comment-pin text-caption"
      onContextMenu={(event) => {
        event.preventDefault();
        if (!props.draft) props.onMenu(menuPoint(event, event.currentTarget));
      }}
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={() => {
        press.current = null;
        button.current?.style.removeProperty("translate");
      }}
      onClick={() => {
        if (!props.open) comments.show(id);
        else comments.show(null);
      }}
    >
      {props.children}
    </button>
  );
}

/**
 * The card of a draft thread: the composer for its first message. While the draft is empty,
 * Escape or a press outside the card takes the pin back (#1861), wherever the keyboard is.
 */
function NewThreadCard(
  props: { readonly draft: CommentDraftThread; readonly comments: BoardComments },
): ReactNode {
  const { draft, comments } = props;
  const card = useRef<HTMLElement>(null);
  // The draft's text is read live: typing keeps it in the comments' state without drawing the
  // layer again, so the text this card was drawn with may be older than what is in the field.
  const empty = () =>
    (comments.state().drafts.find((one) => one.id === draft.id)?.text ?? "") === "";
  useEffect(
    () => dismissEmptyDraft(card, empty, () => comments.show(null), keyboardBackToBoard),
    [draft.id, comments],
  );
  return (
    <section ref={card} data-elevation="raised" className="nui-composer nui-float">
      <Composer
        row
        label={translate("thr.newComment")}
        placeholder={translate("thr.placeholder")}
        initial={draft.text}
        comments={comments}
        submit={translate("thr.post")}
        onType={(text) => comments.typeDraft(draft.id, text)}
        onSubmit={(text, mentions) => comments.post(draft.id, text, mentions)}
        onCancel={(text) => {
          comments.typeDraft(draft.id, text);
          comments.show(null);
          keyboardBackToBoard();
        }}
      />
    </section>
  );
}

/**
 * Gives the keyboard back to the board, as Escape in a card does: the card's box held it, and
 * closing the card would leave it on nothing (#1907).
 */
function keyboardBackToBoard(): void {
  focusBoard();
}

/**
 * Whether `target` is inside `card`. A target that is not a node (the window itself) is outside.
 */
function insideCard(
  card: { readonly current: { contains(node: EventTarget | null): boolean } | null },
  target: EventTarget | null,
): boolean {
  // A page with no DOM nodes (a test) leaves the answer to the card alone.
  if (typeof Node === "function" && !(target instanceof Node)) return false;
  return card.current?.contains(target) === true;
}

/**
 * Listens, in the capture phase, for Escape and for a press outside `card` while `empty` says the
 * draft holds nothing, and calls `dismiss` for either. For Escape pressed inside `card` it then
 * calls `escaped` (the keyboard goes back to the board); an Escape pressed elsewhere, in the chat
 * box or a menu, is that region's own and the keyboard stays where it was. A press with the
 * pointer never calls it: it puts the keyboard where it was pressed. Answers how to stop listening.
 */
export function dismissEmptyDraft(
  card: { readonly current: { contains(node: EventTarget | null): boolean } | null },
  empty: () => boolean,
  dismiss: () => void,
  escaped?: () => void,
): () => void {
  const onKey = (event: globalThis.KeyboardEvent) => {
    if (event.key !== "Escape" || event.isComposing || !empty()) return;
    dismiss();
    if (insideCard(card, event.target)) escaped?.();
  };
  const onPress = (event: Event) => {
    if (!insideCard(card, event.target) && empty()) dismiss();
  };
  addEventListener("keydown", onKey, true);
  addEventListener("pointerdown", onPress, true);
  return () => {
    removeEventListener("keydown", onKey, true);
    removeEventListener("pointerdown", onPress, true);
  };
}

/**
 * A message's key: its id.
 */
function messageKey(message: CommentMessage): string {
  return message.id;
}

/**
 * A message's height before it is measured: its writer's line and two lines of text.
 */
function messageHeight(): number {
  return 72;
}

/**
 * A thread's card: its messages, then a box to reply in.
 */
function ThreadCard(
  props: {
    readonly thread: CommentThread;
    readonly comments: BoardComments;
    readonly reply: string;
  },
): ReactNode {
  const { thread, comments } = props;
  const me = comments.me();
  const { unsynced } = useSyncExternalStore(comments.subscribe, comments.state, comments.state);
  const [editing, setEditing] = useState<string | null>(null);
  // The pin's menu may have asked for the card to open on its delete question (#1834).
  const [deleting, setDeleting] = useState(() => comments.takeDeleteAsk(thread.id));
  const note = detachedNote(thread.anchor, comments.detached(thread.id));
  const mine = (message: CommentMessage) =>
    me !== null && message.author.kind === me.kind && message.author.name === me.name;
  return (
    <section
      data-elevation="raised"
      className="nui-comment-card nui-float"
      aria-label={translate("thr.thread", { name: thread.createdBy.name })}
    >
      <div className="flex items-center justify-end gap-[var(--space-1)]">
        {thread.resolved === undefined
          ? null
          : (
            <span className="me-auto text-caption text-muted-foreground">
              {translate("thr.resolvedBy", { name: thread.resolved.by.name })}
            </span>
          )}
        <Nui.Button
          variant="ghost"
          size="icon-sm"
          icon={thread.resolved === undefined ? "check" : "rotate-ccw"}
          label={translate(
            thread.resolved === undefined ? "thr.resolve" : "thr.reopen",
          )}
          onClick={() => {
            // Resolving closes the card, as in the reference whiteboard; the pin then hides unless
            // resolved are shown.
            const resolving = thread.resolved === undefined;
            if (resolving) comments.show(null);
            void comments.resolve(thread.id, resolving);
          }}
        />
        <Nui.Button
          variant="ghost"
          size="icon-sm"
          icon="circle-dot"
          label={translate("u.markUnread")}
          onClick={() => {
            comments.show(null);
            void comments.markUnread(thread.id);
          }}
        />
        {mine(thread.messages[0] ?? NO_MESSAGE)
          ? (
            <Nui.Button
              variant="ghost"
              size="icon-sm"
              icon="trash"
              label={translate("thr.delThr")}
              onClick={() => setDeleting(true)}
            />
          )
          : null}
        <Nui.Button
          variant="ghost"
          size="icon-sm"
          icon="x"
          label={translateCore("u.close")}
          onClick={() => comments.show(null)}
        />
      </div>
      {deleting
        ? (
          <DeleteThreadConfirm
            replies={thread.messages.length - 1}
            onCancel={() => setDeleting(false)}
            onDelete={() => {
              setDeleting(false);
              comments.show(null);
              void comments.remove(thread.id);
            }}
          />
        )
        : null}
      {note === null ? null : (
        <p
          className="flex items-center gap-[var(--space-1)] text-caption text-muted-foreground"
          data-comment-detached=""
        >
          <Nui.Icon name="info" size="xs" />
          {note}
        </p>
      )}
      {
        /* A long thread scrolls, so the list takes the keyboard to scroll it (#1113), and draws
          only the messages in view, up to the 500 a thread holds (#1446). */
      }
      <VirtualRows
        name="comment-messages"
        className="min-h-0 shrink overflow-y-auto nui-focus-inside"
        own
        scrollable
        follow
        gap={Nui.utils.size("space-3", 12)}
        rows={thread.messages}
        keyOf={messageKey}
        estimate={messageHeight}
        label={translate("thr.messages")}
        render={(message) => (
          <MessageView
            message={message}
            mine={mine(message)}
            first={message.id === thread.messages[0]?.id}
            editing={editing === message.id}
            comments={comments}
            thread={thread.id}
            unsynced={unsynced.has(`${thread.id}/${message.id}`)}
            onEdit={(on) => setEditing(on ? message.id : null)}
          />
        )}
      />
      <Composer
        label={translate("u.reply")}
        placeholder={translate("u.reply")}
        initial={props.reply}
        comments={comments}
        submit={translate("u.reply")}
        onType={(text) => comments.typeReply(thread.id, text)}
        onSubmit={(text, mentions) => comments.reply(thread.id, text, mentions)}
        onCancel={(text) => {
          comments.typeReply(thread.id, text);
          comments.show(null);
          keyboardBackToBoard();
        }}
        onStep={(direction) => comments.stepFromCard(direction)}
      />
    </section>
  );
}

/**
 * The question asked before a thread is deleted (#208): deleting it takes every reply with it, and
 * Escape or Cancel keeps it.
 */
function DeleteThreadConfirm(
  props: {
    readonly replies: number;
    readonly onCancel: () => void;
    readonly onDelete: () => void;
  },
): ReactNode {
  const count = Math.max(0, props.replies);
  return (
    <div
      role="alertdialog"
      aria-label={translate("thr.delAsk")}
      className="nui-comment-confirm flex flex-col gap-[var(--space-2)]"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        props.onCancel();
      }}
    >
      <p className="text-body">
        {count === 0 ? translate("thr.delAsk") : translate("thr.delRep", { count })}
      </p>
      <div className="flex justify-end gap-[var(--space-2)]">
        <Nui.Button
          variant="ghost"
          size="sm"
          label={translateCore("u.cancel")}
          onClick={props.onCancel}
        >
          {translateCore("u.cancel")}
        </Nui.Button>
        <Nui.Button
          variant="destructive"
          size="sm"
          label={translateCore("u.delete")}
          onClick={props.onDelete}
        >
          {translateCore("u.delete")}
        </Nui.Button>
      </div>
    </div>
  );
}

/**
 * A message that is not there, so a thread with none reads as someone else's.
 */
const NO_MESSAGE: CommentMessage = {
  id: "",
  author: { kind: "person", name: "" },
  text: "",
  createdAt: 0,
  mentions: [],
};

/**
 * One message: its writer, its age, its text as plain text, and for the person's own Edit and
 * Delete. Text is always drawn as text, whatever markup it holds.
 */
function MessageView(
  props: {
    readonly message: CommentMessage;
    readonly mine: boolean;
    readonly first: boolean;
    readonly editing: boolean;
    readonly comments: BoardComments;
    readonly thread: string;
    /**
     * Whether no other device of the vault holds this message yet (#943).
     */
    readonly unsynced: boolean;
    readonly onEdit: (on: boolean) => void;
  },
): ReactNode {
  const { message, comments } = props;
  const agent = message.author.kind === "agent";
  if (props.editing) {
    return (
      <Composer
        label={translate("thr.editMessage")}
        placeholder={translate("thr.placeholder")}
        initial={message.text}
        comments={comments}
        submit={translate("thr.save")}
        onType={() => {}}
        onSubmit={async (text, mentions) => {
          const done = await comments.edit(props.thread, message.id, text, mentions);
          if (done) props.onEdit(false);
          return done;
        }}
        onCancel={() => props.onEdit(false)}
      />
    );
  }
  return (
    <div
      className="flex flex-col gap-[var(--space-1)]"
      data-comment-message={message.id}
      data-new={useArrived(message.id) ? "" : undefined}
    >
      <div className="flex items-center gap-[var(--space-2)] text-caption">
        <span
          aria-hidden="true"
          className="grid size-[calc(var(--space-unit)*6)] shrink-0 place-items-center rounded-full bg-muted text-[length:var(--text-caption-size)] leading-[var(--text-caption-line)] font-semibold"
        >
          {initialsOf(message.author.name)}
        </span>
        <span className="min-w-0 truncate font-semibold" title={message.author.name}>
          {message.author.name}
        </span>
        {agent
          ? (
            <span className="rounded-xs bg-muted px-[var(--space-1)] text-caption">
              {translate("thr.agent")}
            </span>
          )
          : null}
        <time
          className="shrink-0 whitespace-nowrap text-muted-foreground"
          dateTime={isoTimeOf(message.createdAt)}
          title={fullDate(message.createdAt)}
        >
          {relativeTime(message.createdAt, Date.now())}
        </time>
        {message.editedAt === undefined ? null : (
          <span className="text-muted-foreground">
            {translate("thr.edited")}
          </span>
        )}
        {props.unsynced
          ? (
            <span
              className="text-muted-foreground"
              data-comment-unsynced={message.id}
              title={translate("thr.syncHint")}
            >
              {translate("thr.unsynced")}
            </span>
          )
          : null}
        {props.mine
          ? (
            <span className="ms-auto flex">
              <Nui.Button
                variant="ghost"
                size="icon-sm"
                icon="pencil"
                label={translate("thr.edit")}
                onClick={() => props.onEdit(true)}
              />
              {props.first ? null : (
                <Nui.Button
                  variant="ghost"
                  size="icon-sm"
                  icon="trash"
                  label={translate("thr.delMsg")}
                  onClick={() => void comments.remove(props.thread, message.id)}
                />
              )}
            </span>
          )
          : null}
      </div>
      <p className="whitespace-pre-wrap break-words text-body">
        <MessageText message={message} comments={comments} />
      </p>
    </div>
  );
}

/**
 * A message's text as its parts (#208): plain text, a chip for each writer it mentions with their
 * name as it is now, and a link for each web or mail address, which opens through
 * `app.link.follow` (asking before a new site) rather than navigating the page.
 */
function MessageText(
  props: { readonly message: CommentMessage; readonly comments: BoardComments },
): ReactNode {
  const parts = messageParts(props.message.text, props.message.mentions);
  return parts.map((part, index) => {
    if (part.kind === "text") return <span key={index}>{part.text}</span>;
    if (part.kind === "mention") {
      return (
        <span
          key={index}
          data-mention={part.author.kind}
          className="rounded-xs bg-selection-soft px-[var(--space-0-5)] font-medium text-foreground"
        >
          {part.text}
        </span>
      );
    }
    return (
      <a
        key={index}
        href={part.href}
        rel="noopener noreferrer"
        data-comment-link=""
        className="text-foreground underline decoration-selection underline-offset-2"
        onClick={(event) => {
          event.preventDefault();
          props.comments.follow(part.href);
        }}
      >
        {part.text}
      </a>
    );
  });
}
