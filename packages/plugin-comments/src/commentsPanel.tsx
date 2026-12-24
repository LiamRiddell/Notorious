/**
 * @module
 * The Comments panel (#209, ADR-0188): every thread of the board in a list docked at the right,
 * `comments-panel-width` (360) wide and inset from the edge as the Layers panel is. Each row shows
 * who started the thread, the age and an excerpt of its newest message, how many replies it holds,
 * and whether it has unread messages (a blue dot) or is resolved (a check). A click glides the view to the pin
 * over 250 ms and opens its card. The list can be searched, filtered (all, unread, mine,
 * mentions), sorted (newest or oldest) and told to show resolved threads; Mark all read clears
 * every dot at once. Only the rows in view are drawn, so a board with 20,000 threads scrolls as
 * one with ten, and the list takes the board's comment changes inside a React transition, so a
 * burst of replies never delays a keystroke (#1446). While the panel is closed and a thread holds something unread, a small badge says
 * how many threads (99+ past 99). Every change runs a board command.
 *
 * ```mermaid
 * flowchart LR
 *   STATE["BoardComments: threads, read points"] --> LIST["panelThreads: filter, search, sort"]
 *   LIST --> WINDOW["VirtualRows: the rows in view"]
 *   WINDOW -->|"click"| FOCUS["focus: glide, open the card, mark read"]
 *   HEAD["Mark all read"] --> ALL["board.comment.mark_all_read"]
 * ```
 */
import {
  type ReactNode,
  type RefObject,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { type CommentThread, excerptOf, unreadBadge } from "@notorious/protocol";
import { Nui } from "@notorious/ui/kit";
import {
  type CanvasInsets,
  initialsOf,
  type PageCall,
  rowButtons,
  translate as translateCore,
  useBoardStore,
  useCanvasInset,
  useTransitionSnapshot,
  VirtualRows,
} from "@notorious/app/plugin";
import { translate, useTranslate } from "./commentsWords.ts";
import type { BoardComments } from "./boardComments.ts";
import {
  filterOf,
  PANEL_DEFAULT,
  PANEL_ROW_HEIGHT,
  type PanelQuery,
  panelThreads,
  relativeTime,
  sortOf,
  unreadThreads,
} from "./commentModel.ts";

/**
 * How many characters of a message a row shows.
 */
const EXCERPT = 90;

/**
 * The filter items (the control's children, inside this wrapper) take the width their words need
 * and share what is left, where the kit gives each an equal quarter that cuts "Mentions" short
 * (#1113). The kit's rule sits in `@layer kit`, under Tailwind's utilities, so these win over it.
 */
const FILTER_FITS = "[&>*>*]:flex-auto [&>*>*]:min-w-max";

/**
 * The filters, as the control lists them, in the language shown when the panel draws.
 */
function filters(): readonly { readonly label: string; readonly value: string }[] {
  return [
    { label: translate("cmt.all"), value: "all" },
    { label: translate("cmt.unread"), value: "unread" },
    { label: translate("cmt.mine"), value: "mine" },
    { label: translate("cmt.mentions"), value: "mentions" },
  ];
}

/**
 * The sorts, as the control lists them, in the language shown when the panel draws.
 */
function sorts(): readonly { readonly label: string; readonly value: string }[] {
  return [
    { label: translate("cmt.newest"), value: "newest" },
    { label: translate("cmt.oldest"), value: "oldest" },
  ];
}

/**
 * The panel while the board store says it is open, and the unread badge while it is not.
 */
export function CommentsPanel(
  props: {
    readonly comments: BoardComments;
    readonly insets: CanvasInsets | null;
    readonly surface: RefObject<HTMLDivElement | null>;
    readonly run: (call: PageCall) => void;
  },
): ReactNode {
  const open = useBoardStore((state) => state.commentsPanelOpen);
  return open ? <OpenPanel {...props} /> : null;
}

/**
 * The Comments button in the board's top right corner (#209), as the reference whiteboard's
 * collaboration toolbar has it: it opens or closes the Comments panel, and carries the number of
 * threads with unread messages ("99+" past 99) as a blue badge. Its name says the count, since the
 * badge is drawn.
 */
export function CommentsButton(
  props: {
    readonly comments: BoardComments;
    readonly run: (call: PageCall) => void;
  },
): ReactNode {
  const { comments } = props;
  const state = useSyncExternalStore(
    comments.subscribe,
    comments.state,
    comments.state,
  );
  const open = useBoardStore((store) => store.commentsPanelOpen);
  const count = unreadThreads(state.threads, state.reads, comments.me());
  return (
    <span className="relative inline-flex" data-comments-button="">
      <Nui.Button
        variant="ghost"
        size="icon-lg"
        icon="message-square"
        label={commentsButtonLabel(count)}
        popup="dialog"
        open={open}
        onClick={() => props.run({ command: "app.comments.panel", input: {} })}
      />
      {count === 0 ? null : (
        <span
          aria-hidden="true"
          data-comments-badge={unreadBadge(count)}
          className="nui-comments-badge text-mono-small"
        >
          {unreadBadge(count)}
        </span>
      )}
    </span>
  );
}

/**
 * What the Comments button is called: "Comments", with how many threads are unread when any are.
 */
export function commentsButtonLabel(unread: number): string {
  if (!(unread > 0)) return translate("u.comments");
  return translate("cmt.cmtUnread", { badge: unreadBadge(unread), count: unread });
}

/**
 * The open panel: header, search, filters, then the rows in view.
 */
function OpenPanel(
  props: {
    readonly comments: BoardComments;
    readonly insets: CanvasInsets | null;
    readonly surface: RefObject<HTMLDivElement | null>;
    readonly run: (call: PageCall) => void;
  },
): ReactNode {
  const { comments } = props;
  const translate = useTranslate();
  // The list follows the board's comments inside a transition, after the person's keystrokes.
  const source = useMemo(
    () => ({ subscribe: comments.subscribe, read: comments.state }),
    [comments],
  );
  const state = useTransitionSnapshot(source);
  const [chosen, setQuery] = useState<PanelQuery>(PANEL_DEFAULT);
  // Show resolved is the person's, kept on the device and shared with the pins (#209).
  const resolved = useBoardStore((store) => store.commentsResolvedShown);
  const query = useMemo(() => ({ ...chosen, resolved }), [chosen, resolved]);
  const change = (next: PanelQuery) => {
    if (next.resolved !== resolved) {
      props.run({ command: "app.comments.show_resolved", input: { visible: next.resolved } });
    }
    setQuery(next);
  };
  const panel = useRef<HTMLElement>(null);
  useCanvasInset(props.insets, "comments", "right", panel, props.surface);
  const me = comments.me();
  const rows = useMemo(
    () => panelThreads(state.threads, state.reads, me, query),
    [state.threads, state.reads, me, query],
  );
  const unread = unreadThreads(state.threads, state.reads, me);
  return (
    <Nui.DockedPanel
      closeLabel={translateCore("u.close")}
      panelRef={panel}
      name="comments-panel"
      title={translate("u.comments")}
      titleExtra={unread > 0 ? unreadBadge(unread) : null}
      width="comments"
      actions={
        <Nui.Button
          variant="ghost"
          size="sm"
          disabled={unread === 0}
          onClick={() => void comments.markAllRead()}
        >
          {translate("cmt.markAllRead")}
        </Nui.Button>
      }
      onClose={() => props.run({ command: "app.comments.panel", input: { visible: false } })}
    >
      <Controls query={query} onChange={change} />
      <Rows comments={comments} threads={rows} total={state.threads.length} run={props.run} />
    </Nui.DockedPanel>
  );
}

/**
 * The search box, the filter, the sort and the switch for resolved threads.
 */
function Controls(
  props: {
    readonly query: PanelQuery;
    readonly onChange: (query: PanelQuery) => void;
  },
): ReactNode {
  const { query, onChange } = props;
  return (
    <div className="flex flex-col gap-[var(--space-2)]">
      <Nui.Input
        type="search"
        icon="search"
        size="sm"
        placeholder={translate("cmt.search")}
        aria-label={translate("cmt.search")}
        value={query.text}
        maxLength={200}
        onChange={(event) => onChange({ ...query, text: event.target.value })}
      />
      <div className={FILTER_FITS}>
        <Nui.SegmentedControl
          size="sm"
          fullWidth
          label={translateCore("u.show")}
          items={[...filters()]}
          value={query.filter}
          onValueChange={(value) => onChange({ ...query, filter: filterOf(value) })}
        />
      </div>
      <div className="flex items-center justify-between gap-[var(--space-2)]">
        <Nui.SegmentedControl
          size="sm"
          label={translate("cmt.sort")}
          items={[...sorts()]}
          value={query.sort}
          onValueChange={(value) => onChange({ ...query, sort: sortOf(value) })}
        />
        <Nui.Checkbox
          label={translate("cmt.showResolved")}
          checked={query.resolved}
          onCheckedChange={(resolved) => onChange({ ...query, resolved })}
        />
      </div>
    </div>
  );
}

/**
 * A thread's key: its id.
 */
function threadKey(thread: CommentThread): string {
  return thread.id;
}

/**
 * Every row's height: the same, PANEL_ROW_HEIGHT.
 */
function rowHeight(): number {
  return PANEL_ROW_HEIGHT;
}

/**
 * What the list shows with no thread to draw (§4.12): a board with no comments says how to start
 * one and offers Add a comment, which arms the comment tool as C does; a search or a filter that
 * matches none of the board's `total` threads says so.
 */
export function NoThreads(
  props: { readonly total: number; readonly run: (call: PageCall) => void },
): ReactNode {
  if (props.total > 0) return <Nui.EmptyState icon="search" title={translate("cmt.noMatch")} />;
  return (
    <Nui.EmptyState
      icon="message-square"
      title={translate("cmt.none")}
      description={translate("cmt.noneHint")}
      actions={rowButtons([translate("cmt.add")], {
        onAction: () => props.run({ command: "app.tool.set", input: { tool: "comment" } }),
      })}
    />
  );
}

/**
 * The rows in view, in a list that scrolls as tall as every row would be (virtualRows.tsx). Up
 * and Down move the keyboard from row to row, Home and End to the ends, scrolling a row not drawn
 * yet into view first, and the row that holds the keyboard stays drawn wherever it is scrolled to
 * (#209, #1446).
 */
function Rows(
  props: {
    readonly comments: BoardComments;
    readonly threads: readonly CommentThread[];
    readonly total: number;
    readonly run: (call: PageCall) => void;
  },
): ReactNode {
  const { comments, threads } = props;
  if (threads.length === 0) return <NoThreads total={props.total} run={props.run} />;
  return (
    <VirtualRows
      name="comments"
      className="min-h-0 flex-1 overflow-y-auto"
      own
      rows={threads}
      keyOf={threadKey}
      estimate={rowHeight}
      label={translateCore("u.threads")}
      render={(thread) => (
        <div data-comments-list-row="" style={{ height: PANEL_ROW_HEIGHT }}>
          <Row thread={thread} comments={comments} />
        </div>
      )}
    />
  );
}

/**
 * One thread: a button that goes to it, and a button that marks it read or unread.
 */
function Row(
  props: { readonly thread: CommentThread; readonly comments: BoardComments },
): ReactNode {
  const { thread, comments } = props;
  const tone = comments.tone(thread.id);
  const first = thread.messages[0];
  const replies = thread.messages.length - 1;
  const place = comments.whereIs(thread.id);
  const excerpt = excerptOf(first?.text ?? "", EXCERPT);
  const placeLine = replies > 0 ? translate("cmt.placeRep", { place, count: replies }) : place;
  return (
    <div
      className="flex h-full items-stretch gap-[var(--space-1)] rounded-[var(--radius-island-item)] hover:bg-accent pressed:bg-[var(--accent-pressed)] transition-colors duration-[var(--duration-fast)] ease-[var(--ease-standard)]"
      data-comment-row={thread.id}
      data-comment-state={tone}
    >
      <button
        type="button"
        className="flex min-w-0 flex-1 cursor-pointer gap-[var(--space-2)] p-[var(--space-2)] text-start nui-focus-inside"
        aria-label={translate("cmt.goTo", { name: thread.createdBy.name, state: tone })}
        onClick={() => comments.focus(thread.id)}
      >
        <span
          aria-hidden="true"
          className="grid size-[calc(var(--space-unit)*7)] shrink-0 place-items-center rounded-full bg-muted text-[length:var(--text-caption-size)] leading-[var(--text-caption-line)] font-semibold"
        >
          {tone === "resolved"
            ? <Nui.Icon name="check" size="sm" />
            : initialsOf(thread.createdBy.name)}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-[var(--space-0-5)]">
          <span className="flex items-center gap-[var(--space-2)] text-caption">
            <span className="min-w-0 truncate font-semibold" title={thread.createdBy.name}>
              {thread.createdBy.name}
            </span>
            <span className="shrink-0 whitespace-nowrap text-muted-foreground">
              {relativeTime(first?.createdAt ?? 0, Date.now())}
            </span>
            {tone === "unread"
              ? (
                <span
                  aria-hidden="true"
                  className="size-[calc(var(--space-unit)*2)] shrink-0 rounded-full bg-selection"
                  data-unread-dot=""
                />
              )
              : null}
          </span>
          <span
            className="line-clamp-2 shrink-0 text-body break-words"
            title={excerpt}
          >
            {excerpt}
          </span>
          <span
            className="line-clamp-2 shrink-0 text-caption break-words text-muted-foreground"
            data-comment-place=""
            title={placeLine}
          >
            {placeLine}
          </span>
        </span>
      </button>
      <Nui.Button
        variant="ghost"
        size="icon-sm"
        icon={tone === "unread" ? "check" : "circle-dot"}
        label={translate(tone === "unread" ? "cmt.markRead" : "u.markUnread")}
        onClick={() =>
          void (tone === "unread" ? comments.markRead(thread.id) : comments.markUnread(thread.id))}
      />
    </div>
  );
}
