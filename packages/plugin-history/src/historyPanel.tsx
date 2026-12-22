/**
 * @module
 * The History view of the board's side panel (#453, ADR-0191), the history plugin's part of the
 * panel (ADR-0378): the lane graph, one lane per writer with the people on the main line, and
 * while a moment is viewed the banner across the canvas with Back to now. A click on a point runs
 * `app.history.view`; the board is drawn as it was then, read only, by the board itself
 * (`SidePanelViewProps.record.showPast`), and the reads go through the Core API by the page's
 * readers, so the change log and the board stay the core's whether the plugin is on or off.
 *
 * ```mermaid
 * flowchart LR
 *   STORE["Board store: pastIndex"] --> VIEW["HistoryView"]
 *   VIEW -->|"record.history"| READER["HistoryReader: replay.timeline, replay.seek"]
 *   READER -->|"a frame"| CANVAS["record.showPast"]
 *   VIEW --> BODY["HistoryBody: the lane graph"]
 *   BODY -->|"a point"| COMMAND["app.history.view"] --> STORE
 *   BANNER["PastBanner: Back to now"] -->|"app.history.back"| STORE
 * ```
 */
import { failure } from "@notorious/app/plugin";
import { createPortal } from "react-dom";
import { type ReactNode, type RefObject, useEffect, useMemo, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import {
  type ActivityState,
  BannerSlot,
  type CanvasInsets,
  type HistoryState,
  LoadingRegion,
  type PastFrame,
  rowActions,
  type SidePanelViewProps,
  translate as translateCore,
  useBoardStore,
  useTransitionSnapshot,
} from "@notorious/app/plugin";
import { translate, useTranslate } from "./historyWords.ts";
import { HistoryWindow } from "./historyWindow.tsx";
import { emptyHistory, historyPoints, indexOfPoint, viewingWords } from "./historyView.ts";

/**
 * The History view: the lane graph, and the banner while a moment is viewed. Closing it, or the
 * board unloading under it, stops its reads and returns the canvas to now.
 */
export function HistoryView(props: SidePanelViewProps): ReactNode {
  const { record, run } = props;
  const [shown, setShown] = useState<PastFrame | null>(null);
  const reader = useMemo(
    () =>
      record.history((frame) => {
        if (frame.clamped) {
          useBoardStore.getState().say(failure(translate("rec.pointGone")));
          useBoardStore.getState().setPastIndex(null);
          return;
        }
        setShown(frame);
        record.showPast(frame);
      }),
    [record],
  );
  const feed = useMemo(() => record.activity(), [record]);
  useEffect(() => {
    void reader.start();
    feed.start();
    return () => {
      reader.stop();
      feed.stop();
      record.leavePast();
      useBoardStore.getState().setPastIndex(null);
    };
  }, [reader, feed, record]);
  const past = useBoardStore((state) => state.pastIndex);
  useEffect(() => {
    if (past === null) {
      reader.clearSeek();
      record.leavePast();
      setShown(null);
    } else {
      void reader.seek(past);
    }
  }, [past, reader, record]);
  const history = useTransitionSnapshot(reader.source);
  const activity = useTransitionSnapshot(feed.source);
  return (
    <>
      {past === null || props.surface.current === null ? null : createPortal(
        <PastBanner
          time={shown?.time ?? null}
          back={() => run({ command: "app.history.back", input: {} })}
          insets={props.insets}
          surface={props.surface}
        />,
        props.surface.current,
      )}
      <HistoryBody
        state={history}
        standings={activity.threads}
        selected={past}
        onSelect={(index) => run({ command: "app.history.view", input: { index } })}
      />
    </>
  );
}

/**
 * The props of the History view.
 */
type HistoryBodyProps = {
  readonly state: HistoryState;
  readonly standings?: ActivityState["threads"];
  readonly selected: number | null;
  readonly onSelect: (index: number) => void;
  readonly now?: number;
};

/**
 * The height of a change's point in the lane graph, the kit's 64, which its skeleton rows keep.
 */
const HISTORY_ROW_HEIGHT = 64;

/**
 * What the History view shows for a state of its reader: row skeletons at the graph's row height
 * while its first read is out, then the graph faded in over them (§4.11.4, #1716).
 */
export function HistoryBody(props: HistoryBodyProps): ReactNode {
  const loading = props.state.standing === "loading";
  return (
    <LoadingRegion
      busy={loading}
      region={translateCore("rec.history")}
      count={props.state.changes.length}
      rowHeight={HISTORY_ROW_HEIGHT}
    >
      {loading ? null : <HistoryContent {...props} />}
    </LoadingRegion>
  );
}

/**
 * The History view once its reader is in: its failure, its empty state, or the lane graph.
 */
function HistoryContent(props: HistoryBodyProps): ReactNode {
  const { state, standings, selected, now } = props;
  const translate = useTranslate();
  // Laid out once for each read of the timeline and each word on a thread, never while scrolling.
  const points = useMemo(
    () =>
      historyPoints(state.changes, {
        standings: standings ?? [],
        selected,
        earlier: state.earlier,
        ...(now === undefined ? {} : { now }),
      }),
    [state.changes, state.earlier, standings, selected, now],
  );
  if (state.standing === "failed") {
    return (
      <Nui.EmptyState
        icon="triangle-alert"
        title={translate("rec.hisFail")}
        description={state.problem ?? translateCore("rec.retrySent")}
      />
    );
  }
  if (state.changes.length === 0) {
    return <Nui.EmptyState icon="history" title={emptyHistory()} />;
  }
  return (
    <HistoryWindow
      points={points}
      label={translate("rec.boardHistory")}
      onSelect={(id) => {
        const index = indexOfPoint(id);
        if (index !== null) props.onSelect(index);
      }}
    />
  );
}

/**
 * The banner across the top of the canvas while a past moment is viewed: when it was, Back to
 * now, and Restore this version, which waits for the restore command (#454). It is centered in
 * the lane the open panels and the rail leave (bannerLane.ts, #1185), at most `BANNER_MAX_WIDTH`
 * wide, so it never covers the panel that switches back nor runs past a window edge; its
 * description drops under the title when the lane is narrow.
 */
export function PastBanner(
  props: {
    readonly time: number | null;
    readonly back: () => void;
    readonly insets?: CanvasInsets | null;
    readonly surface?: RefObject<HTMLElement | null>;
  },
): ReactNode {
  const translate = useTranslate();
  // The board's one banner lane places it, between the parts along the sides (§4.10.2).
  return (
    <BannerSlot name="past">
      <div className="min-w-0" data-past-banner="">
        <Nui.Banner
          placement="canvas"
          tone="info"
          icon="history"
          title={viewingWords(props.time)}
          description={translate("rec.lookNote")}
          actions={rowActions([
            { label: translate("rec.restore"), value: "restore", disabled: true },
            { label: translate("rec.backToNow"), value: "back" },
          ])}
          onAction={(value) => {
            if (value === "back") props.back();
          }}
        />
      </div>
    </BannerSlot>
  );
}
