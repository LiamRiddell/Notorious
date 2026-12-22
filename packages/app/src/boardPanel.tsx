/**
 * @module
 * The board's side panel (#453, ADR-0191): the kit's SidePanel at the right of the board with its
 * Activity and History views, each reading through the Core API only (boardRecord.ts).
 *
 * - **Activity** lists, oldest first with the newest at the bottom, who changed what (bursts
 *   grouped, a divider for each day), filtered to everyone, people or agents; a click goes to the
 *   blocks of that change. Above the log sit the agents' threads, each with where its work stands
 *   and, while it is open, Accept and Discard (`vault.thread.accept`, `vault.thread.discard`).
 * - **History** is the history plugin's view (`@notorious/plugin-history`, ADR-0378), offered
 *   while the plugin is on: the panel hands it the board's record (`boardRecordPort`), which reads
 *   the board's history through the Core API and draws the board as it was, read only.
 *
 * Every change runs a registered command, so the panel does nothing an agent cannot. Closing the
 * panel, or the board unloading under it, stops its reads and returns the canvas to now.
 *
 * The views take the core's updates inside a React transition (transitionSnapshot.ts), so a
 * burst from fifteen writers never delays a keystroke on the board, and draw only the rows on
 * screen (virtualRows.tsx, the plugin's historyWindow.tsx), so a log of 10,000 entries scrolls at the
 * display's frame rate (#1446, ADR-0032). Scrolled near its top, the log reads its earlier
 * entries a page at a time, up to 10,000.
 *
 * ```mermaid
 * flowchart LR
 *   STORE["Board store: sidePanel, pastIndex"] --> PANEL["BoardSidePanel"]
 *   PANEL --> ACTIVITY["ActivityView: ActivityFeed"]
 *   PANEL -->|"useSidePanelView"| HISTORY["The history plugin's view"]
 *   ACTIVITY -->|"Accept, Discard"| THREAD["vault.thread.accept, discard"]
 *   ACTIVITY -->|"a click"| GOTO["Select and show the blocks"]
 *   HISTORY -->|"record: HistoryReader, showPast"| CANVAS["The board, as it was"]
 * ```
 */
import {
  type ComponentType,
  memo,
  type ReactNode,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Nui } from "@notorious/ui/kit";
import { rowButtons } from "./buttonRow.tsx";
import { translate, useTranslate } from "./language.ts";
import type { Bridge } from "./bridge.ts";
import type { BoardController } from "./boardController.ts";
import { ACTIVITY_HELD, ActivityFeed, type ActivityState, type Earlier } from "./boardRecord.ts";
import {
  emptyActivity,
  filterEntries,
  type LogFilter,
  type LogRow,
  logRows,
  stateWords,
  type ThreadRow,
  threadRows,
} from "./activityView.ts";
import { useTransitionSnapshot } from "./transitionSnapshot.ts";
import { VirtualRows } from "./virtualRows.tsx";
import { LoadingRegion } from "./loadingRegion.tsx";
import { type SidePanelView } from "./store/boardStoreTypes.ts";
import { useBoardStore } from "./store/boardStore.ts";
import type { CanvasInsets } from "./canvasInsets.ts";
import { useCanvasInset } from "./canvasInsetHook.ts";
import { useDockedPlace } from "./dockedPanel.tsx";
import type { PageCall } from "./toolSlots.ts";
import { useSidePanelView } from "./plugins/pageComposition.ts";
import type { SidePanelViewProps } from "./plugins/pagePlugin.ts";
import { boardRecordPort } from "./plugins/boardRecordPort.ts";

/**
 * The panel, while the board store says it is open.
 */
export function BoardSidePanel(
  props: {
    readonly bridge: Bridge;
    readonly controller: BoardController | null;
    readonly board: string;
    readonly vault: string | null;
    readonly insets: CanvasInsets | null;
    readonly surface: RefObject<HTMLDivElement | null>;
    readonly run: (call: PageCall) => void;
  },
): ReactNode {
  const view = useBoardStore((state) => state.sidePanel);
  if (view === null || props.controller === null || props.vault === null) {
    return null;
  }
  return (
    <OpenPanel
      {...props}
      view={view}
      controller={props.controller}
      vault={props.vault}
    />
  );
}

/**
 * The open panel: the kit's SidePanel over the board's end edge.
 */
function OpenPanel(
  props: {
    readonly bridge: Bridge;
    readonly controller: BoardController;
    readonly board: string;
    readonly vault: string;
    readonly insets: CanvasInsets | null;
    readonly surface: RefObject<HTMLDivElement | null>;
    readonly run: (call: PageCall) => void;
    readonly view: SidePanelView;
  },
): ReactNode {
  const { view, run } = props;
  const frame = useRef<HTMLDivElement>(null);
  // History is the history plugin's view, drawn only while the plugin is on (ADR-0378).
  const History = useSidePanelView("history");
  const record = useMemo(
    () => boardRecordPort(props.bridge, props.board, props.vault, props.controller),
    [props.bridge, props.board, props.vault, props.controller],
  );
  useCanvasInset(props.insets, "side-panel", "right", frame, props.surface);
  const place = useDockedPlace(frame);
  return (
    <div
      ref={frame}
      data-board-side-panel={view}
      data-docked-panel="inspector"
      data-region="panel"
      // The docked panels' one place (§4.7): under the people bar, over the zoom card.
      className="nui-docked-panel"
      style={{ bottom: place.bottom }}
    >
      <PanelShell
        view={view}
        run={run}
        history={History !== undefined}
      >
        {view === "activity"
          ? (
            <ActivityView
              bridge={props.bridge}
              board={props.board}
              vault={props.vault}
              controller={props.controller}
            />
          )
          : (
            <PluginSidePanelView
              View={History}
              board={props.board}
              record={record}
              insets={props.insets}
              surface={props.surface}
              run={run}
            />
          )}
      </PanelShell>
    </div>
  );
}

/**
 * A view a plugin draws in the side panel (History), or nothing while no plugin that
 * draws it is on.
 */
function PluginSidePanelView(
  props: SidePanelViewProps & { readonly View: ComponentType<SidePanelViewProps> | undefined },
): ReactNode {
  const { View, ...given } = props;
  return View === undefined ? null : <View {...given} />;
}

/**
 * The kit's SidePanel with the board record's two views: the tabs switch views and the hide button closes the
 * panel, each by its registered command.
 */
export function PanelShell(
  props: {
    readonly view: SidePanelView;
    readonly run: (call: PageCall) => void;
    readonly children: ReactNode;
    /**
     * A plugin draws History (the history plugin, on), so its tab is offered; true when left out.
     */
    readonly history?: boolean;
  },
): ReactNode {
  const { view, run } = props;
  const views = ["activity", ...(props.history === false ? [] : ["history"])];
  const translate = useTranslate();
  const heading = translate(view === "activity" ? "rec.activity" : "rec.history");
  return (
    <Nui.SidePanel
      variant="floating"
      // The record and the inspector are `inspector-width` 400, as every docked panel of their group.
      width={Nui.utils.size("inspector-width", 400)}
      view={view}
      views={views.join("|")}
      heading={heading}
      resizable={false}
      label={translate("rec.record")}
      onViewChange={(next) => run({ command: `app.${next}.toggle`, input: { visible: true } })}
      onHide={() => run({ command: `app.${view}.toggle`, input: { visible: false } })}
    >
      {props.children}
    </Nui.SidePanel>
  );
}

/**
 * The Activity view: threads, then the log.
 */
function ActivityView(
  props: {
    readonly bridge: Bridge;
    readonly board: string;
    readonly vault: string;
    readonly controller: BoardController;
  },
): ReactNode {
  const feed = useMemo(
    () => new ActivityFeed(props.bridge, props.vault, props.board),
    [props.bridge, props.vault, props.board],
  );
  useEffect(() => {
    feed.start();
    return () => feed.stop();
  }, [feed]);
  return <FollowedActivity feed={feed} controller={props.controller} />;
}

/**
 * What the Activity view reads from its feed: its state, followed in a transition, and the
 * reads and decisions the panel asks for.
 */
export type ActivitySource = Pick<ActivityFeed, "source" | "decide" | "refresh" | "readEarlier">;

/**
 * The Activity view of a feed, taking each change of it inside a React transition (#1446), so
 * a burst from fifteen writers waits behind the person's keystrokes.
 */
export function FollowedActivity(
  props: {
    readonly feed: ActivitySource;
    readonly controller: Pick<BoardController, "selectAndShow"> | null;
  },
): ReactNode {
  const state = useTransitionSnapshot(props.feed.source);
  return <ActivityBody state={state} feed={props.feed} controller={props.controller} />;
}

/**
 * The time the log's day dividers are read against: now, to the minute, so the rows are grouped
 * again at most once a minute and not on every draw.
 */
function minuteNow(): number {
  return Math.floor(Date.now() / 60_000) * 60_000;
}

/**
 * The props of the Activity view.
 */
type ActivityBodyProps = {
  readonly state: ActivityState;
  readonly feed: Pick<ActivityFeed, "decide" | "refresh" | "readEarlier"> | null;
  readonly controller: Pick<BoardController, "selectAndShow"> | null;
  readonly now?: number;
};

/**
 * What the Activity view shows for a state of its feed: row skeletons at the log's row height
 * while its first read is out, then the log faded in over them (§4.11.4, #1716).
 */
export function ActivityBody(props: ActivityBodyProps): ReactNode {
  const translate = useTranslate();
  const loading = props.state.standing === "loading";
  return (
    <LoadingRegion
      busy={loading}
      region={translate("rec.activity")}
      count={props.state.entries.length}
      rowHeight={ACTIVITY_ROW_HEIGHT}
    >
      {loading ? null : <ActivityContent {...props} />}
    </LoadingRegion>
  );
}

/**
 * The Activity view once its feed is read: its failure, its empty state, or its threads and log.
 */
function ActivityContent(props: ActivityBodyProps): ReactNode {
  const { state, feed } = props;
  const translate = useTranslate();
  const [filter, setFilter] = useState<LogFilter>({ kind: "everyone" });
  const [refusal, setRefusal] = useState<string | null>(null);
  const now = props.now ?? minuteNow();
  if (state.standing === "failed" && state.entries.length === 0) {
    return (
      <Nui.EmptyState
        icon="triangle-alert"
        title={translate("rec.actFail")}
        description={state.problem ?? translate("rec.retrySent")}
        actions={rowButtons([translate("rec.tryAgain")], {
          onAction: () => void feed?.refresh(),
        })}
      />
    );
  }
  if (state.entries.length === 0) {
    return <Nui.EmptyState icon="activity" title={emptyActivity()} />;
  }
  const decide = async (thread: string, verb: "accept" | "discard") => {
    setRefusal(await (feed?.decide(thread, verb) ?? Promise.resolve(null)));
  };
  return (
    <div className="flex min-h-0 flex-col gap-[var(--space-4)]" data-activity="">
      <ThreadsOf entries={state.entries} standings={state.threads} decide={decide} />
      {refusal === null ? null : <Nui.Notice tone="warning" icon>{refusal}</Nui.Notice>}
      <Nui.SegmentedControl
        size="sm"
        label={translate("u.show")}
        items={[
          { label: translate("rec.everyone"), value: "everyone" },
          { label: translate("rec.people"), value: "people" },
          { label: translate("rec.agents"), value: "agents" },
        ]}
        value={filter.kind === "thread" ? "everyone" : filter.kind}
        onValueChange={(value) => setFilter(filterOf(value))}
      />
      <EarlierLine earlier={state.earlier} again={() => void feed?.readEarlier(true)} />
      <ActivityLog
        entries={state.entries}
        filter={filter}
        now={now}
        controller={props.controller}
        onStart={state.earlier === "more" ? () => void feed?.readEarlier() : undefined}
      />
    </div>
  );
}

/**
 * The threads the log's entries name, worked out in a component of their own, so a transition
 * drawing a new read of the log can pause between this work and the log's (#1446).
 */
function ThreadsOf(
  props: {
    readonly entries: ActivityState["entries"];
    readonly standings: ActivityState["threads"];
    readonly decide: (thread: string, verb: "accept" | "discard") => Promise<void>;
  },
): ReactNode {
  const { entries, standings } = props;
  const rows = useMemo(() => threadRows(entries, standings), [entries, standings]);
  return rows.length === 0 ? null : <Threads rows={rows} decide={props.decide} />;
}

/**
 * The log's rows, grouped once for each new read of the log and never while it scrolls, drawing
 * those on screen (#1446).
 */
function ActivityLog(
  props: {
    readonly entries: ActivityState["entries"];
    readonly filter: LogFilter;
    readonly now: number;
    readonly controller: Pick<BoardController, "selectAndShow"> | null;
    readonly onStart: (() => void) | undefined;
  },
): ReactNode {
  const { entries, filter, now, controller } = props;
  const translate = useTranslate();
  const rows = useMemo(() => logRows(filterEntries(entries, filter), now), [entries, filter, now]);
  return (
    <VirtualRows
      name="activity"
      className="shrink-0"
      rows={rows}
      keyOf={logRowKey}
      estimate={logRowHeight}
      label={translate("rec.activity")}
      follow
      keepPlace
      announce={logRowWords}
      onStart={props.onStart}
      render={(row) => <LogLine row={row} controller={controller} />}
    />
  );
}

/**
 * A log row's key.
 */
function logRowKey(row: LogRow): string {
  return row.key;
}

/**
 * A change row's height in the log, the kit's 40, which its skeleton rows keep too.
 */
const ACTIVITY_ROW_HEIGHT = 40;

/**
 * A log row's height before it is measured: a day divider 32, a change the kit's 40.
 */
export function logRowHeight(row: LogRow): number {
  return row.kind === "day" ? 32 : ACTIVITY_ROW_HEIGHT;
}

/**
 * What a new row at the log's end is said as: who did what. A day divider is not said.
 */
export function logRowWords(row: LogRow): string | null {
  return row.kind === "day" ? null : `${row.author.name} ${row.text}`;
}

/**
 * The line above the log about its earlier entries: being read, not read past the panel's
 * 10,000, or not read with Try again; nothing while there may be more or there are none.
 */
function EarlierLine(
  props: { readonly earlier: Earlier; readonly again: () => void },
): ReactNode {
  const translate = useTranslate();
  if (props.earlier === "reading") {
    return (
      <p className="text-small text-muted-foreground" data-activity-earlier="reading">
        {translate("rec.earlierReading")}
      </p>
    );
  }
  if (props.earlier === "capped") {
    return (
      <p className="text-small text-muted-foreground" data-activity-earlier="capped">
        {translate("rec.earlierCapped", { count: ACTIVITY_HELD })}
      </p>
    );
  }
  if (props.earlier !== "failed") return null;
  return (
    <div data-activity-earlier="failed">
      <Nui.Notice
        tone="warning"
        icon
        action={translate("rec.tryAgain")}
        onAction={props.again}
      >
        {translate("rec.earlierFail")}
      </Nui.Notice>
    </div>
  );
}

/**
 * The filter a segment names; anything else shows everyone.
 */
function filterOf(value: string): LogFilter {
  if (value === "people") return { kind: "people" };
  if (value === "agents") return { kind: "agents" };
  return { kind: "everyone" };
}

/**
 * Whether two draws of a log line show the same: the same row, the same changes in it and the
 * same words for a divider, so a new read of the log draws again only the lines it changed.
 */
export function sameLine(
  before: { readonly row: LogRow; readonly controller: unknown },
  after: { readonly row: LogRow; readonly controller: unknown },
): boolean {
  const one = before.row;
  const other = after.row;
  if (before.controller !== after.controller || one.key !== other.key) return false;
  if (one.kind === "day" || other.kind === "day") {
    return one.kind === other.kind && one.text === other.text;
  }
  return one.kind === other.kind && one.entries.length === other.entries.length &&
    one.entries[0]?.id === other.entries[0]?.id && one.author.name === other.author.name;
}

/**
 * One line of the log, drawn again only when it changed.
 */
const LogLine = memo(LogLineOf, sameLine);

/**
 * One line of the log.
 */
function LogLineOf(
  props: {
    readonly row: LogRow;
    readonly controller: Pick<BoardController, "selectAndShow"> | null;
  },
): ReactNode {
  const row = props.row;
  if (row.kind === "day") {
    return <Nui.ActivityEntry kind="day" text={row.text} />;
  }
  const blocks = row.blocks;
  return (
    <Nui.ActivityEntry
      kind={row.kind}
      author={`${row.author.name}:${row.author.tone}`}
      text={row.text}
      time={row.time}
      title={row.title}
      {...(blocks.length === 0 || props.controller === null
        ? {}
        : { onClick: () => props.controller?.selectAndShow(blocks) })}
    />
  );
}

/**
 * The agents' threads, each with Accept and Discard while its work is open.
 */
function Threads(
  props: {
    readonly rows: readonly ThreadRow[];
    readonly decide: (
      thread: string,
      verb: "accept" | "discard",
    ) => Promise<void>;
  },
): ReactNode {
  return (
    <section
      aria-label={translate("u.threads")}
      className="flex flex-col gap-[var(--space-2)]"
      data-threads=""
    >
      {props.rows.map((row) => (
        <div
          key={row.thread}
          data-thread={row.state}
          className="flex flex-col gap-[var(--space-2)] rounded-lg border border-border p-[var(--space-3)]"
        >
          <div className="flex items-center gap-[var(--space-2)]">
            <Nui.Avatar
              name={row.author.name}
              tone={row.author.tone}
              size={24}
              {...(row.author.kind === "agent" ? { icon: "bot" } : {})}
            />
            <span className="flex-1 text-label">
              {row.author.name}
            </span>
            <Nui.Badge
              tone={row.state === "open" ? "signal" : "neutral"}
              size="sm"
            >
              {stateWords(row.state)}
            </Nui.Badge>
          </div>
          <p className="text-small">{row.summary}</p>
          {!row.decidable ? null : (
            <div className="flex gap-[var(--space-2)]">
              {/* Discard, then Accept: the primary is the last of its row (#1281). */}
              <Nui.Button
                size="sm"
                variant="outline"
                onClick={() => void props.decide(row.thread, "discard")}
              >
                {translate("rec.discard")}
              </Nui.Button>
              <Nui.Button
                size="sm"
                onClick={() => void props.decide(row.thread, "accept")}
              >
                {translate("rec.accept")}
              </Nui.Button>
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
