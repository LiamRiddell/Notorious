/// <reference lib="dom" />
/**
 * @module
 * The board's side panel on its own (#453): the app's own Activity and History bodies inside the
 * kit's SidePanel at the right of an empty board area, in one state each (a thread waiting for a
 * decision, one decided on another device, an empty board, hundreds of points, a writer with a
 * hostile name, the banner over a past moment, beside the panel). Every press goes through the
 * same commands the panel runs and is recorded in RECORD_PANEL_CALLS for the plays to read. The
 * History bodies and the banner are the history plugin's (`@notorious/plugin-history`). The story
 * exports `PastBanner` for the language stories, which import only the harness.
 */
import { type ReactNode, useMemo, useRef } from "react";
import { CanvasInsets } from "../../packages/app/src/canvasInsets.ts";
import { BannerLaneHost } from "../../packages/app/src/bannerSlot.tsx";
import { useCanvasInset } from "../../packages/app/src/canvasInsetHook.ts";
import { ActivityBody, PanelShell } from "../../packages/app/src/boardPanel.tsx";
// The History view is the history plugin's (ADR-0378).
import { HistoryBody, PastBanner } from "../../packages/plugin-history/src/historyPanel.tsx";
import type { ActivityState, HistoryState } from "../../packages/app/src/boardRecord.ts";
import type { PageCall } from "../../packages/app/src/toolSlots.ts";
import {
  ActivityOverBoardStory,
  LONG_LOG,
  LongActivity,
  storyCounts,
} from "./activityLogStory.tsx";

/**
 * The states the story draws.
 */
export type RecordPanelState =
  | "activity"
  | "activity-decided"
  | "activity-empty"
  | "activity-hostile"
  | "activity-long"
  | "activity-paged"
  | "activity-over-board"
  | "history"
  | "history-empty"
  | "history-many"
  | "history-hostile"
  | "history-viewing";

/**
 * The story's arguments.
 */
export interface RecordPanelArgs {
  readonly state: RecordPanelState;
}

/**
 * Every command and decision the panel ran, oldest first, as text.
 */
export const RECORD_PANEL_CALLS: string[] = [];

const NOW = Date.UTC(2026, 9, 15, 12, 0, 0);
const HOSTILE = "<img src=x onerror=alert(1)>‮constructor";

/**
 * The log of a board an agent worked on.
 */
function activityState(over: Partial<ActivityState> = {}): ActivityState {
  const research = { kind: "agent", name: "Research agent" } as const;
  const ada = { kind: "person", name: "Ada" } as const;
  return {
    standing: "ready",
    problem: null,
    earlier: "none",
    threads: [{ thread: "t1", state: "open", stateAt: null }],
    entries: [
      {
        id: 4,
        board: "b",
        at: NOW,
        author: ada,
        thread: null,
        note: "renamed the frame",
        blocks: ["f1"],
        counts: storyCounts({ changed: 1 }),
      },
      {
        id: 3,
        board: "b",
        at: NOW - 60_000,
        author: research,
        thread: "t1",
        note: null,
        blocks: ["n3"],
        counts: storyCounts({ changed: 12 }),
      },
      {
        id: 2,
        board: "b",
        at: NOW - 90_000,
        author: research,
        thread: "t1",
        note: null,
        blocks: ["n2"],
        counts: storyCounts({ changed: 28 }),
      },
      {
        id: 1,
        board: "b",
        at: NOW - 86_400_000,
        author: ada,
        thread: null,
        note: "added a sticky",
        blocks: ["s1"],
        counts: storyCounts({ changed: 1 }),
      },
    ],
    ...over,
  };
}

/**
 * The timeline of a board a person and an agent changed.
 */
function historyState(over: Partial<HistoryState> = {}): HistoryState {
  const research = { kind: "agent", name: "Research agent" } as const;
  const ada = { kind: "person", name: "Ada" } as const;
  return {
    standing: "ready",
    total: 4,
    earlier: 0,
    problem: null,
    changes: [
      {
        index: 0,
        time: NOW - 86_400_000,
        author: ada,
        note: "added a sticky",
        thread: null,
        counts: storyCounts({ changed: 1 }),
        // Signed on another device: the row says which (ADR-0404 §4).
        device: "Ada's phone",
        thisDevice: false,
      },
      {
        index: 1,
        time: NOW - 90_000,
        author: research,
        note: "added 12 notes",
        thread: "t1",
        counts: storyCounts({ changed: 12 }),
        // Signed on another device, which was given no name.
        device: null,
        thisDevice: false,
      },
      {
        index: 2,
        time: NOW - 60_000,
        author: research,
        note: "moved 28 blocks",
        thread: "t1",
        counts: storyCounts({ changed: 28 }),
      },
      {
        index: 3,
        time: NOW,
        author: ada,
        note: "renamed the frame",
        thread: null,
        counts: storyCounts({ changed: 1 }),
        device: "Ada's laptop",
        thisDevice: true,
      },
    ],
    ...over,
  };
}

/**
 * Hundreds of changes by a person, one a minute.
 */
function manyChanges(): HistoryState["changes"] {
  return Array.from({ length: 800 }, (_, index) => ({
    index,
    time: NOW - (800 - index) * 60_000,
    author: { kind: "person" as const, name: "Ada" },
    note: null,
    thread: null,
    counts: storyCounts({ changed: 1 }),
  }));
}

/**
 * Records a command as the panel would run it.
 */
function record(call: PageCall): void {
  RECORD_PANEL_CALLS.push(
    `${call.command} ${JSON.stringify(call.input ?? {})}`,
  );
}

/**
 * The state's body.
 */
function Body(props: { readonly state: RecordPanelState }): ReactNode {
  const feed = {
    decide: (thread: string, verb: "accept" | "discard") => {
      RECORD_PANEL_CALLS.push(`${verb} ${thread}`);
      return Promise.resolve(null);
    },
    refresh: () => Promise.resolve(),
    readEarlier: () => Promise.resolve(),
  };
  const select = (index: number) => record({ command: "app.history.view", input: { index } });
  switch (props.state) {
    case "activity":
      return (
        <ActivityBody
          state={activityState()}
          feed={feed}
          controller={null}
          now={NOW}
        />
      );
    case "activity-decided":
      return (
        <ActivityBody
          state={activityState({
            threads: [{ thread: "t1", state: "discarded", stateAt: NOW }],
          })}
          feed={feed}
          controller={null}
          now={NOW}
        />
      );
    case "activity-empty":
      return (
        <ActivityBody
          state={activityState({ entries: [], threads: [] })}
          feed={feed}
          controller={null}
        />
      );
    case "activity-hostile":
      return (
        <ActivityBody
          state={activityState({
            entries: [{
              id: 1,
              board: "b",
              at: NOW,
              author: { kind: "agent", name: HOSTILE },
              thread: "t1",
              note: "<script>alert(1)</script>",
              blocks: [],
              counts: storyCounts({ changed: 3 }),
            }],
          })}
          feed={feed}
          controller={null}
          now={NOW}
        />
      );
    case "activity-long":
      return <LongActivity held={LONG_LOG} earlier={0} />;
    case "activity-paged":
      return <LongActivity held={500} earlier={500} />;
    case "activity-over-board":
      return null;
    case "history":
      return (
        <HistoryBody
          state={historyState()}
          selected={null}
          onSelect={select}
          now={NOW}
        />
      );
    case "history-viewing":
      return (
        <HistoryBody
          state={historyState()}
          selected={1}
          onSelect={select}
          now={NOW}
        />
      );
    case "history-empty":
      return (
        <HistoryBody
          state={historyState({ changes: [], total: 0 })}
          selected={null}
          onSelect={select}
        />
      );
    case "history-many":
      return (
        <HistoryBody
          state={historyState({
            changes: manyChanges(),
            total: 1_300,
            earlier: 500,
          })}
          selected={null}
          onSelect={select}
          now={NOW}
        />
      );
    case "history-hostile":
      return (
        <HistoryBody
          state={historyState({
            changes: [{
              index: 0,
              time: NOW,
              author: { kind: "agent", name: HOSTILE },
              note: "__proto__",
              thread: null,
              counts: storyCounts({ changed: 1 }),
            }],
          })}
          selected={null}
          onSelect={select}
          now={NOW}
        />
      );
  }
}

/**
 * The panel in one state, over an empty board area, or the long log over the 10,000 block board.
 */
export function RecordPanelStory(args: RecordPanelArgs): ReactNode {
  return args.state === "activity-over-board"
    ? <ActivityOverBoardStory />
    : <PanelOverArea {...args} />;
}

/**
 * The panel in one state, over an empty board area.
 */
function PanelOverArea(args: RecordPanelArgs): ReactNode {
  useMemo(() => {
    RECORD_PANEL_CALLS.length = 0;
  }, []);
  const view = args.state.startsWith("activity") ? "activity" : "history";
  // The panel registers its rectangle as the board's does, so the banner keeps beside it.
  const insets = useMemo(() => new CanvasInsets(), []);
  const surface = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useCanvasInset(insets, "side-panel", "right", panel, surface);
  return (
    <div
      ref={surface}
      className="relative h-screen w-full overflow-hidden"
      style={{ background: "var(--canvas)" }}
      data-record-panel-story=""
    >
      <BannerLaneHost insets={insets} surface={surface} />
      {args.state !== "history-viewing" ? null : (
        <PastBanner
          time={NOW - 90_000}
          back={() => record({ command: "app.history.back", input: {} })}
          insets={insets}
          surface={surface}
        />
      )}
      <div
        ref={panel}
        className="absolute top-2 end-2 bottom-2 flex"
        data-board-side-panel={view}
      >
        <PanelShell view={view} run={record}>
          <Body state={args.state} />
        </PanelShell>
      </div>
    </div>
  );
}

export { PastBanner };
