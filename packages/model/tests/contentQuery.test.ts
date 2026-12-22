/**
 * The content window query engine (#1754, ADR-0437): keys compare without case with empties last,
 * filters read every operator, a Loro root's name maps to its declared root, the device cache is
 * read as untrusted bytes (torn, foreign, oversized and lying entries rebuilt), a failing cache
 * never stops a window, an index is built in slices that yield, a plugin's reader that throws
 * reads empty and is logged, and joining refuses a query whose rows are no list root.
 */
import { assert, assertEquals } from "@std/assert";
import { FIXTURE_ROWS } from "#content-fixtures";
import { PROTOTYPE_WORDS } from "#test-kit";
import { routeErrorLog } from "@notorious/validation/errorReports";
import {
  applyContentEdits,
  compareKeys,
  type ContentIndexCache,
  ContentQueryEngine,
  type ContentTypePart,
  contentTypeProblem,
  createContentDocument,
  declaredRootOf,
  decodeIndex,
  encodeIndex,
  indexCacheKey,
  joinContentType,
  MAX_CACHED_INDEX_BYTES,
  passesFilter,
  queryValue,
  versionHash,
} from "../module.ts";
import { positionComparator, rowComparator } from "../src/content/contentQueryOrder.ts";

joinContentType("tables", FIXTURE_ROWS);

/**
 * A document of `count` rows with a `size` of `count` minus `n` each.
 */
function rows(count: number, part: ContentTypePart = FIXTURE_ROWS) {
  const document = createContentDocument(part, 1);
  applyContentEdits(document, part, [
    { operation: "set", root: "columns", key: "size", value: "Size" },
    ...Array.from({ length: count }, (_, index) => [
      { operation: "set", root: "rows", key: `r${index}`, value: {} },
      { operation: "set", root: "cells", key: `r${index}.size`, value: count - index },
    ]).flat(),
  ]);
  document.commit("seed");
  return document;
}

const SORTED = {
  start: 0,
  count: 3,
  fields: ["size"],
  sort: [{ field: "size", descending: false }],
};

/**
 * A cache kept in memory, counting its reads and writes.
 */
function memoryCache(): ContentIndexCache & { entries: Map<string, Uint8Array>; reads: number } {
  const entries = new Map<string, Uint8Array>();
  return {
    entries,
    reads: 0,
    read(key) {
      this.reads += 1;
      return entries.get(key) ?? null;
    },
    write(key, bytes) {
      entries.set(key, bytes);
    },
  };
}

Deno.test("content query: keys compare without case, kinds in one order, empties last", () => {
  assert(compareKeys("apple", "banana") < 0);
  assert(compareKeys(2, 10) < 0);
  assert(compareKeys(10, "a") < 0);
  assert(compareKeys(true, "a") < 0);
  assert(compareKeys(null, 1) > 0);
  assert(compareKeys("", "z") > 0);
  assertEquals(compareKeys(null, ""), 0);
});

Deno.test("content query: a plugin's hostile value reads as plain or empty", () => {
  assertEquals(queryValue(Number.NaN), null);
  assertEquals(queryValue(Number.POSITIVE_INFINITY), null);
  assertEquals(queryValue({ toString: () => "x" }), null);
  assertEquals(queryValue(["a"]), null);
  assertEquals(queryValue(undefined), null);
  assertEquals(String(queryValue("x".repeat(20_000))).length, 10_000);
});

Deno.test("content query: every filter operator reads the folded key", () => {
  assert(passesFilter("hello world", { field: "f", operator: "contains", value: "WORLD" }));
  assert(!passesFilter(null, { field: "f", operator: "contains", value: "x" }));
  assert(passesFilter("abc", { field: "f", operator: "equals", value: "ABC" }));
  assert(passesFilter("abc", { field: "f", operator: "notEquals", value: "abd" }));
  assert(passesFilter("", { field: "f", operator: "empty" }));
  assert(passesFilter(3, { field: "f", operator: "greater", value: 2 }));
  assert(!passesFilter(3, { field: "f", operator: "greater", value: "2" }));
  assert(!passesFilter(null, { field: "f", operator: "less", value: 2 }));
});

Deno.test("content query: a Loro root's name belongs to its declared root", () => {
  assertEquals(declaredRootOf("rows.order"), "rows");
  assertEquals(declaredRootOf("outline.parent"), "outline");
  assertEquals(declaredRootOf("cells:317"), "cells");
  assertEquals(declaredRootOf("cells"), "cells");
  assertEquals(declaredRootOf("cells:x"), "cells:x");
});

Deno.test("content query: a cached index round-trips, and torn or lying entries are passed over", () => {
  const values = new Map<string, string | number | null>([["r1", "a"], ["r2", 2], ["r3", null]]);
  assertEquals(decodeIndex(encodeIndex(values)), values);
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const hostile: readonly Uint8Array[] = [
    new TextEncoder().encode('{"rows": ["r1"'),
    encode({ rows: ["r1", "r2"], values: [1] }),
    encode({ rows: [42], values: [1] }),
    encode({ rows: [""], values: [1] }),
    encode({ rows: ["x".repeat(300)], values: [1] }),
    encode(null),
    encode("rows"),
    new Uint8Array(MAX_CACHED_INDEX_BYTES + 1),
  ];
  for (const bytes of hostile) assertEquals(decodeIndex(bytes), null);
  // A prototype word is a row id like any other, kept in a Map, never on an object.
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(decodeIndex(encode({ rows: [word], values: ["v"] }))?.get(word), "v");
  }
  assertEquals(decodeIndex(encode({ rows: ["r"], values: [{ nested: true }] }))?.get("r"), null);
});

Deno.test("content query: the cache key names the version, the same every run", () => {
  const version = new Uint8Array([1, 2, 3, 4]);
  assertEquals(versionHash(version), versionHash(new Uint8Array([1, 2, 3, 4])));
  assert(versionHash(version) !== versionHash(new Uint8Array([1, 2, 3, 5])));
  assertEquals(versionHash(version).length, 16);
  assert(indexCacheKey("doc", "size", version).startsWith("doc/size/"));
});

Deno.test("content query: an index is cached by version and read back on the next open", async () => {
  const document = rows(500);
  const cache = memoryCache();
  const first = new ContentQueryEngine(document, FIXTURE_ROWS, { cache, name: "d1" });
  const answer = await first.answer(SORTED);
  assert(answer.ok);
  assertEquals(answer.rows.map((row) => row.id), ["r499", "r498", "r497"]);
  assertEquals(cache.entries.size, 1);
  first.dispose();
  // A second engine on the same version reads the cache and answers the same.
  const second = new ContentQueryEngine(document, FIXTURE_ROWS, { cache, name: "d1" });
  const again = await second.answer(SORTED);
  assertEquals(again, answer);
  assertEquals(cache.reads, 2);
  second.dispose();
});

Deno.test("content query: a torn cache entry is rebuilt, and a failing cache never stops a window", async () => {
  // A torn entry first, then a cache whose every read and write throws, as a full disk would.
  const logged: string[] = [];
  const restore = routeErrorLog((line) => logged.push(line));
  try {
    const document = rows(50);
    const torn = memoryCache();
    torn.write(indexCacheKey("d1", "size", document.version()), new Uint8Array([123, 34]));
    const engine = new ContentQueryEngine(document, FIXTURE_ROWS, { cache: torn, name: "d1" });
    const answer = await engine.answer(SORTED);
    assert(answer.ok);
    assertEquals(answer.rows[0]?.id, "r49");
    const broken: ContentIndexCache = {
      read: () => {
        throw new RangeError("the disk is gone");
      },
      write: () => {
        throw new RangeError("the disk is full");
      },
    };
    const failing = new ContentQueryEngine(document, FIXTURE_ROWS, { cache: broken, name: "d1" });
    assertEquals(await failing.answer(SORTED), answer);
    assert(logged.length >= 2);
  } finally {
    restore();
  }
});

Deno.test("content query: an index of thousands of rows is built in slices that yield", async () => {
  const document = rows(4_000);
  let pauses = 0;
  const engine = new ContentQueryEngine(document, FIXTURE_ROWS, {
    sliceMs: 0,
    pause: () => {
      pauses += 1;
      return Promise.resolve();
    },
  });
  assertEquals(engine.answerNow(SORTED), null);
  const answer = await engine.answer(SORTED);
  assert(answer.ok);
  assert(pauses >= 10, `${pauses} pauses`);
  assert(engine.answerNow(SORTED) !== null);
});

Deno.test("content query: the default yield between slices is a message, never a timer, and starves nothing", async () => {
  // A timer of no delay waits a millisecond or more on Windows; the build yields many times (#2009).
  const document = rows(4_000);
  const engine = new ContentQueryEngine(document, FIXTURE_ROWS, { sliceMs: 0 });
  const timers = globalThis.setTimeout;
  let started = 0;
  Reflect.set(globalThis, "setTimeout", (...call: Parameters<typeof setTimeout>) => {
    started += 1;
    return timers(...call);
  });
  // Messages a host already has waiting are handled in the middle of the build.
  let heard = 0;
  const channel = new MessageChannel();
  channel.port1.onmessage = () => {
    heard += 1;
  };
  try {
    channel.port2.postMessage(null);
    const answer = await engine.answer(SORTED);
    assert(answer.ok);
    assertEquals(answer.rows.length > 0, true);
  } finally {
    Reflect.set(globalThis, "setTimeout", timers);
    channel.port1.close();
    channel.port2.close();
  }
  assertEquals(started, 0);
  assertEquals(heard, 1);
});

Deno.test("content query: a plugin's reader that throws reads empty and is logged", async () => {
  // The fixture's reader is swapped for one that throws on every field it is asked.
  const logged: string[] = [];
  const restore = routeErrorLog((line) => logged.push(line));
  try {
    const query = FIXTURE_ROWS.query;
    if (query === undefined) throw new TypeError("the fixture has a query");
    const throwing: ContentTypePart = {
      ...FIXTURE_ROWS,
      type: "fixtureThrows",
      query: {
        ...query,
        value: () => {
          throw new RangeError("a broken reader");
        },
      },
    };
    assertEquals(joinContentType("tables", throwing), null);
    const engine = new ContentQueryEngine(rows(3, throwing), throwing);
    const answer = await engine.answer({ start: 0, count: 3, fields: ["size"] });
    assert(answer.ok);
    assertEquals(answer.rows.map((row) => row.values), [[null], [null], [null]]);
    assert(logged.length >= 1);
  } finally {
    restore();
  }
});

Deno.test("content query: a query whose rows are no list root it declares is refused at join", () => {
  const query = FIXTURE_ROWS.query;
  if (query === undefined) throw new TypeError("the fixture has a query");
  const cases: readonly unknown[] = [
    { ...query, rows: "cells" },
    { ...query, rows: "missing" },
    { ...query, rows: "__proto__" },
    { ...query, value: "not a function" },
    "a query",
  ];
  for (const each of cases) {
    // The hostile query is set at run time, as a broken plugin's part would carry it.
    const part: ContentTypePart = { ...FIXTURE_ROWS, type: "fixtureBadQuery" };
    Reflect.set(part, "query", each);
    const problem = contentTypeProblem("tables", part);
    assert(problem !== null && problem.includes("query"), String(problem));
  }
});

Deno.test("content query: a type with no views answers no_query, and a bad request is refused", () => {
  const document = rows(3);
  const plain: ContentTypePart = { ...FIXTURE_ROWS, type: "fixtureNoViews" };
  Reflect.deleteProperty(plain, "query");
  const engine = new ContentQueryEngine(document, plain);
  assertEquals(engine.queryable, false);
  assertEquals(engine.read(SORTED), { ok: false, reason: "no_query" });
  const viewing = new ContentQueryEngine(document, FIXTURE_ROWS);
  assertEquals(viewing.read({ ...SORTED, count: -1 }), { ok: false, reason: "bad_request" });
  assertEquals(viewing.read({ ...SORTED, fields: ["name"] }), {
    ok: false,
    reason: "unknown_field",
  });
});

Deno.test("content query: sorting positions by keys read once orders rows as the row comparator does (#2009)", () => {
  // A fixed seed, so a failure names the same rows each run.
  let seed = 7;
  const next = (bound: number) => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
    return seed % bound;
  };
  const kinds = [null, "", "Apple", "apple", "Banana", "10", "9", 3, 3.5, -2, true, false];
  const rows = Array.from({ length: 400 }, (_, at) => `${at}-r`);
  const columns = [
    rows.map(() => kinds[next(kinds.length)] ?? null),
    rows.map(() => kinds[next(kinds.length)] ?? null),
  ];
  const place = new Map(rows.map((row, at) => [row, at]));
  const keyOf = (field: string, row: string) => {
    const at = place.get(row) ?? 0;
    return columns[field === "a" ? 0 : 1]?.[at] ?? null;
  };
  for (const descending of [false, true]) {
    for (
      const sorts of [[{ field: "a", descending }], [{ field: "a", descending }, {
        field: "b",
        descending: !descending,
      }], [{ field: "b", descending }]]
    ) {
      const old = [...rows].sort(rowComparator(sorts, keyOf, place));
      const positions = rows.map((_, at) => at);
      const cols = sorts.map((sort) => columns[sort.field === "a" ? 0 : 1] ?? []);
      positions.sort(positionComparator(sorts, cols));
      assertEquals(positions.map((at) => rows[at]), old, JSON.stringify(sorts));
    }
  }
  // No sort at all keeps the rows' own order, the tie the comparator falls back to.
  assertEquals(positionComparator([], [])(3, 9) < 0, true);
});
