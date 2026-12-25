/**
 * The History view of the board's side panel drawn (#453, ADR-0378): the lane graph in both
 * themes, an empty board, a failed read and a read in progress, hundreds of points drawn a
 * screenful at a time (#1446), a writer with a hostile name, and the banner while a moment is
 * viewed, in a lane inside the canvas edges (#1185).
 */
import { escaped } from "#plugin-words";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import type { HistoryState } from "@notorious/app/plugin";
import { HistoryBody, PastBanner } from "../src/historyPanel.tsx";
import { historyPoints, viewingWords } from "../src/historyView.ts";
import { changedBlocks } from "./changedBlocks.ts";

const NOON = Date.UTC(2026, 9, 15, 12, 0, 0);
const THEMES = ["light", "dark"] as const;

function history(over: Partial<HistoryState> = {}): HistoryState {
  return {
    standing: "ready",
    total: 2,
    earlier: 0,
    problem: null,
    changes: [
      {
        index: 0,
        time: NOON - 1_000,
        author: { kind: "person", name: "Ada" },
        note: null,
        thread: null,
        counts: changedBlocks(1),
      },
      {
        index: 1,
        time: NOON,
        author: { kind: "agent", name: "Research agent" },
        note: "added 12 notes",
        thread: "t1",
        counts: changedBlocks(12),
      },
    ],
    ...over,
  };
}

Deno.test("history panel: the lane graph names each point, in both themes", () => {
  for (const theme of THEMES) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <HistoryBody
          state={history()}
          selected={1}
          onSelect={() => {}}
          now={NOON}
        />
      </div>,
    );
    assertStringIncludes(html, 'role="listbox"');
    assertStringIncludes(html, "Research agent");
    assertStringIncludes(html, "added 12 notes");
    assertStringIncludes(html, 'aria-selected="true"');
  }
});

Deno.test("history panel: an empty board, a failed read and a read in progress", () => {
  assertStringIncludes(
    renderToStaticMarkup(
      <HistoryBody
        state={history({ changes: [], total: 0 })}
        selected={null}
        onSelect={() => {}}
      />,
    ),
    "This board has no changes yet.",
  );
  assertStringIncludes(
    renderToStaticMarkup(
      <HistoryBody
        state={history({ standing: "failed", problem: "No history" })}
        selected={null}
        onSelect={() => {}}
      />,
    ),
    "No history",
  );
  // A read in progress paints the region busy with its skeleton's box, never words or a spinner.
  const loading = renderToStaticMarkup(
    <HistoryBody
      state={history({ standing: "loading" })}
      selected={null}
      onSelect={() => {}}
    />,
  );
  assertStringIncludes(loading, 'aria-busy="true"');
  assertStringIncludes(loading, "data-region-skeleton");
});

Deno.test("history panel: hundreds of points draw a screenful, each named with its place", () => {
  const changes = Array.from({ length: 800 }, (_, index) => ({
    index,
    time: NOON - (800 - index) * 60_000,
    author: { kind: "person" as const, name: "Ada" },
    note: null,
    thread: null,
    counts: changedBlocks(1),
  }));
  const state = history({ changes, total: 1_300, earlier: 500 });
  const html = renderToStaticMarkup(
    <HistoryBody state={state} selected={null} onSelect={() => {}} now={NOON} />,
  );
  const options = (html.match(/role="option"/g) ?? []).length;
  assert(options > 0 && options <= 40, `a screenful, not ${options}`);
  const points = historyPoints(changes, { earlier: 500, now: NOON });
  assertStringIncludes(html, `data-points="${points.length}"`);
  // The line counting what is left out is the last point, drawn once scrolled to the end.
  assertStringIncludes(points.at(-1)?.text ?? "", "earlier changes are not shown");
  assert(!html.includes("earlier changes are not shown"));
});

Deno.test("history panel: a writer with a hostile name draws as text on the graph", () => {
  const html = renderToStaticMarkup(
    <HistoryBody
      state={history({
        changes: [{
          index: 0,
          time: NOON,
          author: { kind: "agent", name: "<b onmouseover=x>constructor</b>" },
          note: "__proto__",
          thread: null,
          counts: changedBlocks(1),
        }],
      })}
      selected={null}
      onSelect={() => {}}
      now={NOON}
    />,
  );
  assert(!html.includes("<b onmouseover"));
  assertStringIncludes(html, "__proto__");
});

Deno.test("past banner: says when, offers Back to now, and Restore waits for its command", () => {
  for (const theme of THEMES) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <PastBanner time={Date.UTC(2026, 9, 4, 14, 32)} back={() => {}} />
      </div>,
    );
    assertStringIncludes(
      html,
      viewingWords(Date.UTC(2026, 9, 4, 14, 32)).split(",")[0] ?? "",
    );
    assertStringIncludes(html, "read only");
    assertStringIncludes(html, "Back to now");
    assertStringIncludes(html, "Restore this version");
    assertStringIncludes(html, "disabled");
  }
});

Deno.test("past banner: its note says Restore isn't available exactly while the button is dimmed", () => {
  const html = renderToStaticMarkup(<PastBanner time={null} back={() => {}} />);
  const [button = ""] = /<button\b(?:(?!<\/button>).)*Restore this version/s.exec(html) ?? [];
  assert(button !== "", "the banner draws Restore this version");
  const dimmed = /^<button\b[^>]*\bdisabled/.test(button);
  assertEquals(html.includes(escaped("Restore isn't available yet")), dimmed);
});

Deno.test("past banner: in the board's one banner lane, never placed by itself (#1185, #1714)", () => {
  for (const props of [{}, { insets: null, surface: { current: null } }, { insets: null }]) {
    const html = renderToStaticMarkup(<PastBanner time={null} back={() => {}} {...props} />);
    // The lane (BannerLaneHost) places it between the parts along the sides, at most 640 wide.
    assertStringIncludes(html, 'data-banner-slot="past"');
    assertStringIncludes(html, "min-w-0");
    assert(!html.includes("inset-x-0"));
    assert(!html.includes("top:"), "no offset of its own");
  }
});
