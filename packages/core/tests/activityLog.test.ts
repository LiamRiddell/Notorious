/**
 * A vault's activity stream (activityLog.ts, #262): changes are numbered in the order they
 * arrive and kept up to a limit, the latest are the topic's snapshot, filters match by board,
 * thread, writer and name and page back with `before`, and a board worker's report is read
 * through its schema, refusing anything it does not describe.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { ActivityChange } from "@notorious/protocol";
import {
  ACTIVITY_SNAPSHOT_ENTRIES,
  type ActivityFilter,
  ActivityLog,
  MAX_ACTIVITY,
  mergeThreads,
  readActivityMessage,
  threadRecordsOf,
} from "../src/activityLog.ts";

const BOARD = "01J00000000000000000000000";
const OTHER = "01J00000000000000000000001";

/**
 * A change on `board` by `name`, in `thread`.
 */
function change(
  seq: number,
  options: { board?: string; name?: string; kind?: "person" | "agent"; thread?: string | null } =
    {},
): ActivityChange {
  return {
    board: options.board ?? BOARD,
    seq,
    at: 1_000 + seq,
    author: { kind: options.kind ?? "agent", name: options.name ?? "Planner" },
    thread: options.thread === undefined ? "t1" : options.thread,
    note: null,
    blocks: [`n${seq}`],
    blockCount: 1,
    counts: {
      blocks: { added: 0, changed: 1, removed: 0 },
      connectors: { added: 0, changed: 0, removed: 0 },
    },
  };
}

/**
 * A filter matching everything, with `fields` set.
 */
function filter(fields: Partial<ActivityFilter> = {}): ActivityFilter {
  return {
    board: null,
    thread: null,
    writer: null,
    name: null,
    before: null,
    limit: 500,
    ...fields,
  };
}

Deno.test("activity log: changes are numbered in order and the latest come back newest last", () => {
  const log = new ActivityLog();
  const added = log.add([change(1), change(2)]);
  assertEquals(added.map((entry) => entry.id), [1, 2]);
  log.add([change(3)]);
  assertEquals(log.latest().map((entry) => entry.seq), [1, 2, 3]);
  assertEquals(log.latest(2).map((entry) => entry.id), [2, 3]);
  assertEquals(log.size, 3);
  assertEquals(ACTIVITY_SNAPSHOT_ENTRIES, 200);
});

Deno.test("activity log: boundary: past the limit the oldest go, and ids keep growing", () => {
  const log = new ActivityLog(3);
  log.add([change(1), change(2), change(3), change(4)]);
  assertEquals(log.latest().map((entry) => entry.id), [2, 3, 4]);
  // A batch larger than the whole stream keeps its newest entries.
  const added = log.add(Array.from({ length: 5 }, (_unused, index) => change(10 + index)));
  assertEquals(added.map((entry) => entry.id), [7, 8, 9]);
  assertEquals(log.size, 3);
  // A limit that is not a whole number above zero falls back to the default.
  for (const limit of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(new ActivityLog(limit).limit, MAX_ACTIVITY, String(limit));
  }
  assertEquals(new ActivityLog().latest(0), []);
  assertEquals(new ActivityLog().latest(-1), []);
});

Deno.test("activity log: filters match by board, thread, writer and name, newest first", () => {
  const log = new ActivityLog();
  log.add([
    change(1, { thread: "t1" }),
    change(2, { board: OTHER, thread: "t1" }),
    change(3, { kind: "person", name: "Sam", thread: null }),
    change(4, { thread: "t2", name: "Writer" }),
  ]);
  const seqs = (fields: Partial<ActivityFilter>) =>
    log.list(filter(fields)).map((entry) => entry.seq);
  assertEquals(seqs({}), [4, 3, 2, 1]);
  assertEquals(seqs({ board: OTHER }), [2]);
  assertEquals(seqs({ thread: "t1" }), [2, 1]);
  assertEquals(seqs({ writer: "person" }), [3]);
  assertEquals(seqs({ writer: "agent", name: "Writer" }), [4]);
  assertEquals(seqs({ before: 3 }), [2, 1]);
  assertEquals(seqs({ limit: 2 }), [4, 3]);
  assertEquals(seqs({ board: BOARD, thread: "t1" }), [1]);
  assertEquals(seqs({ name: "nobody" }), []);
  assertEquals(log.threadsOn(BOARD), ["t2", "t1"]);
  assertEquals(log.threadsOn(OTHER), ["t1"]);
  assertEquals(log.threadsOn(null), ["t2", "t1"]);
});

Deno.test("activity log: the boards a thread changed, most recent first, each once", () => {
  const log = new ActivityLog();
  assertEquals(log.boardsOf("t1"), [], "an empty stream knows no boards");
  log.add([
    change(1, { thread: "t1" }),
    change(2, { board: OTHER, thread: "t1" }),
    change(3, { thread: "t1" }),
    change(4, { board: OTHER, kind: "person", name: "Sam", thread: null }),
    change(5, { board: OTHER, thread: "t2" }),
  ]);
  assertEquals(log.boardsOf("t1"), [BOARD, OTHER]);
  assertEquals(log.boardsOf("t2"), [OTHER]);
  // A person's own edits name no thread, and no thread is called by an empty name.
  assertEquals(log.boardsOf(""), []);
  assertEquals(log.boardsOf("nobody"), []);
});

Deno.test("activity log: a thread's boards past the stream's limit are forgotten", () => {
  const log = new ActivityLog(2);
  log.add([change(1, { board: OTHER }), change(2), change(3)]);
  assertEquals(log.boardsOf("t1"), [BOARD]);
});

Deno.test("activity log: paging back with before reaches every entry exactly once", () => {
  const log = new ActivityLog();
  log.add(Array.from({ length: 25 }, (_unused, index) => change(index + 1)));
  const seen: number[] = [];
  let before: number | null = null;
  for (let page = 0; page < 10; page++) {
    const entries = log.list(filter({ before, limit: 10 }));
    if (entries.length === 0) break;
    seen.push(...entries.map((entry) => entry.id));
    before = entries.at(-1)?.id ?? null;
  }
  assertEquals(seen, Array.from({ length: 25 }, (_unused, index) => 25 - index));
});

Deno.test("activity log: security: prototype-shaped thread ids and names are only ever text", async () => {
  await expectPrototypeUntouched(() => {
    const log = new ActivityLog();
    const ids = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word));
    log.add(ids.map((word, index) => change(index + 1, { thread: word, name: word })));
    for (const word of ids) {
      assertEquals(log.list(filter({ thread: word })).length, 1, word);
      assertEquals(log.list(filter({ name: word })).length, 1, word);
    }
    assertEquals(log.threadsOn(BOARD).length, ids.length);
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(log.boardsOf(word), ids.includes(word) ? [BOARD] : [], word);
    }
  });
});

Deno.test("activity report: a board worker's report is read through its schema", () => {
  const message = { type: "board.activity", board: BOARD, changes: [change(1), change(2)] };
  assertEquals(readActivityMessage(message, BOARD)?.map((read) => read.seq), [1, 2]);
  // Text shaped like markup is kept as text, never read as anything else.
  const markup = { ...change(3), note: "<img src=x onerror=alert(1)>", blocks: ["n3"] };
  const read = readActivityMessage({ ...message, changes: [markup] }, BOARD);
  assertEquals(read?.[0]?.note, "<img src=x onerror=alert(1)>");
});

Deno.test("activity report: hostile: anything else is refused whole", async () => {
  const good = { type: "board.activity", board: BOARD, changes: [change(1)] };
  // Each refused report differs from a good one in one way: its board, a change, its size or
  // its type; none of them reach Object.prototype.
  await expectPrototypeUntouched(() => {
    const refused: unknown[] = [
      null,
      "board.activity",
      [],
      { ...good, board: OTHER },
      { ...good, changes: [change(1, { board: OTHER })] },
      { ...good, extra: true },
      { ...good, changes: [{ ...change(1), thread: "a b" }] },
      { ...good, changes: [{ ...change(1), thread: "x".repeat(65) }] },
      { ...good, changes: [{ ...change(1), blocks: Array.from({ length: 51 }, () => "n1") }] },
      { ...good, changes: [{ ...change(1), seq: -1 }] },
      { ...good, changes: [{ ...change(1), at: Number.NaN }] },
      { ...good, changes: [{ ...change(1), author: { kind: "admin", name: "x" } }] },
      { ...good, changes: Array.from({ length: 1_001 }, (_unused, index) => change(index)) },
      { type: "board.summary", board: BOARD, summary: {}, edited: true },
      JSON.parse(`{"type":"board.activity","board":"${BOARD}","changes":[],"__proto__":{"x":1}}`),
    ];
    for (const value of refused) {
      assertEquals(readActivityMessage(value, BOARD), null, JSON.stringify(value)?.slice(0, 80));
    }
  });
  assert(readActivityMessage(good, BOARD) !== null);
});

Deno.test("thread records: one per thread and board, at its latest change, and none for a person", () => {
  const records = threadRecordsOf([
    change(1, { thread: "t1" }),
    change(2, { thread: "t1" }),
    change(3, { board: OTHER, thread: "t1" }),
    change(4, { kind: "person", name: "Sam", thread: null }),
    change(5, { thread: "t2", name: "Writer" }),
  ]);
  assertEquals(records.map((record) => [record.thread, record.board, record.at]), [
    ["t1", BOARD, 1_002],
    ["t1", OTHER, 1_003],
    ["t2", BOARD, 1_005],
  ]);
  assertEquals(records[2]?.author, { kind: "agent", name: "Writer" });
  assertEquals(threadRecordsOf([]), []);
  // Changes reported out of order keep the latest time.
  assertEquals(threadRecordsOf([change(9), change(3)]).map((record) => record.at), [1_009]);
});

Deno.test("thread records: security: prototype-named threads are only ever keys", async () => {
  await expectPrototypeUntouched(() => {
    const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word));
    const records = threadRecordsOf(
      words.map((word, index) => change(index + 1, { thread: word })),
    );
    assertEquals(records.map((record) => record.thread), words);
  });
});

Deno.test("merge threads: the stream's first, then the vault's, without repeats, up to the limit", () => {
  assertEquals(mergeThreads(["t3", "t1"], ["t1", "t2", "t0"], 10), ["t3", "t1", "t2", "t0"]);
  assertEquals(mergeThreads([], ["t1"], 10), ["t1"]);
  assertEquals(mergeThreads(["t1", "t2"], ["t3"], 2), ["t1", "t2"]);
  assertEquals(mergeThreads(["t1"], ["t2"], 0), []);
  assertEquals(mergeThreads(["t1"], ["t2"], -1), []);
});
