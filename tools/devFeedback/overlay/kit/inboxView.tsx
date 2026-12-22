/**
 * @module
 * The inbox of every thread (ADR-0618): the kit's panel header with Pick, Undo and Collapse as icon
 * buttons, compact filters with their counts (on this list only, never inside a thread), one row for
 * each thread, and the composer that writes to Claude with no thread. Made of the kit's components.
 */
import type { ReactNode } from "react";
import type { FeedbackView } from "../../schema.ts";
import { threadColorAttribute } from "../threadColor.ts";
import { threadRows, type ThreadSummary } from "../threadModel.ts";
import {
  clockTime,
  emptyWords,
  INBOX_FILTERS,
  inboxCounts,
  type InboxFilter,
  inFilter,
  statusLook,
} from "./inboxModel.ts";
import { Nui } from "./kitInstance.ts";
import { IconAction } from "./primitives.tsx";
import { Composer, type ThreadActions } from "./threadView.tsx";

/**
 * What the inbox's controls do.
 */
export interface InboxActions {
  readonly open: (id: string) => void;
  readonly filter: (filter: InboxFilter) => void;
  readonly pick: () => void;
  readonly design: () => void;
  readonly undo: () => void;
  readonly collapse: () => void;
}

/**
 * The head of the inbox: its name and how many threads wait, with Pick, Undo and Collapse.
 */
function InboxHead(
  props: {
    readonly waiting: number;
    readonly picking: boolean;
    readonly designing: boolean;
    readonly online: boolean;
    readonly actions: InboxActions;
  },
): ReactNode {
  return (
    <header className="inbox-head">
      <Nui.Icon name="messages-square" size="md" />
      <h2 className="inbox-title">Feedback</h2>
      {props.waiting > 0
        ? <Nui.Badge tone="info" size="sm">{`${props.waiting} waiting`}</Nui.Badge>
        : null}
      <span className="grow" />
      <IconAction
        icon="mouse-pointer-click"
        label="Pick an element"
        kbd="Alt Shift F"
        pressed={props.picking}
        onPress={props.actions.pick}
      />
      <IconAction
        icon="wand-sparkles"
        label="Design variations of an element"
        kbd="Alt Shift D"
        pressed={props.designing}
        onPress={props.actions.design}
      />
      <IconAction
        icon="undo-2"
        label="Undo the last change"
        unavailable={props.online ? undefined : "the server is not reachable"}
        onPress={props.actions.undo}
      />
      <IconAction
        icon="panel-right-close"
        label="Collapse"
        kbd="Alt Shift P"
        onPress={props.actions.collapse}
      />
    </header>
  );
}

/**
 * The filters, compact, with the number each holds.
 */
function Filters(
  props: {
    readonly views: readonly FeedbackView[];
    readonly filter: InboxFilter;
    readonly onFilter: (filter: InboxFilter) => void;
  },
): ReactNode {
  const counts = inboxCounts(props.views);
  return (
    <div className="filters">
      <Nui.SegmentedControl
        size="sm"
        label="Show threads"
        value={props.filter}
        items={INBOX_FILTERS.map(({ id, label }) => ({ label, value: id, count: counts[id] }))}
        onValueChange={(value: string) => {
          const found = INBOX_FILTERS.find((entry) => entry.id === value);
          if (found !== undefined) props.onFilter(found.id);
        }}
      />
    </div>
  );
}

/**
 * One row: the pin's number, the task's title, the last thing said and by whom, the status and the
 * time. Pressing it opens the thread.
 */
export function Row(
  props: { readonly row: ThreadSummary; readonly onOpen: (id: string) => void },
): ReactNode {
  const { row } = props;
  const look = statusLook(row.status, row.noVariations ? "none" : row.waitingForPick);
  return (
    <Nui.ListRow
      size="default"
      media={
        <span className="number" data-thread-color={threadColorAttribute(row.number)}>
          {row.number}
        </span>
      }
      title={row.title}
      description={
        <span className="row-sub">
          <Nui.Badge tone={look.tone} dot size="sm">{look.words}</Nui.Badge>
          <span className="row-sub-text">
            {`${row.last.side === "you" ? "You" : "Claude"}: ${
              row.waitingForYou ? "Waiting for you, press Run anyway" : row.last.text
            }`}
          </span>
        </span>
      }
      meta={<span className="row-time">{clockTime(row.at)}</span>}
      onClick={() => props.onOpen(row.id)}
    />
  );
}

/**
 * The inbox surface.
 */
export function Inbox(
  props: {
    readonly views: readonly FeedbackView[];
    readonly filter: InboxFilter;
    readonly picking: boolean;
    readonly designing: boolean;
    readonly online: boolean;
    readonly waiting: number;
    readonly initialText: string;
    readonly focusToken: number;
    readonly inbox: InboxActions;
    readonly thread: ThreadActions;
  },
): ReactNode {
  const rows = threadRows(props.views.filter((view) => inFilter(view, props.filter)));
  return (
    <div className="inbox">
      <InboxHead
        waiting={props.waiting}
        picking={props.picking}
        designing={props.designing}
        online={props.online}
        actions={props.inbox}
      />
      <Filters views={props.views} filter={props.filter} onFilter={props.inbox.filter} />
      <div className="log" role="region" aria-label="Threads" tabIndex={0}>
        {rows.length === 0
          ? (
            <Nui.EmptyState
              icon="messages-square"
              title="No threads here"
              description={emptyWords(props.filter)}
            />
          )
          : (
            <Nui.List label="Threads" dividers live>
              {rows.map((row) => <Row key={row.id} row={row} onOpen={props.inbox.open} />)}
            </Nui.List>
          )}
      </div>
      <Composer
        label="Send to Claude"
        placeholder="Message Claude"
        initialText={props.initialText}
        focusToken={props.focusToken}
        lastWords={() => null}
        onSend={(words) => props.thread.send(null, words)}
        onDraft={(words) => props.thread.draft(null, words)}
      />
    </div>
  );
}
