/**
 * The board's side panel drawn (#453): Activity in both themes, an empty board, a thread decided
 * on another device, a writer with a hostile name, and a panel that is closed or whose board
 * unloaded. A log of 10,000 entries draws only a screenful, each row named with its place in the
 * whole list (#1446). History is the history plugin's view, tested in its package (ADR-0378).
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { ActivityBody, logRowHeight, logRowWords, sameLine } from "../src/boardPanel.tsx";
import { ACTIVITY_HELD, type ActivityState } from "../src/boardRecord.ts";
import { logRows } from "../src/activityView.ts";
import { PROTOTYPE_WORDS } from "#test-kit";
import { useBoardStore } from "../src/store/boardStore.ts";
import { BoardSidePanel } from "../src/boardPanel.tsx";
import { Bridge } from "../src/bridge.ts";
import { fakeCore } from "./fakeCore.ts";
import { changedBlocks } from "./changedBlocks.ts";

const NOON = Date.UTC(2026, 9, 15, 12, 0, 0);
const THEMES = ["light", "dark"] as const;

function activity(over: Partial<ActivityState> = {}): ActivityState {
  return {
    standing: "ready",
    problem: null,
    earlier: "none",
    threads: [{ thread: "t1", state: "open", stateAt: null }],
    entries: [{
      id: 1,
      board: "b",
      at: NOON,
      author: { kind: "agent", name: "Research agent" },
      thread: "t1",
      note: "added 12 notes",
      blocks: ["n1"],
      counts: changedBlocks(12),
    }],
    ...over,
  };
}

const NO_FEED = {
  decide: () => Promise.resolve(null),
  refresh: () => Promise.resolve(),
  readEarlier: () => Promise.resolve(),
};

Deno.test("activity panel: the log and an open thread with Accept and Discard, in both themes", () => {
  for (const theme of THEMES) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <ActivityBody
          state={activity()}
          feed={NO_FEED}
          controller={null}
          now={NOON}
        />
      </div>,
    );
    assertStringIncludes(html, "Research agent");
    assertStringIncludes(html, "added 12 notes");
    assertStringIncludes(html, "Waiting for you");
    assertStringIncludes(html, "Accept");
    assertStringIncludes(html, "Discard");
    assertStringIncludes(html, "Today");
  }
});

Deno.test("activity panel: a thread decided elsewhere shows where it stands and offers neither button", () => {
  const html = renderToStaticMarkup(
    <ActivityBody
      state={activity({
        threads: [{ thread: "t1", state: "discarded", stateAt: NOON }],
      })}
      feed={NO_FEED}
      controller={null}
      now={NOON}
    />,
  );
  assertStringIncludes(html, "Discarded");
  assert(!html.includes(">Accept<"));
  assert(!html.includes(">Discard<"));
});

Deno.test("activity panel: an empty board says so", () => {
  const html = renderToStaticMarkup(
    <ActivityBody
      state={activity({ entries: [], threads: [] })}
      feed={NO_FEED}
      controller={null}
    />,
  );
  assertStringIncludes(html, "Nothing has happened on this board yet.");
});

Deno.test("activity panel: a failed first read says why and offers Try again; loading says it is reading", () => {
  const failed = renderToStaticMarkup(
    <ActivityBody
      state={activity({
        standing: "failed",
        entries: [],
        problem: "The vault is closed",
      })}
      feed={NO_FEED}
      controller={null}
    />,
  );
  assertStringIncludes(failed, "Activity could not be read");
  assertStringIncludes(failed, "The vault is closed");
  assertStringIncludes(failed, "Try again");
  const loading = renderToStaticMarkup(
    <ActivityBody
      state={activity({ standing: "loading", entries: [] })}
      feed={NO_FEED}
      controller={null}
    />,
  );
  // A read in progress paints the region busy with its skeleton's box, never words or a spinner.
  assertStringIncludes(loading, 'aria-busy="true"');
  assertStringIncludes(loading, "data-region-skeleton");
});

Deno.test("activity panel: a writer with a hostile name is text, never markup", () => {
  const hostile = "<img src=x onerror=alert(1)>‮";
  const html = renderToStaticMarkup(
    <ActivityBody
      state={activity({
        entries: [{
          id: 1,
          board: "b",
          at: NOON,
          author: { kind: "agent", name: hostile },
          thread: "t1",
          note: "<script>alert(1)</script>",
          blocks: [],
          counts: changedBlocks(1),
        }],
      })}
      feed={NO_FEED}
      controller={null}
      now={NOON}
    />,
  );
  assert(!html.includes("<img src=x"));
  assert(!html.includes("<script>"));
  assert(!html.includes("‮"));
  assertStringIncludes(html, "&lt;script&gt;");
});

Deno.test("side panel: closed, or with the board gone, draws nothing", () => {
  const bridge = new Bridge(fakeCore().bindings);
  const props = {
    bridge,
    board: "b",
    insets: null,
    surface: { current: null },
    run: () => {},
  };
  useBoardStore.getState().reset();
  assertEquals(
    renderToStaticMarkup(
      <BoardSidePanel {...props} controller={null} vault="v" />,
    ),
    "",
  );
  useBoardStore.getState().setSidePanel("activity");
  // A panel open while the board unloads has no controller to draw over.
  assertEquals(
    renderToStaticMarkup(
      <BoardSidePanel {...props} controller={null} vault="v" />,
    ),
    "",
  );
  assertEquals(
    renderToStaticMarkup(
      <BoardSidePanel {...props} controller={null} vault={null} />,
    ),
    "",
  );
  useBoardStore.getState().reset();
  bridge.stop();
});

/**
 * `count` entries newest first, by four writers in turn, a minute and a half apart.
 */
function many(count: number, name = "Ada"): ActivityState["entries"] {
  return Array.from({ length: count }, (_, at) => ({
    id: count - at,
    board: "b",
    at: NOON - at * 90_000,
    author: {
      kind: at % 2 === 0 ? "person" as const : "agent" as const,
      name: `${name} ${at % 4}`,
    },
    thread: null,
    note: `change ${count - at}`,
    blocks: [`n${at}`],
    counts: changedBlocks(1),
  }));
}

/**
 * The log drawn for `entries`.
 */
function drawnLog(entries: ActivityState["entries"], earlier: ActivityState["earlier"] = "more") {
  return renderToStaticMarkup(
    <ActivityBody
      state={activity({ entries, threads: [], earlier })}
      feed={NO_FEED}
      controller={null}
      now={NOON}
    />,
  );
}

Deno.test("activity panel: 10,000 entries draw the newest screenful, each named with its place", () => {
  const entries = many(10_000);
  const html = drawnLog(entries);
  const drawn = (html.match(/role="listitem"/g) ?? []).length;
  assert(drawn > 0 && drawn <= 40, `a screenful, not ${drawn}`);
  const rows = logRows(entries, NOON).length;
  assertStringIncludes(html, `aria-setsize="${rows}"`);
  assertStringIncludes(html, `aria-posinset="${rows}"`, "the newest row is drawn, last");
  assertStringIncludes(html, "change 10000");
  assert(!html.includes("change 1<"), "the oldest is not drawn");
  assert(!html.includes('aria-posinset="1"'));
  // The rows scrolling draws are not news: the list is not live, its own status line is.
  assertStringIncludes(html, 'role="list"');
  assertStringIncludes(html, 'aria-live="off"');
});

Deno.test("activity panel: an empty log, one entry and entries past the panel's hold", () => {
  assertStringIncludes(drawnLog([]), "Nothing has happened on this board yet.");
  const one = drawnLog(many(1), "none");
  assertStringIncludes(one, 'aria-setsize="2"', "a day and its change");
  // More than the panel holds, as a hostile core might send, still draws a screenful.
  const over = drawnLog(many(ACTIVITY_HELD + 500), "capped");
  assert((over.match(/role="listitem"/g) ?? []).length <= 40);
  assertStringIncludes(over, "The panel keeps the latest 10,000.");
});

Deno.test("activity panel: earlier entries being read, not read and capped each say so", () => {
  assertStringIncludes(drawnLog(many(20), "reading"), "Reading earlier changes…");
  const failed = drawnLog(many(20), "failed");
  assertStringIncludes(failed, "Earlier changes could not be read.");
  assertStringIncludes(failed, "Try again");
  for (const quiet of ["more", "none"] as const) {
    const html = drawnLog(many(20), quiet);
    assert(!html.includes("data-activity-earlier"), quiet);
  }
});

Deno.test("activity panel: script-shaped and prototype names in a long log are only text", () => {
  for (const name of ["<script>alert(1)</script>", '<img src=x onerror="x">', ...PROTOTYPE_WORDS]) {
    const html = drawnLog(many(3_000, name));
    assert(!html.includes("<script>"), name);
    assert(!html.includes("<img"), name);
  }
});

Deno.test("activity panel: a row's height before it is measured, and what a new row says", () => {
  const rows = logRows(many(3), NOON, true);
  const day = rows.find((row) => row.kind === "day");
  const change = rows.find((row) => row.kind !== "day");
  assert(day !== undefined && change !== undefined);
  assertEquals(logRowHeight(day), 32);
  assertEquals(logRowHeight(change), 40);
  assertEquals(logRowWords(day), null);
  assertEquals(logRowWords(change), `${change.author.name} ${change.text}`);
});

Deno.test("activity panel: a new read of the log draws again only the lines it changed", () => {
  const before = logRows(many(6), NOON, true);
  const again = logRows(many(6), NOON, true);
  const controller = { selectAndShow: () => {} };
  const line = (row: (typeof before)[number] | undefined) => {
    assert(row !== undefined);
    return { row, controller };
  };
  // The same rows read again are the same lines, though they are new objects.
  before.forEach((row, at) => assert(sameLine(line(row), line(again[at]))));
  // Another controller, another key, or a divider's other words draws again.
  assert(!sameLine(line(before[1]), { row: line(again[1]).row, controller: null }));
  assert(!sameLine(line(before[1]), line(before[2])));
  const day = before.find((row) => row.kind === "day");
  const later = logRows(many(6), NOON + 2 * 86_400_000, true).find((row) => row.kind === "day");
  assert(day !== undefined && later !== undefined);
  assert(!sameLine(line(day), line(later)), "Today became a date");
  // A burst that gained a change is drawn again: its count and time moved on.
  const ada = { kind: "person" as const, name: "Ada" };
  const burst = (count: number) =>
    logRows(
      Array.from(
        { length: count },
        (_, at) => ({
          ...many(1)[0],
          id: count - at,
          author: ada,
          at: NOON - at * 1_000,
          blocks: ["b"],
          counts: changedBlocks(1),
          note: null,
          thread: null,
          board: "b",
        }),
      ),
      NOON,
      true,
    ).find((row) => row.kind === "burst");
  assert(!sameLine(line(burst(2)), line(burst(3))));
});
