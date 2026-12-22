/**
 * The vault's thread index (threadIndex.ts, #262): a thread's first record names its author and
 * start, later ones move its last change and add boards, lists are latest first and filtered by
 * board, two replicas merge to one index, and anything not in its form is refused on the way in
 * and left out on the way back.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { LoroMap } from "loro-crdt";
import {
  CrdtDocument,
  MAX_THREAD_LISTING,
  readThreadIndexSchema,
  THREAD_INDEX_SCHEMA,
  type ThreadDecision,
  ThreadIndex,
  ThreadIndexError,
  type ThreadRecord,
} from "../module.ts";
import { loroOf } from "../src/crdt.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const OTHER = "01JB8Q00000000000000000XYZ";
const PLANNER = { kind: "agent", name: "Planner" } as const;

/**
 * A record of `thread` changing `board` at `at`, by the planner unless told otherwise.
 */
function record(
  thread: string,
  board: string,
  at: number,
  author: ThreadRecord["author"] = PLANNER,
): ThreadRecord {
  return { thread, board, at, author };
}

Deno.test("thread index: a thread's first record names it, later ones move it on", () => {
  const index = ThreadIndex.open();
  index.record([record("t1", BOARD, 1_000)]);
  index.record([record("t1", OTHER, 2_000), record("t1", BOARD, 1_500)]);
  assertEquals(index.get("t1"), {
    id: "t1",
    author: PLANNER,
    startedAt: 1_000,
    lastAt: 2_000,
    boards: [OTHER, BOARD],
    state: "open",
    stateAt: null,
  });
  // A record older than what is kept moves nothing back.
  index.record([record("t1", OTHER, 10)]);
  assertEquals(index.get("t1")?.lastAt, 2_000);
  assertEquals(index.get("t1")?.boards, [OTHER, BOARD]);
  assertEquals(readThreadIndexSchema(index.document), THREAD_INDEX_SCHEMA);
});

Deno.test("thread index: lists are latest first, and filter by the board a thread changed", () => {
  const index = ThreadIndex.open();
  index.record([record("old", BOARD, 1), record("new", OTHER, 3), record("mid", BOARD, 2)]);
  assertEquals(index.list().map((thread) => thread.id), ["new", "mid", "old"]);
  assertEquals(index.list(BOARD).map((thread) => thread.id), ["mid", "old"]);
  assertEquals(index.list(OTHER, 1).map((thread) => thread.id), ["new"]);
  assertEquals(index.list("01JB8Q0000000000000000NNNE"), []);
  assertEquals(index.list(null, 0), []);
  assertEquals(index.list(null, -5), []);
  // A person's edits recorded in a thread keep no author when none is given.
  index.record([record("nobody", BOARD, 4, null)]);
  assertEquals(index.get("nobody")?.author, null);
});

Deno.test("thread index: survives a snapshot round trip and opens again as it was", () => {
  const index = ThreadIndex.open();
  index.record([record("t1", BOARD, 5), record("t2", OTHER, 6)]);
  const copy = CrdtDocument.create();
  copy.import(index.document.exportSnapshot());
  assertEquals(ThreadIndex.open(copy).list(), index.list());
});

Deno.test("thread index: two replicas recording different threads merge to one index", () => {
  const first = ThreadIndex.open();
  const second = ThreadIndex.open();
  first.record([record("a", BOARD, 1)]);
  second.record([record("b", OTHER, 2, { kind: "person", name: "Sam" })]);
  first.document.import(second.document.exportSnapshot());
  second.document.import(first.document.exportSnapshot());
  assertEquals(first.list(), second.list());
  assertEquals(first.list().map((thread) => thread.id), ["b", "a"]);
});

Deno.test("thread index: boundary: the listing stops at its limit", () => {
  const index = ThreadIndex.open();
  index.record(
    Array.from({ length: MAX_THREAD_LISTING + 20 }, (_unused, at) => record(`t${at}`, BOARD, at)),
  );
  const listed = index.list(null, MAX_THREAD_LISTING + 100);
  assertEquals(listed.length, MAX_THREAD_LISTING);
  assertEquals(listed[0]?.id, `t${MAX_THREAD_LISTING + 19}`);
});

Deno.test("thread index: hostile: a record not in its form refuses the whole batch", () => {
  const index = ThreadIndex.open();
  const refused: ThreadRecord[] = [
    record("", BOARD, 1),
    record("a b", BOARD, 1),
    record("x".repeat(65), BOARD, 1),
    record("t​1", BOARD, 1),
    record("<script>", BOARD, 1),
    record("t1", "../../etc", 1),
    record("t1", "constructor", 1),
    record("t1", BOARD, -1),
    record("t1", BOARD, 1.5),
    record("t1", BOARD, Number.NaN),
    record("t1", BOARD, Number.POSITIVE_INFINITY),
    record("t1", BOARD, 1, { kind: "person", name: "  " }),
    record("t1", BOARD, 1, { kind: "person", name: "‮" }),
  ];
  for (const bad of refused) {
    const error = assertThrows(() => index.record([record("ok", BOARD, 1), bad]), ThreadIndexError);
    assertEquals(error.problem, "bad_record", JSON.stringify(bad));
  }
  assertEquals(index.list(), [], "nothing of a refused batch is kept");
});

Deno.test("thread index: security: prototype-named threads are only ever keys", async () => {
  await expectPrototypeUntouched(() => {
    const index = ThreadIndex.open();
    const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word));
    index.record(words.map((word, at) => record(word, BOARD, at + 1)));
    assertEquals(index.list().length, words.length);
    for (const word of words) assertEquals(index.get(word)?.id, word, word);
    assertEquals(index.get("__proto__.x"), null);
  });
});

Deno.test("thread index: hostile: entries not in their form are left out, never rewritten", () => {
  const index = ThreadIndex.open();
  index.record([record("good", BOARD, 1)]);
  // A damaged or hostile file. A `threads` map, which builds before vault format 3 kept, is not
  // read at all; a thread's own map with keys of the wrong form reads as without them.
  const threads = loroOf(index.document).getMap("threads");
  threads.set("not-a-map", 7);
  const old = threads.setContainer("strange", new LoroMap());
  old.set("startedAt", 1);
  old.set("lastAt", 2);
  const own = loroOf(index.document).getMap("thread:strange");
  own.set("startedAt@1", "yesterday");
  own.set("lastAt@1", 2);
  own.set("author", "<b>root</b>");
  own.set("board@../x", 1);
  loroOf(index.document).getMap("threadIds").set("strange", true);
  loroOf(index.document).getMap("threadIds").set("__proto__", true);
  index.document.commit("hostile");
  assertEquals(index.list().map((thread) => thread.id), ["good"]);
  assertEquals(index.get("strange"), null, "no start time in its form, so no thread");
  assertEquals(index.get("__proto__"), null);
  assert(threads.get("not-a-map") === 7, "the damaged entry stays as it was");
});

Deno.test("thread index: a newer schema, a broken schema or another document are refused by name", () => {
  const cases: [Record<string, unknown>, string][] = [
    [{ kind: "threads", schema: THREAD_INDEX_SCHEMA + 1 }, "newer_schema"],
    [{ kind: "threads", schema: "1" }, "bad_schema"],
    [{ kind: "threads", schema: 0 }, "bad_schema"],
    [{ kind: "board", schema: 1 }, "not_a_thread_index"],
  ];
  for (const [fields, problem] of cases) {
    const document = CrdtDocument.create();
    const meta = loroOf(document).getMap("meta");
    for (const [key, value] of Object.entries(fields)) meta.set(key, value);
    document.commit();
    const error = assertThrows(() => ThreadIndex.open(document), ThreadIndexError);
    assertEquals(error.problem, problem);
  }
});

/**
 * A thread index document at schema 1, as a build before thread states wrote it, holding
 * `records`.
 */
function schemaOneIndex(records: readonly ThreadRecord[]): CrdtDocument {
  const document = CrdtDocument.create();
  const meta = loroOf(document).getMap("meta");
  meta.set("kind", "threads");
  meta.set("schema", 1);
  document.commit("threads.created");
  // The records go in as schema 1 kept them: the same entry fields, no decision times.
  const threads = loroOf(document).getMap("threads");
  for (const each of records) {
    const entry = threads.setContainer(each.thread, new LoroMap());
    entry.set("startedAt", each.at);
    entry.set("lastAt", each.at);
    entry.setContainer("boards", new LoroMap()).set(each.board, each.at);
  }
  document.commit("threads.recorded");
  return document;
}

Deno.test("thread index: decide: a thread is accepted or discarded, the first time kept", () => {
  const index = ThreadIndex.open();
  index.record([record("t1", BOARD, 100), record("t2", BOARD, 100)]);
  assertEquals([index.get("t1")?.state, index.get("t1")?.stateAt], ["open", null]);
  const accepted = index.decide("t1", "accepted", 500);
  assertEquals([accepted.state, accepted.stateAt], ["accepted", 500]);
  // The same decision again, later, changes nothing; an earlier one moves the time back.
  assertEquals(index.decide("t1", "accepted", 900).stateAt, 500);
  assertEquals(index.decide("t1", "accepted", 400).stateAt, 400);
  // A discard wins over an accept, since it took the work back off the boards.
  const discarded = index.decide("t1", "discarded", 700);
  assertEquals([discarded.state, discarded.stateAt], ["discarded", 700]);
  assertEquals(index.get("t2")?.state, "open", "another thread is untouched");
  // The rest of the entry stays as recorded.
  assertEquals([discarded.startedAt, discarded.lastAt, discarded.boards], [100, 100, [BOARD]]);
});

Deno.test("thread index: decide: a thread not recorded yet gets an entry that starts then", () => {
  const index = ThreadIndex.open();
  const decided = index.decide("t-new", "accepted", 42);
  assertEquals(decided, {
    id: "t-new",
    author: null,
    startedAt: 42,
    lastAt: 42,
    boards: [],
    state: "accepted",
    stateAt: 42,
  });
  // Its first record then names its author and board, keeping when it started.
  index.record([record("t-new", BOARD, 50)]);
  assertEquals(index.get("t-new")?.boards, [BOARD]);
  assertEquals(index.get("t-new")?.state, "accepted");
});

Deno.test("thread index: two replicas that disagree merge to one state, in either order", () => {
  // The same decision on both devices merges to one of their two times, the same on each.
  const cases: [ThreadDecision, number, ThreadDecision, number, string, number[]][] = [
    ["accepted", 10, "discarded", 20, "discarded", [20]],
    ["discarded", 20, "accepted", 10, "discarded", [20]],
    ["accepted", 30, "accepted", 10, "accepted", [10, 30]],
    ["discarded", 30, "discarded", 10, "discarded", [10, 30]],
  ];
  for (const [firstDecision, firstAt, secondDecision, secondAt, state, stateAt] of cases) {
    const first = ThreadIndex.open();
    first.record([record("t1", BOARD, 1)]);
    const second = ThreadIndex.open(CrdtDocument.create());
    second.document.import(first.document.exportSnapshot());
    first.decide("t1", firstDecision, firstAt);
    second.decide("t1", secondDecision, secondAt);
    // Each takes in the other's change, so each sees the two arrive in a different order.
    first.document.import(second.document.exportSnapshot());
    second.document.import(first.document.exportSnapshot());
    const label = `${firstDecision} ${firstAt}, ${secondDecision} ${secondAt}`;
    assertEquals(first.get("t1"), second.get("t1"), label);
    assertEquals(first.get("t1")?.state, state, label);
    assert(stateAt.includes(first.get("t1")?.stateAt ?? -1), label);
  }
});

Deno.test("thread index: states survive a snapshot round trip", () => {
  const index = ThreadIndex.open();
  index.record([record("t1", BOARD, 1), record("t2", OTHER, 2)]);
  index.decide("t1", "accepted", 3);
  index.decide("t2", "discarded", 4);
  const copy = CrdtDocument.create();
  copy.import(index.document.exportSnapshot());
  const opened = ThreadIndex.open(copy);
  assertEquals(opened.list(), index.list());
  assertEquals(opened.list().map((thread) => thread.state), ["discarded", "accepted"]);
});

Deno.test("thread index: migration: two devices migrating at once merge to one index", () => {
  const original = schemaOneIndex([record("t1", BOARD, 5)]);
  const first = CrdtDocument.create();
  const second = CrdtDocument.create();
  first.import(original.exportSnapshot());
  second.import(original.exportSnapshot());
  ThreadIndex.open(first).decide("t1", "accepted", 9);
  ThreadIndex.open(second);
  first.import(second.exportSnapshot());
  second.import(first.exportSnapshot());
  assertEquals(readThreadIndexSchema(first), THREAD_INDEX_SCHEMA);
  assertEquals(ThreadIndex.open(first).list(), ThreadIndex.open(second).list());
  assertEquals(ThreadIndex.open(second).get("t1")?.state, "accepted");
});

Deno.test("thread index: hostile: decisions not in their form are refused and change nothing", async () => {
  const index = ThreadIndex.open();
  index.record([record("t1", BOARD, 1)]);
  const before = index.list();
  const refused: [string, string, number][] = [
    ["", "accepted", 1],
    ["a b", "accepted", 1],
    ["t".repeat(65), "accepted", 1],
    ["t\u200b1", "accepted", 1],
    ["t1", "accepted", -1],
    ["t1", "accepted", Number.NaN],
    ["t1", "accepted", 2 ** 53],
    ["t1", "accepted", 1.5],
  ];
  for (const [thread, decision, at] of refused) {
    const label = `${JSON.stringify(thread).slice(0, 20)} ${at}`;
    assertThrows(() => index.decide(thread, "accepted", at), ThreadIndexError, undefined, label);
    assertEquals(decision, "accepted");
  }
  // A decision that is not one, read from outside without a type check, is refused too.
  await expectPrototypeUntouched(() => {
    for (const word of ["open", "pending", ...PROTOTYPE_WORDS]) {
      const decide: (thread: string, decision: string, at: number) => unknown = (
        thread,
        decision,
        at,
      ) => Reflect.apply(index.decide, index, [thread, decision, at]);
      const error = assertThrows(() => decide("t1", word, 5), ThreadIndexError);
      assertEquals(error.problem, "bad_decision", word);
    }
  });
  assertEquals(index.list(), before);
});

Deno.test("thread index: hostile: decision times not in their form read as no decision", () => {
  const index = ThreadIndex.open();
  index.record([record("t1", BOARD, 1), record("t2", BOARD, 1)]);
  const first = loroOf(index.document).getMap("thread:t1");
  const second = loroOf(index.document).getMap("thread:t2");
  first.set("discardedAt@other", "yesterday");
  first.set("acceptedAt@other", 4);
  second.set("discardedAt@other", -3);
  second.set("acceptedAt@other", 1.5);
  index.document.commit("hostile");
  assertEquals([index.get("t1")?.state, index.get("t1")?.stateAt], ["accepted", 4]);
  assertEquals([index.get("t2")?.state, index.get("t2")?.stateAt], ["open", null]);
});

/**
 * Two replicas of one index, each taking in the other's changes.
 */
function mergeBoth(first: CrdtDocument, second: CrdtDocument): void {
  first.import(second.exportSnapshot());
  second.import(first.exportSnapshot());
}

Deno.test("thread index: two replicas that each make a thread's entry keep both, decision included (#832)", () => {
  for (const order of ["first", "second"] as const) {
    const first = ThreadIndex.open();
    const second = ThreadIndex.open(CrdtDocument.create());
    second.document.import(first.document.exportSnapshot());
    // Each records the same thread on its own board before they sync; the second discards it.
    first.record([record("t1", BOARD, 5)]);
    second.record([record("t1", OTHER, 6)]);
    second.decide("t1", "discarded", 7);
    if (order === "first") mergeBoth(first.document, second.document);
    else mergeBoth(second.document, first.document);
    for (const index of [first, second]) {
      const thread = index.get("t1");
      assertEquals(thread?.state, "discarded", order);
      assertEquals(thread?.stateAt, 7);
      assertEquals(thread?.boards, [OTHER, BOARD]);
      assertEquals(thread?.startedAt, 5);
      assertEquals(thread?.lastAt, 6);
    }
    assertEquals(first.list(), second.list());
  }
});

Deno.test("thread index: hostile: root maps holding the wrong types or names are left out", async () => {
  const index = ThreadIndex.open();
  index.record([record("good", BOARD, 1)]);
  await expectPrototypeUntouched(() => {
    const loro = loroOf(index.document);
    for (const word of [...PROTOTYPE_WORDS, "a b", "../x", "t".repeat(65)]) {
      loro.getMap("threadIds").set(word, true);
      loro.getMap(`thread:${word.replaceAll("/", "")}`).set("startedAt@x", 1);
      loro.getMap(`thread:${word.replaceAll("/", "")}`).set("lastAt@x", "later");
    }
    const good = loro.getMap("thread:good");
    good.set("author", "no colon");
    good.set("board@../x", 3);
    good.set(`board@${OTHER}`, "soon");
    good.set("constructor", 5);
    good.set("__proto__@x", 5);
    index.document.commit("hostile");
    assertEquals(index.list().map((thread) => thread.id), ["good"]);
    assertEquals(index.get("good")?.boards, [BOARD]);
    assertEquals(index.get("good")?.author, null);
  });
});

Deno.test("thread index: edge: a thread recorded many times keeps one value a field", () => {
  const index = ThreadIndex.open();
  for (let at = 1; at <= 2_000; at++) {
    index.record([record("t1", at % 2 === 0 ? BOARD : OTHER, at)]);
  }
  const thread = index.get("t1");
  assertEquals([thread?.startedAt, thread?.lastAt, thread?.boards], [1, 2_000, [BOARD, OTHER]]);
  // Older times recorded late move nothing back.
  index.record([record("t1", BOARD, 0)]);
  assertEquals(index.get("t1")?.lastAt, 2_000);
  assertEquals(index.get("t1")?.startedAt, 0);
});
