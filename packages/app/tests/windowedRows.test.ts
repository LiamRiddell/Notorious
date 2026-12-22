/**
 * @module
 * A pointed table's first rows through its content host (#1670): a load asks for the first window
 * only, resolves with the live host once it arrives, and later patches reach it; a block that
 * scrolls away closes its host, and so does content the holder lets go. Hostile: a refusal, a
 * host closed early, content embedded too deep, a block with no transport, a load aborted before
 * it starts, and a transport that answers twice.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { PointedContent } from "@notorious/canvas";
import type {
  ContentHostState,
  ContentWindowMessage,
  ContentWindowOpen,
  ContentWindowRequest,
} from "@notorious/plugins";
import { CanceledError, InvalidOperationError } from "@notorious/validation/errors";
import {
  FIRST_WINDOW_ROWS,
  releaseWindowedRows,
  windowedRowsLoad,
} from "../src/blocks/shared/windowedRows.ts";

/**
 * A transport the test answers: each open is recorded with its request, listener and whether it
 * was closed.
 */
function transport() {
  const opened: {
    request: ContentWindowRequest;
    tell: (message: ContentWindowMessage) => void;
    closed: boolean;
  }[] = [];
  const open: ContentWindowOpen = (request, listener) => {
    const entry = { request, tell: listener, closed: false };
    opened.push(entry);
    return () => {
      entry.closed = true;
    };
  };
  return { open, opened };
}

/**
 * A first window of `rows` rows.
 */
function windowOf(rows: number, sequence = 1): ContentWindowMessage {
  return {
    kind: "window",
    window: {
      sequence,
      start: 0,
      total: 50_000,
      fields: ["name"],
      rows: Array.from({ length: rows }, (_value, at) => ({ id: `r${at}`, values: [`row ${at}`] })),
    },
  };
}

const VIEW = { fields: ["name"] };

Deno.test("windowed rows: a load asks for the first window and resolves with the live host", async () => {
  const { open, opened } = transport();
  const load = windowedRowsLoad({ openFor: () => open, viewOf: () => VIEW });
  const loading = load({ id: "t", signal: new AbortController().signal });
  assertEquals(opened[0]?.request, { fields: ["name"], start: 0, count: FIRST_WINDOW_ROWS });
  opened[0]?.tell(windowOf(60));
  const host = await loading;
  assert(host.state.status === "ready" && host.state.window.rows.length === 60);
  // A later patch reaches the host the block holds.
  opened[0]?.tell({
    kind: "patch",
    sequence: 1,
    total: 50_001,
    rows: [{ index: 0, row: { id: "r0", values: ["new"] } }],
  });
  assert(host.state.status === "ready" && host.state.window.rows[0]?.values[0] === "new");
});

Deno.test("windowed rows: a block that scrolls away closes its host, before or after it loads", async () => {
  const { open, opened } = transport();
  const load = windowedRowsLoad({ openFor: () => open, viewOf: () => VIEW });
  const early = new AbortController();
  const pending = load({ id: "a", signal: early.signal });
  early.abort();
  assertEquals(opened[0]?.closed, true);
  opened[0]?.tell(windowOf(5));
  const late = new AbortController();
  const loading = load({ id: "b", signal: late.signal });
  const second = opened[1];
  second?.tell(windowOf(5));
  await loading;
  late.abort();
  assertEquals(opened[1]?.closed, true);
  // The first never resolves once its host is closed; it is left to the scheduler's cancel.
  void pending;
});

Deno.test("windowed rows: refused, too deep or closed early fail as unreadable", async () => {
  for (
    const message of [
      { kind: "refused", reason: "unknown_field" },
      { kind: "refused", reason: "too_deep" },
      { kind: "closed" },
    ] as const
  ) {
    const { open, opened } = transport();
    const load = windowedRowsLoad({ openFor: () => open, viewOf: () => VIEW });
    const loading = load({ id: "t", signal: new AbortController().signal });
    opened[0]?.tell(message);
    const error = await assertRejects(() => loading, InvalidOperationError);
    assertEquals(error.code, "content.unreadable");
    assertEquals(opened[0]?.closed, true);
  }
});

Deno.test("windowed rows: no transport, or aborted before it starts, never opens a host", async () => {
  const { open, opened } = transport();
  const none = windowedRowsLoad({ openFor: () => null, viewOf: () => VIEW });
  await assertRejects(
    () => none({ id: "t", signal: new AbortController().signal }),
    InvalidOperationError,
  );
  const aborted = new AbortController();
  aborted.abort();
  const load = windowedRowsLoad({ openFor: () => open, viewOf: () => VIEW });
  await assertRejects(() => load({ id: "t", signal: aborted.signal }), CanceledError);
  assert(opened.every((entry) => entry.closed));
});

Deno.test("windowed rows: a transport that answers twice resolves once", async () => {
  const { open, opened } = transport();
  const load = windowedRowsLoad({ openFor: () => open, viewOf: () => VIEW });
  const loading = load({ id: "t", signal: new AbortController().signal });
  opened[0]?.tell(windowOf(3));
  opened[0]?.tell({ kind: "refused", reason: "bad_request" });
  const host = await loading;
  assert(host.state.status === "refused", "the host still folds later messages");
});

Deno.test("windowed rows: content the holder lets go closes its host", async () => {
  const { open, opened } = transport();
  const content = new PointedContent({
    timers: { after: () => () => {} },
    load: windowedRowsLoad({ openFor: () => open, viewOf: () => VIEW }),
    release: releaseWindowedRows,
  });
  const block = {
    id: "t",
    x: 0,
    y: 0,
    w: 320,
    h: 240,
    selected: false,
    editing: false,
    pinned: false,
  };
  content.frame({ x: 0, y: 0, w: 1000, h: 1000 }, 1, 1, [block]);
  opened[0]?.tell(windowOf(10));
  for (let turn = 0; turn < 6; turn++) await Promise.resolve();
  assertEquals(content.state("t").kind, "loaded");
  // The block leaves the board: its content is let go and its host closed.
  content.frame({ x: 0, y: 0, w: 1000, h: 1000 }, 1, 2, []);
  assertEquals(opened[0]?.closed, true);
  content.dispose();
});

Deno.test("windowed rows: a block's listeners hear each patch after the first window", async () => {
  const { open, opened } = transport();
  const load = windowedRowsLoad({ openFor: () => open, viewOf: () => VIEW });
  const loading = load({ id: "t", signal: new AbortController().signal });
  opened[0]?.tell(windowOf(2));
  const rows = await loading;
  let heard = 0;
  const stop = rows.onChange(() => heard++);
  opened[0]?.tell({ kind: "patch", sequence: 1, total: 2, rows: [] });
  stop();
  opened[0]?.tell({ kind: "patch", sequence: 1, total: 3, rows: [] });
  assertEquals(heard, 1);
  rows.close();
  assertEquals(opened[0]?.closed, true);
});

Deno.test("windowed rows: content newer than this build, or not synced yet, fails with its own code", async () => {
  const cases = [
    ["update_required", "content.update-required"],
    ["arriving", "content.arriving"],
    ["trashed", "content.trashed"],
    ["plugin_off", "content.plugin-off"],
    ["unreleased", "content.unreleased"],
    ["newer", "content.newer"],
  ] as const;
  for (const [reason, code] of cases) {
    const { open, opened } = transport();
    const load = windowedRowsLoad({ openFor: () => open, viewOf: () => VIEW });
    const loading = load({ id: "t", signal: new AbortController().signal });
    opened[0]?.tell({ kind: "refused", reason });
    const error = await assertRejects(() => loading, InvalidOperationError);
    assertEquals(error.code, code);
    assertEquals(opened[0]?.closed, true);
  }
});

/**
 * How many rows the span shows now.
 */
function shownCount(rows: { readonly state: ContentHostState }): number {
  return rows.state.status === "ready" ? rows.state.window.rows.length : -1;
}

/**
 * A window of `rows` rows from row `start`.
 */
function windowAt(start: number, rows: number, total = 500): ContentWindowMessage {
  return {
    kind: "window",
    window: {
      sequence: 1,
      start,
      total,
      fields: ["name"],
      rows: Array.from({ length: rows }, (_value, at) => ({
        id: `r${start + at}`,
        values: [`row ${start + at}`],
      })),
    },
  };
}

Deno.test("windowed rows: scrolling moves the span, opens the windows it falls in and closes the rest", async () => {
  const { open, opened } = transport();
  const load = windowedRowsLoad({ openFor: () => open, viewOf: () => VIEW });
  const loading = load({ id: "t", signal: new AbortController().signal });
  opened[0]?.tell(windowAt(0, 60));
  const rows = await loading;
  rows.show(10);
  assertEquals(shownCount(rows), 10);
  assertEquals([rows.first, rows.total, rows.visible], [0, 500, 10]);
  // A jump to row 300 asks for window 5 (rows 300 to 359) and lets go of the first two.
  rows.scrollTo(300);
  assertEquals(rows.first, 300);
  assertEquals(shownCount(rows), 0, "not here yet");
  const wanted = opened.filter((entry) => !entry.closed).map((entry) => entry.request.start);
  assert(wanted.includes(300) && !wanted.includes(0), wanted.join());
  opened.find((entry) => entry.request.start === 300)?.tell(windowAt(300, 60));
  assert(rows.state.status === "ready");
  assertEquals(rows.state.window.start, 300);
  assertEquals(rows.state.window.rows[0]?.id, "r300");
  rows.close();
  assert(opened.every((entry) => entry.closed));
});

Deno.test("windowed rows: the span stays inside the rows there are, and a torn number never moves it", async () => {
  const { open, opened } = transport();
  const load = windowedRowsLoad({ openFor: () => open, viewOf: () => VIEW });
  const loading = load({ id: "t", signal: new AbortController().signal });
  opened[0]?.tell(windowAt(0, 60));
  const rows = await loading;
  rows.show(10);
  rows.scrollTo(10_000);
  assertEquals(rows.first, 490);
  rows.scrollTo(-5);
  assertEquals(rows.first, 0);
  for (const torn of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    rows.scrollTo(torn);
    assertEquals(rows.first, 0);
    rows.show(torn);
    assert(rows.visible >= 1 && rows.visible <= 500);
  }
  rows.show(0);
  assertEquals(rows.visible, 1);
  rows.show(9_999);
  assertEquals(rows.visible, 500);
  rows.close();
});

Deno.test("windowed rows: the state is one object until something changes, and a window refused later says so", async () => {
  const { open, opened } = transport();
  const load = windowedRowsLoad({ openFor: () => open, viewOf: () => VIEW });
  const loading = load({ id: "t", signal: new AbortController().signal });
  opened[0]?.tell(windowAt(0, 60));
  const rows = await loading;
  assert(rows.state === rows.state);
  const before = rows.state;
  rows.scrollTo(5);
  assert(rows.state !== before);
  opened[0]?.tell({ kind: "closed" });
  assertEquals(rows.state.status, "closed");
  rows.close();
});

Deno.test("windowed rows: a changed view asks again and the old rows stay until the new first window arrives", async () => {
  const { open, opened } = transport();
  const load = windowedRowsLoad({ openFor: () => open, viewOf: () => VIEW });
  const loading = load({ id: "t", signal: new AbortController().signal });
  opened[0]?.tell(windowAt(0, 60));
  const rows = await loading;
  rows.show(5);
  rows.reshape({ fields: ["name"], sort: [{ field: "name", descending: true }] });
  // The new view's request is out, and what is drawn is still the old view's rows.
  const asked = opened.at(-1);
  assertEquals(asked?.request.sort, [{ field: "name", descending: true }]);
  assertEquals(asked?.request.start, 0);
  assertEquals(shownCount(rows), 5);
  assert(rows.state.status === "ready" && rows.state.window.rows[0]?.id === "r0");
  asked?.tell(windowAt(0, 60, 40));
  assertEquals(rows.total, 40);
  assertEquals(opened[0]?.closed, true);
  rows.close();
});

Deno.test("windowed rows: a changed view the dataset refuses leaves the rows as they are", async () => {
  const { open, opened } = transport();
  const load = windowedRowsLoad({ openFor: () => open, viewOf: () => VIEW });
  const loading = load({ id: "t", signal: new AbortController().signal });
  opened[0]?.tell(windowAt(0, 60));
  const rows = await loading;
  rows.reshape({ fields: ["name"], filter: [{ field: "gone", operator: "empty" }] });
  opened.at(-1)?.tell({ kind: "refused", reason: "unknown_field" });
  assertEquals(opened.at(-1)?.closed, true);
  assertEquals(rows.state.status, "ready");
  assertEquals(rows.total, 500);
  rows.close();
});

Deno.test("windowed rows: a sort or filter on a column the dataset no longer has is left out, and the rows draw", async () => {
  const { open, opened } = transport();
  const view = { fields: ["name"], sort: [{ field: "gone", descending: false }] };
  const load = windowedRowsLoad({ openFor: () => open, viewOf: () => view });
  const loading = load({ id: "t", signal: new AbortController().signal });
  opened[0]?.tell({ kind: "refused", reason: "unknown_field" });
  // The same request again, without the view's parts.
  await Promise.resolve();
  await Promise.resolve();
  const again = opened.at(-1);
  assertEquals(again?.request, { fields: ["name"], start: 0, count: FIRST_WINDOW_ROWS });
  again?.tell(windowAt(0, 60));
  const rows = await loading;
  assertEquals(rows.total, 500);
  rows.close();
});

Deno.test("windowed rows: an unknown field with no view to blame is unreadable, as before", async () => {
  const { open, opened } = transport();
  const load = windowedRowsLoad({ openFor: () => open, viewOf: () => VIEW });
  const loading = load({ id: "t", signal: new AbortController().signal });
  opened[0]?.tell({ kind: "refused", reason: "unknown_field" });
  await assertRejects(() => loading, InvalidOperationError);
});
