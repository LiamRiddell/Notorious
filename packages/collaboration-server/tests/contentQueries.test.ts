/**
 * The content window query (#1754, ADR-0437): a view's window is sorted, filtered and paged in the
 * document's actor and only the window reaches the page; a request is untrusted, so a field the
 * plugin does not declare, a prototype name, an oversized window and a field of no form are each
 * refused by name; a view whose block is removed mid-query hears nothing more; an embed past one
 * level, or of a document inside itself, is refused as too deep; every change patches the windows
 * it reaches, from this replica or another; a plugin's reader that throws reads empty; and the
 * field indexes are built in slices and cached by version, a torn cache entry rebuilt.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { type ContentKit, contentKit, FIXTURE_CARDS, FIXTURE_ROWS } from "#content-document";
import type {
  ContentQueryRefusal,
  ContentWindowMessage,
  ContentWindowRequest,
} from "@notorious/model";
import { ContentQueries } from "../module.ts";

/**
 * The kit every test plans through; each seeded document comes from a kit of its own, so it
 * starts empty.
 */
const KIT = contentKit("tables", FIXTURE_ROWS);

/**
 * A replica holding `count` rows, each with a `name` (`row <n>`) and a `size` (`count` minus `n`),
 * planned 3,000 rows at a time to stay within the fixture's edit limit.
 */
function seeded(count: number, kit: ContentKit = contentKit("tables", FIXTURE_ROWS)) {
  const replica = kit.replica();
  KIT.plan(replica, "tables", () => [
    { operation: "set", root: "columns", key: "name", value: "Name" },
    { operation: "set", root: "columns", key: "size", value: "Size" },
  ]);
  for (let start = 0; start < count; start += 3_000) {
    const outcome = KIT.plan(
      replica,
      "tables",
      () =>
        Array.from({ length: Math.min(3_000, count - start) }, (_, offset) => {
          const index = start + offset;
          return [
            { operation: "set", root: "rows", key: `r${index}`, value: {} },
            { operation: "set", root: "cells", key: `r${index}.name`, value: `row ${index}` },
            { operation: "set", root: "cells", key: `r${index}.size`, value: count - index },
          ];
        }).flat(),
    );
    assert(outcome.ok);
  }
  return replica;
}

/**
 * Collects every message a subscription hears.
 */
function collector() {
  const messages: ContentWindowMessage[] = [];
  return { messages, listener: (message: ContentWindowMessage) => messages.push(message) };
}

/**
 * Lets queued answers and refreshes run.
 */
async function settle(): Promise<void> {
  for (let round = 0; round < 5; round++) await new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Waits, a macrotask at a time, until a window has arrived: an index of 50,000 rows is built in
 * slices that each yield.
 */
async function arrived(messages: readonly ContentWindowMessage[]): Promise<void> {
  for (let round = 0; round < 10_000 && !messages.some((each) => each.kind === "window"); round++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

const VIEWER = { board: "b1", block: "k1" };

/**
 * A request for `count` rows from `start` of names and sizes, with `extra` fields.
 */
function request(extra: Partial<ContentWindowRequest> = {}): ContentWindowRequest {
  return { start: 0, count: 20, fields: ["name", "size"], ...extra };
}

/**
 * The window a list of messages ends with.
 */
function lastWindow(messages: readonly ContentWindowMessage[]) {
  const found = messages.findLast((message) => message.kind === "window");
  if (found?.kind !== "window") throw new TypeError("no window arrived");
  return found.window;
}

Deno.test("content queries: a sort of 50,000 rows sends the page only the rows in view", async () => {
  const replica = seeded(50_000);
  const queries = new ContentQueries(replica.actor);
  const { messages, listener } = collector();
  queries.subscribe(
    VIEWER,
    request({ start: 100, count: 30, sort: [{ field: "size", descending: false }] }),
    listener,
  );
  await arrived(messages);
  const window = lastWindow(messages);
  assertEquals(window.total, 50_000);
  assertEquals(window.rows.length, 30);
  // Ascending by size: the last rows of the unsorted order come first.
  assertEquals(window.rows[0]?.id, "r49899");
  assertEquals(window.rows[0]?.values, ["row 49899", 101]);
  const sent = JSON.stringify(messages).length;
  assert(sent < 5_000, `the page got ${sent} characters for 30 rows`);
  queries.dispose();
});

Deno.test("content queries: a field the plugin does not declare and a request of no form are refused", () => {
  const replica = seeded(10);
  const queries = new ContentQueries(replica.actor);
  // Each request is hostile in one way, and each is refused alone with nothing kept live.
  const hostile: readonly [unknown, ContentQueryRefusal][] = [
    [request({ fields: ["name", "secret"] }), "unknown_field"],
    [request({ sort: [{ field: "missing", descending: true }] }), "unknown_field"],
    [request({ filter: [{ field: "constructor", operator: "empty" }] }), "unknown_field"],
    [{ ...request(), fields: ["__proto__"] }, "bad_request"],
    [{ ...request(), fields: ["<script>"] }, "bad_request"],
    [{ ...request(), count: 100_000 }, "bad_request"],
    [{ ...request(), start: -1 }, "bad_request"],
    [{ ...request(), extra: true }, "bad_request"],
    [
      { ...request(), fields: Array.from({ length: 101 }, (_, index) => `f${index}`) },
      "bad_request",
    ],
    ["not a request", "bad_request"],
    [null, "bad_request"],
  ];
  for (const [each, reason] of hostile) {
    const { messages, listener } = collector();
    queries.subscribe(VIEWER, each, listener);
    assertEquals(messages, [{ kind: "refused", reason }], JSON.stringify(each).slice(0, 80));
  }
  assertEquals(queries.size, 0);
});

Deno.test("content queries: a view whose block is removed mid-query stops receiving rows", async () => {
  const replica = seeded(2_000);
  const queries = new ContentQueries(replica.actor, { sliceMs: 0, pause: () => Promise.resolve() });
  const { messages, listener } = collector();
  queries.subscribe(VIEWER, request({ sort: [{ field: "name", descending: true }] }), listener);
  queries.closeBlock("b1", "k1");
  await settle();
  assertEquals(messages, [{ kind: "closed" }]);
  KIT.plan(
    replica,
    "tables",
    () => [{ operation: "set", root: "cells", key: "r1.name", value: "x" }],
  );
  await settle();
  assertEquals(messages, [{ kind: "closed" }]);
  assertEquals(queries.size, 0);
});

Deno.test("content queries: an embed past one level, or of the document in itself, is too deep", async () => {
  const replica = seeded(5);
  const queries = new ContentQueries(replica.actor);
  for (
    const viewer of [{ ...VIEWER, depth: 2 }, { ...VIEWER, depth: 1, self: true }, {
      ...VIEWER,
      depth: 40,
    }]
  ) {
    const { messages, listener } = collector();
    queries.subscribe(viewer, request(), listener);
    assertEquals(messages, [{ kind: "refused", reason: "too_deep" }]);
  }
  const { messages, listener } = collector();
  queries.subscribe({ ...VIEWER, depth: 1 }, request(), listener);
  await settle();
  assertEquals(lastWindow(messages).rows.length, 5);
});

Deno.test("content queries: a cell edit patches the window, a sorted edit moves its rows", async () => {
  const replica = seeded(50);
  const queries = new ContentQueries(replica.actor);
  const plain = collector();
  const sorted = collector();
  queries.subscribe(VIEWER, request({ count: 5 }), plain.listener);
  queries.subscribe(
    { board: "b1", block: "k2" },
    request({ count: 5, sort: [{ field: "size", descending: false }] }),
    sorted.listener,
  );
  await settle();
  KIT.plan(
    replica,
    "tables",
    () => [{ operation: "set", root: "cells", key: "r2.name", value: "renamed" }],
  );
  await settle();
  assertEquals(plain.messages.at(-1), {
    kind: "patch",
    sequence: 1,
    total: 50,
    rows: [{ index: 2, row: { id: "r2", values: ["renamed", 48] } }],
  });
  // r0 drops to the smallest size, so it sorts first and the sorted window is sent whole.
  KIT.plan(
    replica,
    "tables",
    () => [{ operation: "set", root: "cells", key: "r0.size", value: -1 }],
  );
  await settle();
  assertEquals(lastWindow(sorted.messages).rows.map((row) => row.id), [
    "r0",
    "r49",
    "r48",
    "r47",
    "r46",
  ]);
  queries.dispose();
});

Deno.test("content queries: another replica's edits reach the window, and rows added change it", async () => {
  const kit = contentKit("tables", FIXTURE_ROWS);
  const replica = seeded(10, kit);
  const other = kit.replica();
  kit.sync(replica, other);
  const queries = new ContentQueries(replica.actor);
  const { messages, listener } = collector();
  queries.subscribe(
    VIEWER,
    request({ filter: [{ field: "name", operator: "contains", value: "ROW 1" }] }),
    listener,
  );
  await settle();
  assertEquals(lastWindow(messages).rows.map((row) => row.id), ["r1"]);
  KIT.plan(other, "tables", () => [
    { operation: "set", root: "rows", key: "r10", value: {} },
    { operation: "set", root: "cells", key: "r10.name", value: "row 10" },
  ]);
  kit.sync(replica, other);
  await settle();
  const window = lastWindow(messages);
  assertEquals(window.rows.map((row) => row.id), ["r1", "r10"]);
  assertEquals(window.total, 2);
  queries.dispose();
});

Deno.test("content queries: filters keep empty, greater and not equal rows", async () => {
  // Row r3 loses its name, so the empty filter keeps it alone; sizes run from 10 down to 1.
  const replica = seeded(10);
  KIT.plan(
    replica,
    "tables",
    () => [{ operation: "set", root: "cells", key: "r3.name", value: null }],
  );
  const queries = new ContentQueries(replica.actor);
  const cases: readonly [ContentWindowRequest["filter"], string[]][] = [
    [[{ field: "name", operator: "empty" }], ["r3"]],
    [[{ field: "size", operator: "greater", value: 7 }], ["r0", "r1", "r2"]],
    [[{ field: "size", operator: "less", value: 3 }], ["r8", "r9"]],
    [[{ field: "size", operator: "greater", value: "7" }], []],
    [
      [{ field: "name", operator: "notEmpty" }, {
        field: "size",
        operator: "notEquals",
        value: 10,
      }],
      [
        "r1",
        "r2",
        "r4",
        "r5",
        "r6",
        "r7",
        "r8",
        "r9",
      ],
    ],
  ];
  for (const [filter, ids] of cases) {
    const { messages, listener } = collector();
    queries.subscribe(VIEWER, request(filter === undefined ? {} : { filter }), listener);
    await settle();
    assertEquals(lastWindow(messages).rows.map((row) => row.id), ids, JSON.stringify(filter));
  }
  queries.dispose();
});

Deno.test("content queries: a sort keeps empty values last whichever way it runs", async () => {
  const replica = seeded(4);
  KIT.plan(
    replica,
    "tables",
    () => [{ operation: "set", root: "cells", key: "r1.size", value: null }],
  );
  const queries = new ContentQueries(replica.actor);
  for (const descending of [false, true]) {
    const { messages, listener } = collector();
    queries.subscribe(VIEWER, request({ sort: [{ field: "size", descending }] }), listener);
    await settle();
    assertEquals(lastWindow(messages).rows.at(-1)?.id, "r1");
  }
  queries.dispose();
});

Deno.test("content queries: a listener that throws is logged and never stops the others", async () => {
  const logged: string[] = [];
  const restore = routeErrorLog((line) => logged.push(line));
  try {
    const replica = seeded(3);
    const queries = new ContentQueries(replica.actor);
    queries.subscribe(VIEWER, request(), () => {
      throw new RangeError("a broken listener");
    });
    const { messages, listener } = collector();
    queries.subscribe({ board: "b1", block: "k2" }, request(), listener);
    await settle();
    assertEquals(lastWindow(messages).rows.length, 3);
    assert(logged.length >= 1);
  } finally {
    restore();
  }
});

Deno.test("content queries: dispose closes every view and a later subscription is refused", async () => {
  const replica = seeded(3);
  const queries = new ContentQueries(replica.actor);
  const { messages, listener } = collector();
  queries.subscribe(VIEWER, request(), listener);
  await settle();
  queries.dispose();
  assertEquals(messages.at(-1), { kind: "closed" });
  const later = collector();
  queries.subscribe(VIEWER, request(), later.listener);
  assertEquals(later.messages, [{ kind: "refused", reason: "unreadable" }]);
});

Deno.test("content queries: content below the vault's floor opens no window, refused as update_required (ADR-0408)", () => {
  // The vault's floor for the plugin is above what this device runs: no row is read.
  const replica = contentKit("tables", FIXTURE_ROWS).replica({ floor: () => 2 });
  const queries = new ContentQueries(replica.actor);
  const { messages, listener } = collector();
  queries.subscribe(VIEWER, request(), listener);
  assertEquals(messages, [{ kind: "refused", reason: "update_required" }]);
  assertEquals(queries.size, 0);
  // A hostile request is still refused as the update first: nothing about the content is read.
  const hostile = collector();
  queries.subscribe(VIEWER, { fields: ["__proto__"] }, hostile.listener);
  assertEquals(hostile.messages, [{ kind: "refused", reason: "update_required" }]);
});

Deno.test("content queries: a floor that rises while views are open ends each of them once with update_required", async () => {
  let floor = 0;
  const replica = seeded(5, contentKit("tables", FIXTURE_ROWS));
  const raised = contentKit("tables", FIXTURE_ROWS).replica({ floor: () => floor });
  raised.document.import(replica.document.exportSince(null));
  const queries = new ContentQueries(raised.actor);
  const first = collector();
  const second = collector();
  queries.subscribe(VIEWER, request(), first.listener);
  queries.subscribe({ board: "b2", block: "k2" }, request(), second.listener);
  await arrived(first.messages);
  await arrived(second.messages);
  // Readable still: a recheck ends nothing.
  assertEquals(queries.recheck(), 0);
  floor = 2;
  assertEquals(queries.recheck(), 2);
  assertEquals(queries.size, 0);
  for (const { messages } of [first, second]) {
    assertEquals(messages.at(-1), { kind: "refused", reason: "update_required" });
  }
  // Nothing more reaches an ended view, and a second recheck finds none.
  assertEquals(queries.recheck(), 0);
  await settle();
  assertEquals(first.messages.filter((each) => each.kind === "refused").length, 1);
});

Deno.test("content queries: a document a newer device made past this build's version opens no window", () => {
  // The first replica made the document at version 2; this device runs the plugin at 1.
  const kit = contentKit("voting", { ...FIXTURE_CARDS, type: "newerWindowCards" });
  const newer = kit.replica({ installed: 2 });
  const older = kit.replica({ installed: 1 });
  assert(newer.actor.readable);
  assertFalse(older.actor.readable);
  const { messages, listener } = collector();
  new ContentQueries(older.actor).subscribe(VIEWER, request(), listener);
  assertEquals(messages, [{ kind: "refused", reason: "update_required" }]);
});

Deno.test("content queries: a request for every field answers the document's fields and columns (ADR-0477)", async () => {
  const replica = seeded(10);
  const queries = new ContentQueries(replica.actor);
  const { messages, listener } = collector();
  queries.subscribe(VIEWER, { start: 0, count: 3, fields: [], everyField: true }, listener);
  await arrived(messages);
  const window = lastWindow(messages);
  assertEquals(window.fields, ["name", "size"]);
  assertEquals(window.columns?.map((column) => [column.id, column.name]), [
    ["name", "Name"],
    ["size", "Size"],
  ]);
  assertEquals(window.rows[0]?.values, ["row 0", 10]);
  // A request that names its fields is answered with them and carries no columns.
  const named = collector();
  queries.subscribe({ board: "b1", block: "k2" }, request({ count: 3 }), named.listener);
  await arrived(named.messages);
  assertEquals(lastWindow(named.messages).fields, ["name", "size"]);
  assertEquals(lastWindow(named.messages).columns, undefined);
  queries.dispose();
});

Deno.test("content queries: a column added, renamed or removed sends the window again, a cell only a patch", async () => {
  const replica = seeded(10);
  const queries = new ContentQueries(replica.actor);
  const { messages, listener } = collector();
  queries.subscribe(VIEWER, { start: 0, count: 3, fields: [], everyField: true }, listener);
  await arrived(messages);
  // A cell changes: the window keeps its columns and gets a patch.
  KIT.plan(
    replica,
    "tables",
    () => [{ operation: "set", root: "cells", key: "r1.name", value: "again" }],
  );
  await settle();
  assertEquals(messages.at(-1)?.kind, "patch");
  const before = messages.length;
  KIT.plan(
    replica,
    "tables",
    () => [
      { operation: "set", root: "columns", key: "note", value: "Note" },
      { operation: "set", root: "cells", key: "r0.note", value: "hello" },
    ],
  );
  await settle();
  assertEquals(messages.length, before + 1, "one message for the change");
  const added = lastWindow(messages);
  assertEquals(added.sequence, 2);
  assertEquals(added.fields, ["name", "note", "size"]);
  assertEquals(added.rows[0]?.values, ["row 0", "hello", 10]);
  KIT.plan(
    replica,
    "tables",
    () => [{ operation: "set", root: "columns", key: "note", value: "Memo" }],
  );
  await settle();
  assertEquals(lastWindow(messages).columns?.find((column) => column.id === "note")?.name, "Memo");
  assertEquals(lastWindow(messages).sequence, 3);
  KIT.plan(
    replica,
    "tables",
    () => [{ operation: "set", root: "columns", key: "size", value: null }],
  );
  await settle();
  assertEquals(lastWindow(messages).fields, ["name", "note"]);
  queries.dispose();
});

Deno.test("content queries: a request for every field still refuses a field the document does not have", () => {
  const queries = new ContentQueries(seeded(3).actor);
  for (const field of ["__proto__", "constructor", "no_such_column"]) {
    const { messages, listener } = collector();
    queries.subscribe(VIEWER, { start: 0, count: 3, fields: [field], everyField: true }, listener);
    // A name of no form is read as a request of no form, one of the right form as unknown.
    assertEquals(messages.length, 1);
    assertEquals(messages[0]?.kind, "refused");
  }
  const bad = collector();
  queries.subscribe(VIEWER, { start: 0, count: 3, fields: [], everyField: "yes" }, bad.listener);
  assertEquals(bad.messages, [{ kind: "refused", reason: "bad_request" }]);
  queries.dispose();
});
