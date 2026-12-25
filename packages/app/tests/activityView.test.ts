/**
 * The Activity panel's model (#453): the log's rows, bursts, day dividers, filters, threads and
 * names, including a hostile writer, a huge log and bad times.
 */
import { assert, assertEquals, assertFalse, assertMatch } from "@std/assert";
import { createFormats } from "@notorious/i18n";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  BURST_GAP_MS,
  calendarDay,
  changeText,
  cleanName,
  clockOf,
  dayLabel,
  decisionRefusal,
  filterEntries,
  groupBursts,
  type LogEntry,
  logRows,
  MAX_GO_THERE,
  stampOf,
  stateWords,
  threadRows,
  WRITER_NAME_MAX,
  writerOf,
} from "../src/activityView.ts";
import type { ChangeCounts } from "@notorious/protocol";
import { changedBlocks } from "./changedBlocks.ts";

const NOON = Date.UTC(2026, 9, 15, 12, 0, 0);
const UTC_FORMATS = createFormats("en", { timeZone: "UTC" });

/**
 * Whether `text` holds a control, zero-width or direction-changing character.
 */
function hasHidden(text: string): boolean {
  return [...text].some((char) => {
    const code = char.codePointAt(0) ?? 0;
    return code < 0x20 || (code >= 0x200b && code <= 0x200d) ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069) || code === 0xfeff;
  });
}

function entry(id: number, over: Partial<LogEntry> = {}): LogEntry {
  return {
    id,
    board: "b1",
    at: NOON + id * 1_000,
    author: { kind: "person", name: "Ada" },
    thread: null,
    note: null,
    blocks: [`n${id}`],
    counts: changedBlocks(1),
    ...over,
  };
}

Deno.test("activity view: a change reads as the writer, the note and the time", () => {
  const rows = logRows([entry(1, { note: "moved 12 blocks" })], NOON, true);
  assertEquals(rows.map((row) => row.kind), ["day", "change"]);
  const row = rows[1];
  assert(row?.kind === "change");
  assertEquals(row.author.name, "Ada");
  assertEquals(row.text, "moved 12 blocks");
  assertEquals(row.time, UTC_FORMATS.time(NOON));
  assertMatch(row.time, /^12:00\s?PM$/);
  assertEquals(rows[0]?.kind === "day" && rows[0].text, "Today");
});

Deno.test("activity view: a change with no note says how many blocks it changed", () => {
  assertEquals(changeText({ note: null, counts: changedBlocks(1) }), "changed 1 block");
  assertEquals(
    changeText({ note: "  ", counts: changedBlocks(2_500) }),
    "changed 2,500 blocks",
  );
  assertEquals(
    changeText({ note: "x".repeat(500), counts: changedBlocks(0) }).length <= 160,
    true,
  );
});

/**
 * Counts with only the numbers named, the rest zero.
 */
function counts(
  blocks: Partial<ChangeCounts["blocks"]>,
  connectors: Partial<ChangeCounts["connectors"]> = {},
): ChangeCounts {
  const none = changedBlocks(0);
  return {
    blocks: { ...none.blocks, ...blocks },
    connectors: { ...none.connectors, ...connectors },
  };
}

Deno.test("activity view: a change with no note says what it added, changed and deleted", () => {
  const cases: [ChangeCounts, string][] = [
    [counts({ added: 4 }), "added 4 blocks"],
    [counts({ added: 1 }), "added 1 block"],
    [counts({ removed: 1 }), "deleted 1 block"],
    [counts({ removed: 13_000 }), "deleted 13,000 blocks"],
    [counts({}, { added: 1 }), "added 1 line"],
    [counts({}, { changed: 2 }), "changed 2 lines"],
    [counts({ removed: 4 }, { removed: 1 }), "deleted 4 blocks and 1 line"],
    [counts({ added: 2, changed: 1 }), "added 2 blocks and changed 1 block"],
    [
      counts({ added: 2, changed: 1, removed: 3 }),
      "added 2 blocks, changed 1 block, and deleted 3 blocks",
    ],
    [counts({}), "changed the board"],
  ];
  for (const [done, said] of cases) assertEquals(changeText({ note: null, counts: done }), said);
  // What the writer said about a change is said in place of its counts.
  assertEquals(
    changeText({ note: "Clear the plan", counts: counts({ removed: 4 }) }),
    "Clear the plan",
  );
});

Deno.test("activity view: a burst adds up what its changes did", () => {
  const rows = logRows(
    [
      entry(3, { counts: counts({ removed: 1 }, { removed: 1 }) }),
      entry(2, { counts: counts({}, { added: 1 }) }),
      entry(1, { counts: counts({ added: 4 }) }),
    ],
    NOON,
    true,
  );
  const burst = rows[1];
  assert(burst?.kind === "burst");
  assertEquals(
    burst.text,
    "made 3 changes: added 4 blocks and 1 line and deleted 1 block and 1 line",
  );
});

Deno.test("activity view: the log runs oldest first, so the newest sits at the bottom", () => {
  const rows = logRows(
    [entry(3, { author: null }), entry(2, { board: "b2" }), entry(1)],
    NOON,
    true,
  );
  const keys = rows.filter((row) => row.kind !== "day").map((row) => row.key);
  assertEquals(keys, ["entry-1", "entry-2", "entry-3"]);
});

Deno.test("activity view: changes by one writer close together are a burst", () => {
  const entries = [entry(3), entry(2), entry(1)];
  const rows = logRows(entries, NOON, true);
  const burst = rows[1];
  assert(burst?.kind === "burst");
  assertEquals(burst.text, "made 3 changes: changed 3 blocks");
  // A click goes to the newest change's blocks first.
  assertEquals(burst.blocks, ["n3", "n2", "n1"]);
  assertEquals(burst.entries.map((one) => one.id), [3, 2, 1]);
});

Deno.test("activity view: a gap, another writer, board or thread ends a burst", () => {
  const far = groupBursts([
    entry(1),
    entry(2, { at: NOON + BURST_GAP_MS + 5_000 }),
  ]);
  assertEquals(far.length, 2);
  const edge = groupBursts([
    entry(1, { at: NOON }),
    entry(2, { at: NOON + BURST_GAP_MS }),
  ]);
  assertEquals(edge.length, 1, "exactly the gap still joins");
  assertEquals(
    groupBursts([
      entry(1),
      entry(2, { author: { kind: "agent", name: "Ada" } }),
    ]).length,
    2,
  );
  assertEquals(groupBursts([entry(1), entry(2, { board: "b2" })]).length, 2);
  assertEquals(groupBursts([entry(1), entry(2, { thread: "t1" })]).length, 2);
  assertEquals(groupBursts([]), []);
});

Deno.test("activity view: a divider starts each day", () => {
  const yesterday = NOON - 86_400_000;
  const old = Date.UTC(2026, 9, 4, 9, 0, 0);
  const rows = logRows(
    [entry(3), entry(2, { at: yesterday }), entry(1, { at: old })],
    NOON,
    true,
  );
  const days = rows.filter((row) => row.kind === "day").map((row) =>
    row.kind === "day" && row.text
  );
  assertEquals(days, [UTC_FORMATS.date(old), "Yesterday", "Today"]);
  assertEquals(days[0], "Oct 4, 2026");
});

Deno.test("activity view: the filters keep people, agents or one thread", () => {
  // Three writers: a person, an agent in a thread, and a change with no writer.
  const entries = [
    entry(1),
    entry(2, {
      author: { kind: "agent", name: "Research agent" },
      thread: "t1",
    }),
    entry(3, { author: null }),
  ];
  assertEquals(filterEntries(entries, { kind: "everyone" }).length, 3);
  assertEquals(
    filterEntries(entries, { kind: "people" }).map((one) => one.id),
    [1],
  );
  assertEquals(
    filterEntries(entries, { kind: "agents" }).map((one) => one.id),
    [2],
  );
  assertEquals(
    filterEntries(entries, { kind: "thread", thread: "t1" }).map((one) => one.id),
    [2],
  );
  assertEquals(
    filterEntries(entries, { kind: "thread", thread: "missing" }),
    [],
  );
});

Deno.test("activity view: an empty board has no rows, and no row is invented", () => {
  assertEquals(logRows([], NOON), []);
  assertEquals(threadRows([], []), []);
});

Deno.test("activity view: threads list the newest first with where their work stands", () => {
  const agent = { kind: "agent", name: "Research agent" } as const;
  const entries = [
    entry(5, { author: agent, thread: "t2", at: NOON + 9_000 }),
    entry(4, { author: agent, thread: "t1", at: NOON + 5_000 }),
    entry(3, { author: agent, thread: "t1", at: NOON + 4_000 }),
    entry(1),
  ];
  const rows = threadRows(entries, [
    { thread: "t1", state: "accepted", stateAt: NOON },
    { thread: "t2", state: "open", stateAt: null },
  ]);
  assertEquals(rows.map((row) => row.thread), ["t2", "t1"]);
  assertEquals(rows.map((row) => row.decidable), [true, false]);
  assertEquals(rows[1]?.summary, "2 changes");
  assertEquals(rows[0]?.summary, "1 change");
});

Deno.test("activity view: a thread decided on another device offers neither Accept nor Discard", () => {
  const agent = { kind: "agent", name: "A" } as const;
  for (const state of ["accepted", "discarded"] as const) {
    const [row] = threadRows([entry(1, { author: agent, thread: "t1" })], [
      { thread: "t1", state, stateAt: NOON },
    ]);
    assertEquals(row?.decidable, false);
    assertEquals(row?.state, state);
  }
});

Deno.test("activity view: the words for each state", () => {
  assertEquals(stateWords("open"), "Waiting for you");
  assertEquals(stateWords("accepted"), "Accepted");
  assertEquals(stateWords("discarded"), "Discarded");
});

Deno.test("activity view: a hostile writer name is only text, clean and bounded", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
      const writer = writerOf({ kind: "agent", name: word });
      assert(writer.name.length > 0);
      assert([...writer.name].length <= WRITER_NAME_MAX);
      assertFalse(hasHidden(writer.name));
      const rows = logRows(
        [entry(1, { author: { kind: "agent", name: word }, thread: word })],
        NOON,
      );
      assertEquals(rows.length, 2);
      assertEquals(
        threadRows([entry(1, { thread: word })], [{
          thread: word,
          state: "open",
          stateAt: null,
        }])
          .length,
        1,
      );
    }
  });
});

Deno.test("activity view: names that read as properties stay names", () => {
  assertEquals(cleanName("__proto__"), "__proto__");
  assertEquals(cleanName("constructor"), "constructor");
  assertEquals(cleanName("‮evil"), "evil");
  assertEquals(cleanName(""), "Someone");
  assertEquals(cleanName(42), "Someone");
  assertEquals(cleanName("\uD800x"), "�x");
  assertEquals(writerOf(null).kind, "board");
  assertEquals(writerOf({ kind: "agent", name: " " }).name, "An agent");
  // The same name keeps its tone.
  assertEquals(
    writerOf({ kind: "person", name: "Ada" }).tone,
    writerOf({ kind: "person", name: "Ada" }).tone,
  );
});

Deno.test("activity view: a thread named like a property does not collide with another", () => {
  const rows = threadRows(
    [entry(1, { thread: "constructor" }), entry(2, { thread: "__proto__" })],
    [{ thread: "__proto__", state: "discarded", stateAt: 1 }],
  );
  assertEquals(rows.find((row) => row.thread === "constructor")?.state, "open");
  assertEquals(
    rows.find((row) => row.thread === "__proto__")?.state,
    "discarded",
  );
});

Deno.test("activity view: thousands of entries are grouped within bounds", () => {
  const many = Array.from(
    { length: 5_000 },
    (_, at) =>
      entry(5_000 - at, {
        blocks: Array.from({ length: 50 }, (_, block) => `b${at}-${block}`),
      }),
  );
  const rows = logRows(many, NOON, true);
  const burst = rows.find((row) => row.kind === "burst");
  assert(burst?.kind === "burst");
  assertEquals(burst.blocks.length, MAX_GO_THERE);
  assert(rows.length < 10);
  assertEquals(logRows(many, NOON, true).length, rows.length);
});

Deno.test("activity view: times that are not times read as empty, never NaN", () => {
  for (const at of [Number.NaN, Infinity, -Infinity, 8.64e15 + 1]) {
    assertEquals(clockOf(at), "");
    assertEquals(stampOf(at), "");
  }
  assertMatch(clockOf(0, true), /^12:00\s?AM$/);
  assertMatch(stampOf(0, true), /^Jan 1, 1970, 12:00:00\s?AM$/);
  assertEquals(dayLabel(NOON, NOON, true), "Today");
  assertEquals(dayLabel(NOON - 86_400_000, NOON, true), "Yesterday");
  assertEquals(
    dayLabel(NOON + 86_400_000, NOON, true),
    "Oct 16, 2026",
    "a future day is dated",
  );
});

Deno.test("activity view: a day boundary is read in the zone asked for", () => {
  const justBefore = Date.UTC(2026, 9, 14, 23, 59, 59);
  const justAfter = Date.UTC(2026, 9, 15, 0, 0, 1);
  assertEquals(dayLabel(justBefore, justAfter, true), "Yesterday");
  assertEquals(dayLabel(justAfter, justAfter, true), "Today");
});

Deno.test("activity view: a refusal shows the core's words, cleaned, or a plain line", () => {
  assertEquals(
    decisionRefusal(new Error("Already accepted"), "discard"),
    "Already accepted",
  );
  assertEquals(decisionRefusal(new Error("‮x\u0000y"), "accept"), "xy");
  assertEquals(decisionRefusal("boom", "accept").includes("boom"), false);
  assertEquals(
    decisionRefusal(undefined, "discard").startsWith("Could not discard"),
    true,
  );
  assertEquals(
    decisionRefusal(new Error("a".repeat(5_000)), "accept").length <= 200,
    true,
  );
});

Deno.test("activity view: the calendar day is plain arithmetic, in the zone asked for (#1446)", () => {
  assertEquals(calendarDay(0, true), 0);
  assertEquals(calendarDay(86_400_000 - 1, true), 0);
  assertEquals(calendarDay(86_400_000, true), 1);
  assertEquals(calendarDay(-1, true), -1, "the day before 1970");
  assertEquals(calendarDay(NOON, true), Math.floor(NOON / 86_400_000));
  // The device's zone moves midnight by its offset that day, as dayLabel reads it.
  const local = new Date(NOON);
  const midnight = Date.UTC(local.getFullYear(), local.getMonth(), local.getDate());
  assertEquals(calendarDay(NOON, false), midnight / 86_400_000);
  for (const at of [Number.NaN, Infinity, -Infinity, 8.64e15 + 1]) {
    assertEquals(calendarDay(at, true), null);
    assertEquals(calendarDay(at, false), null);
  }
});

Deno.test("activity view: 10,000 entries group into rows whose words are written as read", () => {
  const many = Array.from({ length: 10_000 }, (_, at) =>
    entry(10_000 - at, {
      at: NOON - at * 90_000,
      author: { kind: "person", name: at % 2 === 0 ? "Ada" : "Grace" },
    }));
  const rows = logRows(many, NOON, true);
  // Every writer alternates, so every entry is its own row, a divider before each day.
  const changes = rows.filter((row) => row.kind !== "day");
  assertEquals(changes.length, 10_000);
  const days = rows.filter((row) => row.kind === "day");
  assertEquals(days.length, rows.length - 10_000);
  // The words a row is read with are the same each time, and as the log writes them.
  const newest = changes.at(-1);
  assert(newest !== undefined);
  assertEquals(newest.time, clockOf(NOON, true));
  assertEquals(newest.time, newest.time);
  assertEquals(newest.title, stampOf(NOON, true));
  assertEquals(newest.text, "changed 1 block");
  assertEquals(days.at(-1)?.kind === "day" && days.at(-1)?.text, "Today");
  // A time that is not one draws one divider for all such entries, never NaN.
  const broken = logRows([entry(2, { at: Number.NaN }), entry(1, { at: Number.NaN })], NOON, true);
  assertEquals(broken.filter((row) => row.kind === "day").length, 1);
});
