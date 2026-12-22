/**
 * The page's side of the content window query (#1754, ADR-0437): a `ContentHost` folds windows and
 * patches into one state, drops a stale patch, says too deep for an embed past one level, and a new
 * subscription cancels the one before; the scroller keeps only the windows in view and one ahead in
 * the scroll direction, and a jump or a change of direction closes what is in flight.
 */
import { assert, assertEquals } from "@std/assert";
import {
  CONTENT_WINDOW_MESSAGE,
  type ContentHostState,
  type ContentWindowMessage,
  type ContentWindowOpen,
  type ContentWindowRequest,
  ContentWindowScroller,
  createContentHost,
  foldWindowMessage,
} from "../module.ts";
import { check } from "@notorious/validation";

/**
 * A transport that records each open and close, and lets a test answer an open.
 */
function transport() {
  // Each open is kept with its listener, so a test can answer it later, or see it closed.
  const opened: {
    request: ContentWindowRequest;
    listener: (message: ContentWindowMessage) => void;
    closed: boolean;
  }[] = [];
  const open: ContentWindowOpen = (request, listener) => {
    const entry = { request, listener, closed: false };
    opened.push(entry);
    return () => {
      entry.closed = true;
    };
  };
  const answer = (index: number, total: number) => {
    const entry = opened[index];
    if (entry === undefined) throw new TypeError("no such open");
    const rows = Array.from({ length: entry.request.count }, (_, at) => ({
      id: `r${entry.request.start + at}`,
      values: [entry.request.start + at],
    }));
    entry.listener({
      kind: "window",
      window: { sequence: 1, start: entry.request.start, total, fields: ["n"], rows },
    });
  };
  return { open, opened, answer, live: () => opened.filter((entry) => !entry.closed) };
}

const WINDOW: ContentWindowMessage = {
  kind: "window",
  window: {
    sequence: 2,
    start: 0,
    total: 2,
    fields: ["n"],
    rows: [{ id: "a", values: [1] }, { id: "b", values: [2] }],
  },
};

Deno.test("content host: a patch of the window's sequence lands, a stale one is dropped", () => {
  const ready = foldWindowMessage({ status: "waiting" }, WINDOW);
  const patched = foldWindowMessage(ready, {
    kind: "patch",
    sequence: 2,
    total: 2,
    rows: [{ index: 1, row: { id: "b", values: [20] } }, {
      index: 9,
      row: { id: "z", values: [0] },
    }],
  });
  assert(patched.status === "ready");
  assertEquals(patched.window.rows[1]?.values, [20]);
  assertEquals(patched.window.rows.length, 2);
  const stale = foldWindowMessage(ready, { kind: "patch", sequence: 1, total: 9, rows: [] });
  assertEquals(stale, ready);
  assertEquals(
    foldWindowMessage({ status: "waiting" }, { kind: "patch", sequence: 2, total: 0, rows: [] }),
    {
      status: "waiting",
    },
  );
});

Deno.test("content host: too deep draws the skeleton state, other refusals say why, closed ends it", () => {
  assertEquals(foldWindowMessage({ status: "waiting" }, { kind: "refused", reason: "too_deep" }), {
    status: "tooDeep",
  });
  assertEquals(
    foldWindowMessage({ status: "waiting" }, { kind: "refused", reason: "unknown_field" }),
    {
      status: "refused",
      reason: "unknown_field",
    },
  );
  assertEquals(
    foldWindowMessage(foldWindowMessage({ status: "waiting" }, WINDOW), { kind: "closed" }),
    {
      status: "closed",
    },
  );
});

Deno.test("content host: a new subscription cancels the one before, and its late answers are dropped", () => {
  const wire = transport();
  const host = createContentHost(wire.open);
  const states: ContentHostState[] = [];
  host.subscribe({ start: 0, count: 2, fields: ["n"] }, (state) => states.push(state));
  host.subscribe({ start: 50, count: 2, fields: ["n"] }, (state) => states.push(state));
  assertEquals(wire.opened[0]?.closed, true);
  wire.answer(0, 100);
  assertEquals(states, []);
  wire.answer(1, 100);
  assertEquals(host.state.status, "ready");
  host.close();
  assertEquals(host.state, { status: "closed" });
  assertEquals(wire.live().length, 0);
});

Deno.test("content scroller: only the windows in view and one ahead are open", () => {
  const wire = transport();
  const scroller = new ContentWindowScroller(wire.open, { fields: ["n"] }, {
    windowSize: 100,
    overscan: 8,
  });
  scroller.show(0, 30);
  assertEquals(scroller.windows, [0, 100]);
  wire.answer(0, 50_000);
  assertEquals(scroller.total, 50_000);
  assertEquals(scroller.row(5)?.id, "r5");
  assertEquals(scroller.row(150), undefined);
  // Scrolling down past the first window keeps the one in view and prefetches the next.
  scroller.show(120, 30);
  assertEquals(scroller.windows, [100, 200]);
  assertEquals(wire.live().length, 2);
});

Deno.test("content scroller: a change of direction or a jump closes what is in flight", () => {
  const wire = transport();
  const scroller = new ContentWindowScroller(wire.open, { fields: ["n"] }, {
    windowSize: 100,
    overscan: 8,
  });
  scroller.show(500, 30);
  scroller.show(520, 30);
  assertEquals(scroller.windows, [500, 600]);
  // Scrolling back up: the window ahead below is closed, the one above prefetched.
  scroller.show(495, 30);
  assertEquals(scroller.windows, [300, 400, 500]);
  const before = wire.opened.length;
  scroller.show(40_000, 30);
  assertEquals(scroller.windows, [39_900, 40_000, 40_100]);
  assert(wire.opened.slice(0, before).every((entry) => entry.closed));
  assertEquals(scroller.inFlight, 3);
  scroller.dispose();
  assertEquals(wire.live().length, 0);
});

Deno.test("content scroller: no window opens past the rows the view holds", () => {
  const wire = transport();
  const scroller = new ContentWindowScroller(wire.open, { fields: ["n"] }, {
    windowSize: 100,
    overscan: 8,
  });
  scroller.show(0, 30);
  wire.answer(0, 120);
  scroller.show(90, 30);
  assertEquals(scroller.windows, [0, 100]);
  // Hostile sizes are bounded: no window of more rows than a request may ask for.
  const wide = new ContentWindowScroller(wire.open, { fields: ["n"] }, {
    windowSize: 1e9,
    overscan: -5,
  });
  wide.show(Number.NaN, 10);
  assert(wire.opened.at(-1)?.request.count === 500);
});

Deno.test("content window message: what crosses a thread is read strictly", () => {
  assert(check(CONTENT_WINDOW_MESSAGE, WINDOW).ok);
  const hostile: readonly unknown[] = [
    { kind: "window", window: { ...WINDOW.kind === "window" ? WINDOW.window : {}, rows: "x" } },
    { kind: "patch", sequence: 1, total: 1, rows: [{ index: -1, row: { id: "a", values: [] } }] },
    { kind: "refused", reason: "because" },
    { kind: "closed", extra: true },
    { kind: "constructor" },
  ];
  for (const each of hostile) assert(!check(CONTENT_WINDOW_MESSAGE, each).ok, JSON.stringify(each));
});

Deno.test("content window message: columns are read strictly, with their bounds", () => {
  const window = WINDOW.kind === "window" ? WINDOW.window : null;
  const withColumns = (columns: unknown) => ({ kind: "window", window: { ...window, columns } });
  const column = { id: "n", name: "Count", type: "number", width: 120 };
  // Columns of the right form read, with or without choices and a width.
  assert(check(CONTENT_WINDOW_MESSAGE, withColumns([column])).ok);
  assert(
    check(
      CONTENT_WINDOW_MESSAGE,
      withColumns([{ ...column, type: "choice", choices: [{ id: "a", name: "A", color: "red" }] }]),
    ).ok,
  );
  assert(check(CONTENT_WINDOW_MESSAGE, withColumns([{ ...column, width: null }])).ok);
  const hostile: readonly unknown[] = [
    "columns",
    [{ ...column, id: "__proto__" }],
    [{ ...column, id: "a b" }],
    [{ ...column, name: "x".repeat(201) }],
    [{ ...column, width: -1 }],
    [{ ...column, width: Number.NaN }],
    [{ ...column, extra: 1 }],
    [{ ...column, choices: Array.from({ length: 51 }, (_, at) => ({ id: `c${at}`, name: "c" })) }],
    Array.from({ length: 101 }, (_, at) => ({ ...column, id: `c${at}` })),
  ];
  for (const each of hostile) {
    assert(!check(CONTENT_WINDOW_MESSAGE, withColumns(each)).ok, JSON.stringify(each));
  }
});

Deno.test("content host: a window's columns reach the view with the window, and a patch keeps them", () => {
  const columns = [{ id: "n", name: "Count", type: "number", width: null }];
  const base = WINDOW.kind === "window" ? WINDOW.window : null;
  if (base === null) throw new TypeError("the fixture is a window");
  const ready = foldWindowMessage({ status: "waiting" }, {
    kind: "window",
    window: { ...base, columns },
  });
  const patched = foldWindowMessage(ready, {
    kind: "patch",
    sequence: 2,
    total: 2,
    rows: [{ index: 0, row: { id: "a", values: [9] } }],
  });
  assertEquals(patched.status === "ready" ? patched.window.columns : null, columns);
});

Deno.test("content scroller: its shape is the first window that arrived, and a refused window is its failure", () => {
  const wire = transport();
  const scroller = new ContentWindowScroller(wire.open, { fields: ["n"] }, { windowSize: 10 });
  scroller.show(0, 5);
  assertEquals(scroller.shape, null);
  assertEquals(scroller.failure, null);
  // The window ahead arrives first: it is the shape until the first window does.
  wire.answer(1, 100);
  assertEquals(scroller.shape?.start, 10);
  wire.answer(0, 100);
  assertEquals(scroller.shape?.start, 0);
  wire.opened[1]?.listener({ kind: "refused", reason: "unknown_field" });
  assertEquals(scroller.failure, { status: "refused", reason: "unknown_field" });
  wire.opened[1]?.listener({ kind: "closed" });
  assertEquals(scroller.failure?.status, "closed");
  scroller.dispose();
  assertEquals(scroller.shape, null);
  assertEquals(scroller.failure, null);
});
