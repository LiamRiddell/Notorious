/**
 * @module
 * The agent chat's window layer (agent chat step 4, docs/features/agent-chat.md sections 2 to 7):
 * one chat that rests as a bar on every board and grows in place into a floating panel, docks as a
 * column at the window's end, or goes full screen, drawn above every screen with a vault. The window
 * draws it in a boundary of its own (`PagePlugin.windowLayers`), so a part that throws is replaced
 * by a calm card and the board under it keeps working, and the end strip it holds is given back.
 *
 * The chat is one host element and one composer element in every shape: a change of shape changes
 * the host's style and what sits around the composer, never the composer's place in the tree, so
 * the caret, the selection, the focus and the draft survive it. The shape is the machine's
 * (`chatShape.ts`), asked through registered commands (`chatRun.ts`); the layer only draws it and
 * keeps its window true: the end strip, the bottom inset, the keyboard and the live words.
 *
 * ```mermaid
 * flowchart TB
 *   LAYER["ChatLayer"] --> HOST["Host: one element, styled by shape"]
 *   HOST --> BACK["Backplate: glass, ground or nothing"]
 *   HOST --> PILLS["Pills, title"]
 *   HOST --> CONTENT["Content: the empty state"]
 *   HOST --> SLOT["Composer slot: the same composer in every shape"]
 *   LAYER -->|"docked"| STRIP["End strip: the board's, else the window's"]
 *   LAYER -->|"bar, panel"| INSET["Bottom inset: zoom card, minimap, banners keep clear"]
 *   LAYER --> LIVE["Polite words: Docked, Floating, Full screen, Collapsed"]
 * ```
 */
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  PageCommandError,
  useAppStore,
  useBoardStore,
  type WindowLayerProps,
} from "@notorious/app/plugin";
import { SIZE } from "@notorious/ui";
import { useTranslate } from "./aiAgentWords.ts";
import { Composer } from "./composer.tsx";
import { useChatContext, useContextSaid } from "./chatContextHooks.ts";
import { useRestoredChat } from "./chatRestoreHook.ts";
import { useScreenKind } from "./chatContextSource.ts";
import { type ChatPlaceInput, chatRect, dockedWidthIn, stripWidth } from "./chatGeometry.ts";
import {
  backplateStyle,
  composerSlotStyle,
  contentInsetStart,
  contentStyle,
  hostStyle,
  pillsStyle,
} from "./chatHostStyle.ts";
import {
  chatWindow,
  isNarrow,
  useChatBoard,
  useChatEnvironment,
  useChatFocus,
  useChatInset,
  useChatStrip,
  useChatTransition,
  usePageIsRightToLeft,
  usePlainScreenKeys,
  useToastClear,
  useWindowSize,
} from "./chatLayerHooks.ts";
import type { ChatMotionTargets } from "./chatMotion.ts";
import { ChatContent, ChatTitle } from "./chatPanel.tsx";
import { MAX_PINNED } from "./chatContextState.ts";
import { runChatCommand } from "./chatRun.ts";
import { startSend, stopTurn, windowSendDeps } from "./chatSend.ts";
import { chatStore } from "./chatStore.ts";
import type { ChatShape } from "./chatShape.ts";
import { ResizeEdge } from "./dockedColumn.tsx";
import { PillGroups } from "./pillGroups.tsx";

/**
 * What a skip link looks like once the keyboard is on it, as the board's own skip links are: a card
 * at the window's start, over the title bar, out of sight until then.
 */
const SKIP_LINK =
  "sr-only focus:not-sr-only focus:absolute focus:top-[var(--space-2)] focus:start-[var(--space-2)] focus:z-[var(--z-overlay)] focus:rounded-xl focus:bg-popover focus:px-[var(--space-3)] focus:py-[var(--space-2)] focus:text-popover-foreground focus:shadow-float focus:outline-none focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-selection focus-visible:ring-inset";

/**
 * The layer's own box: the whole window, which lets every press through except those on the chat.
 */
const LAYER_STYLE = Object.freeze(
  {
    position: "fixed",
    inset: 0,
    pointerEvents: "none",
    zIndex: "var(--z-raised)",
  } as const,
);

/**
 * The title's slot in the row: it takes the room the layout buttons leave and may shrink to nothing,
 * so a long title ends in an ellipsis and never pushes a button out.
 */
const TITLE_SLOT_STYLE = Object.freeze(
  { display: "flex", flex: "1 1 auto", minWidth: 0 } as const,
);

/**
 * The words said when the chat has moved to `shape` from `from`, as the message ids that say them.
 */
export function shapeWords(
  from: ChatShape,
  to: ChatShape,
):
  | "agentChat.shape.floating"
  | "agentChat.shape.docked"
  | "agentChat.shape.fullScreen"
  | "agentChat.shape.collapsed"
  | "agentChat.shape.closed"
  | null {
  if (to === "floating") return "agentChat.shape.floating";
  if (to === "docked") return "agentChat.shape.docked";
  if (to === "fullScreen") return "agentChat.shape.fullScreen";
  if (to === "bar") return from === "closed" ? null : "agentChat.shape.collapsed";
  return from === "closed" ? null : "agentChat.shape.closed";
}

/**
 * The key presses of the chat's own host: Escape leaves it and Ctrl+Shift+Enter toggles full
 * screen, each running its command; a press already handled, or an input method's, is left alone.
 */
export function chatKeyCommand(
  press: {
    readonly key: string;
    readonly ctrlKey: boolean;
    readonly metaKey: boolean;
    readonly shiftKey: boolean;
    readonly altKey: boolean;
    readonly defaultPrevented: boolean;
    readonly isComposing: boolean;
  },
): string | null {
  if (press.defaultPrevented || press.isComposing) return null;
  if (press.key === "Escape") return "app.chat.leave";
  const main = (press.ctrlKey || press.metaKey) && press.shiftKey && !press.altKey;
  return main && press.key === "Enter" ? "app.chat.full_screen" : null;
}

/**
 * The agent chat, over every screen with a vault.
 */
export function ChatLayer(props: WindowLayerProps): ReactNode {
  const { frame, dock, room } = props;
  const store = chatStore;
  const translate = useTranslate();
  const snapshot = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  const size = useWindowSize();
  const narrow = isNarrow(size.width);
  const hidden = useBoardStore((state) => state.presenting || state.chromeHidden);
  // Whether a model is set up: the empty state and the composer say so honestly.
  const ready = useBoardStore((state) => state.agentsReady);
  // A board is on screen while the app holds one, though its frame is null for a moment as the
  // next board draws, so changing boards never docks a floating chat in between.
  const boardOpen = useAppStore((state) => state.board !== null);
  // Settings opens over the board the store still holds, with no canvas: it is a plain screen.
  const settingsOpen = useAppStore((state) => state.settings !== null);
  const screen = !settingsOpen && (frame !== null || boardOpen) ? "board" : "plain";
  const place = useScreenKind();
  useChatEnvironment(store, { screen, narrow, hidden });
  // The board's last conversation comes back from the vault after a reload (ADR-0670).
  useRestoredChat(store);
  const board = useChatBoard(frame);
  const rtl = usePageIsRightToLeft();
  const input: ChatPlaceInput = {
    frame: frame === null ? null : {
      board: frame.board,
      canvas: frame.canvas,
      lane: frame.lane,
      ...(frame.footEnd === undefined ? {} : { footEnd: frame.footEnd }),
    },
    window: chatWindow(size),
    docked: dockedWidthIn(snapshot.width, room),
    narrow,
    rtl,
  };
  const parts = useChatParts();
  const shape = snapshot.shape.shape;
  const lingering = useChatTransition({
    store,
    snapshot,
    targets: parts.targets,
    rectOf: (each) => chatRect(each, input),
  });
  const layout = lingering ?? shape;
  // While the old shape is kept for an exit, its parts only leave: they take no press and are hidden
  // from assistive technology, and the composer, which is the live control, is not among them.
  const exiting = lingering !== null;
  const rect = chatRect(layout, input);
  const atRest = layout === "bar" || layout === "floating";
  const drawn = layout !== "closed" && !(hidden && atRest);
  useChatFocus(store, snapshot, parts.host, parts.field);
  useChatInset(
    frame,
    drawn && (shape === "bar" || shape === "floating") ? chatRect(shape, input) : null,
  );
  useToastClear(
    drawn && (shape === "bar" || shape === "floating") ? chatRect(shape, input) : null,
    size.height,
  );
  useChatStrip(dock, {
    width: stripWidth(shape, dockedWidthIn(snapshot.width, room)),
    board,
    changeId: snapshot.change?.id ?? 0,
    pending: screen === "board" && frame === null,
    retryKey: frame === null ? "" : `${frame.board}:${frame.canvas.w}x${frame.canvas.h}`,
  });
  const [said, say] = useState("");
  useSaid(snapshot.change, translate, say);
  const context = useChatContext(snapshot);
  useContextSaid(snapshot, context.derived, translate, say);
  const [notice, setNotice] = useState<string | null>(null);
  const run = useCallback((command: string, input: unknown = {}) => {
    try {
      runChatCommand(command, input);
      setNotice(null);
    } catch (error) {
      if (!(error instanceof PageCommandError)) throw error;
      // A ninth pinned item is the one refusal a person can fix, so it is said where they look.
      const full = store.snapshot().context.pinned.length >= MAX_PINNED;
      const words = full && command.startsWith("app.chat.context.")
        ? translate("agentChat.chip.pinLimit")
        : translate("agentChat.refused");
      if (full) setNotice(words);
      say(words);
    }
  }, []);
  usePlainScreenKeys(screen === "plain", run);
  const sendDeps = useMemo(() => windowSendDeps(store), [store]);
  const onSend = () => void startSend(store, sendDeps);
  const onStop = () => void stopTurn(store, sendDeps);
  const expandBar = () => {
    if (store.snapshot().shape.shape === "bar") run("app.chat.expand");
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const command = chatKeyCommand({ ...event, isComposing: event.nativeEvent.isComposing });
    if (command === null) return;
    event.preventDefault();
    event.stopPropagation();
    run(command);
  };
  const onClick = (event: MouseEvent<HTMLElement>) => {
    if (event.target === parts.field.current) return;
    expandBar();
    if (store.snapshot().shape.shape !== "closed") {
      parts.field.current?.focus({ preventScroll: true });
    }
  };
  const skip = (event: MouseEvent) => {
    event.preventDefault();
    if (store.snapshot().shape.shape === "closed") run("app.chat.open");
    parts.field.current?.focus({ preventScroll: true });
  };
  return (
    <div data-chat-layer="" data-frame={frame === null ? "none" : frame.board} style={LAYER_STYLE}>
      {drawn
        ? (
          <a href="#chat" data-skip-to-chat="" className={SKIP_LINK} onClick={skip}>
            {translate("agentChat.skip")}
          </a>
        )
        : null}
      <div
        ref={parts.host}
        data-chat-host=""
        data-shape={layout}
        data-region="chat"
        data-docked-panel="chat"
        data-visible={drawn ? undefined : "false"}
        role={layout === "bar" ? "form" : "complementary"}
        aria-label={translate("agentChat.region")}
        aria-hidden={drawn ? undefined : "true"}
        style={hostStyle(layout, rect, drawn)}
        onKeyDown={onKeyDown}
        onClick={layout === "bar" ? onClick : undefined}
      >
        <div
          ref={parts.backplate}
          data-chat-backplate=""
          aria-hidden="true"
          style={backplateStyle(layout)}
        />
        {layout === "bar" ? null : (
          <div
            ref={parts.pills}
            data-chat-pills=""
            inert={exiting}
            aria-hidden={exiting ? true : undefined}
            style={pillsStyle(layout)}
          >
            <span ref={parts.title} style={TITLE_SLOT_STYLE}>
              <ChatTitle />
            </span>
            <PillGroups
              shape={layout}
              screen={screen}
              narrow={narrow}
              canStartAgain={snapshot.session.lines.length > 0 && snapshot.session.turn === null}
              onRun={run}
            />
          </div>
        )}
        {layout === "bar" ? null : (
          <div
            ref={parts.content}
            data-chat-body=""
            inert={exiting}
            aria-hidden={exiting ? true : undefined}
            style={contentStyle(layout)}
          >
            <ChatContent
              session={snapshot.session}
              ready={ready}
              screen={place}
              live={store.live}
              insetStart={contentInsetStart(layout)}
              askOff={snapshot.ask.chatOff}
            />
          </div>
        )}
        <div data-chat-composer-slot="" style={composerSlotStyle(layout)}>
          <Composer
            ref={parts.field}
            bar={layout === "bar"}
            compact={rect !== null && rect.w < SIZE["bp-ask-bar-compact"]}
            draft={snapshot.draft}
            onDraft={(draft) =>
              store.setDraft(draft)}
            onFocusField={expandBar}
            derived={context.derived}
            input={context.input}
            chips={context.derived.chips}
            onRun={run}
            onRefresh={context.refresh}
            notice={notice}
            onSend={onSend}
            onStop={onStop}
            busy={snapshot.session.turn !== null}
            refusal={snapshot.note}
          />
        </div>
        {layout === "docked"
          ? (
            <ResizeEdge
              // The edge sits where the column is drawn, so a drag or a key starts from that width.
              width={dockedWidthIn(snapshot.width, room)}
              rtl={rtl}
              onResize={(width) => runChatCommand("app.chat.resize", { width })}
              onReset={() =>
                runChatCommand("app.chat.resize", { reset: true })}
            />
          )
          : null}
      </div>
      <div role="status" aria-live="polite" className="sr-only" data-chat-live="">
        {said}
      </div>
    </div>
  );
}

/**
 * The elements the transitions animate and the keyboard moves between, as refs, and the function
 * that reads them as the motion's targets (none while the host is not drawn).
 */
function useChatParts() {
  const host = useRef<HTMLDivElement>(null);
  const backplate = useRef<HTMLDivElement>(null);
  const pills = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLSpanElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const targets = useCallback((): ChatMotionTargets | null => {
    if (host.current === null || backplate.current === null) return null;
    return {
      host: host.current,
      backplate: backplate.current,
      barShadow: host.current.querySelector<HTMLElement>("[data-bar-shadow]"),
      pills: pills.current,
      content: content.current,
      title: title.current,
    };
  }, []);
  return { host, backplate, pills, title, content, field, targets };
}

/**
 * Says the words for each change of shape once, in the chat's own polite region.
 */
function useSaid(
  change: { readonly id: number; readonly from: ChatShape; readonly to: ChatShape } | null,
  translate: ReturnType<typeof useTranslate>,
  say: (words: string) => void,
): void {
  const id = change?.id ?? 0;
  useEffect(() => {
    if (change === null) return;
    const key = shapeWords(change.from, change.to);
    if (key === null) return;
    say(translate(key));
  }, [id]);
}
