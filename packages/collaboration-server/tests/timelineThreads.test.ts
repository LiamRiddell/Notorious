/**
 * @module
 * The replay timeline names each change's thread (#452): every entry carries the thread its
 * commit message names, or null for a person's edit, the board's creation or a change from an
 * older build, and a timeline narrows to one thread, alone or with an author filter. A thread
 * a commit message names that is not a thread id reads as no thread; a filter that is not one
 * is refused by name; and a thread named after an inherited property is only a name.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { Board, BoardHistoryReader } from "@notorious/model";
import { type ErrorReply, parseReplayReply, type ReplayReply } from "@notorious/protocol";
import { writeCommitMessage } from "../src/commitMessage.ts";
import { ReplayIndex } from "../src/replayIndex.ts";
import { ReplayHost } from "../module.ts";

const BOARD = "01JB8Q00000000000000000BEN";
const THREAD_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * A board with one change by each writer in `writers`: a thread id is an agent working in that
 * thread, null is the person.
 */
function boardBy(writers: readonly (string | null)[]): Board {
  const board = Board.create();
  writers.forEach((thread, step) => {
    board.addBlock({ id: `n${step}`, kind: "note", x: step * 10, y: 0, w: 10, h: 10 });
    const author = thread === null
      ? { kind: "person" as const, name: "Sam" }
      : { kind: "agent" as const, name: `Agent ${thread}` };
    board.commit(writeCommitMessage(author, null, thread, step + 1));
  });
  return board;
}

/**
 * `board`'s whole history as a replay index.
 */
function indexOf(board: Board): ReplayIndex {
  const reader = BoardHistoryReader.open(board.document.exportSnapshot());
  const index = new ReplayIndex();
  while (!reader.done) for (const change of reader.read(500)) index.add(change);
  reader.free();
  return index;
}

/**
 * A host whose later work runs when the test drains it, and what it answered.
 */
function manualHost() {
  const replies: (ReplayReply | ErrorReply)[] = [];
  const queue: (() => void)[] = [];
  const host = new ReplayHost((reply) => replies.push(reply), (work) => queue.push(work));
  const drain = () => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) next();
  };
  return { host, replies, drain };
}

Deno.test("timeline threads: each entry names its change's thread, or null outside one", () => {
  const index = indexOf(boardBy(["t-a", null, "t-b", "t-a"]));
  const entries = index.entries(0, 100, null);
  // The board's first change is its creation, which no thread made.
  const threads = entries.map((entry) => entry.thread);
  assertEquals(threads.slice(-4), ["t-a", null, "t-b", "t-a"]);
  assert(threads.slice(0, -4).every((thread) => thread === null));
  // What each entry says agrees with what the index answers for the change.
  for (const entry of entries) assertEquals(entry.thread, index.changeAt(entry.index)?.thread);
});

Deno.test("timeline threads: a timeline narrows to one thread, alone or with an author", () => {
  const index = indexOf(boardBy(["t-a", null, "t-b", "t-a", null]));
  const onlyA = index.entries(0, 100, null, "t-a");
  assertEquals(onlyA.length, 2);
  assert(onlyA.every((entry) => entry.thread === "t-a"));
  // Paging walks from `from` and counts only what matches.
  const total = index.length;
  assertEquals(index.entries(onlyA[0]?.index ?? 0, 1, null, "t-a").length, 1);
  assertEquals(index.entries(total - 1, 100, null, "t-a"), []);
  // An author filter and a thread filter both have to match.
  const agentInB = index.entries(0, 100, { kind: "agent", name: null }, "t-b");
  assertEquals(agentInB.map((entry) => entry.thread), ["t-b"]);
  assertEquals(index.entries(0, 100, { kind: "person", name: null }, "t-b"), []);
  // No filter is every change, as before.
  assertEquals(index.entries(0, 100, null, null).length, total);
  // A thread no change was made in finds nothing.
  assertEquals(index.entries(0, 100, null, "t-none"), []);
});

Deno.test("hostile: a commit message naming no thread id reads as no thread", () => {
  const board = Board.create();
  const hostile: unknown[] = [
    ...TEXT_EDGES.filter((text) => !THREAD_ID.test(text)),
    "x".repeat(65),
    "t​1",
    "t‮1",
    "<script>alert(1)</script>",
    "../t-1",
    5,
    null,
    true,
    ["t-1"],
    { id: "t-1" },
  ];
  hostile.forEach((thread, step) => {
    board.addBlock({ id: `n${step}`, kind: "note", x: step, y: 0, w: 10, h: 10 });
    board.commit(
      JSON.stringify({ author: { kind: "agent", name: "Bot" }, note: null, thread, step }),
    );
  });
  // A message that is not JSON, or an array, names nothing either.
  board.moveBlock("n0", 50, 0);
  board.commit('{"thread": "t-1"');
  board.moveBlock("n0", 60, 0);
  board.commit('["t-1"]');
  const entries = indexOf(board).entries(0, 1_000, null);
  assert(entries.length >= hostile.length + 2);
  assert(entries.every((entry) => entry.thread === null), "no hostile thread reads as one");
});

Deno.test("hostile: a thread named after an inherited property is only a name", async () => {
  const words = PROTOTYPE_WORDS.filter((word) => THREAD_ID.test(word));
  assert(words.length > 0);
  await expectPrototypeUntouched(() => {
    const index = indexOf(boardBy(["t-a", ...words]));
    for (const word of words) {
      const found = index.entries(0, 100, null, word);
      assertEquals(found.map((entry) => entry.thread), [word], word);
    }
    // On a board where no change was made in such a thread, the name finds nothing.
    const plain = indexOf(boardBy(["t-a"]));
    for (const word of words) assertEquals(plain.entries(0, 100, null, word), [], word);
  });
});

Deno.test("timeline threads: the history worker answers a thread's page, and refuses a bad filter by name", () => {
  const { host, replies, drain } = manualHost();
  const bytes = boardBy(["t-a", null, "t-a", "t-b"]).document.exportSnapshot();
  host.receive({ type: "replay.open", id: 1, session: "r1", board: BOARD, state: bytes }, 1);
  drain();
  assertEquals(replies.shift()?.type, "replay.opened");
  const timeline = { type: "replay.timeline", session: "r1", from: 0, limit: 100, author: null };
  host.receive({ ...timeline, id: 2, thread: "t-a" }, 2);
  const page = replies.shift();
  assert(page?.type === "replay.timeline", JSON.stringify(page));
  assert(parseReplayReply(page).ok, "the page reads back through the validator");
  assertEquals(page.entries.map((entry) => entry.thread), ["t-a", "t-a"]);
  // The total counts every change, whatever the filter.
  assert(page.total >= 4);
  for (const thread of ["", "a b", "<script>", "x".repeat(65), "t​1", 7, ["t-a"]]) {
    host.receive({ ...timeline, id: 3, thread }, 3);
    const refused = replies.shift();
    assert(refused?.type === "error", `thread ${String(thread)}`);
    assertEquals(refused.code, "invalid_message");
    assert(refused.message.includes("thread"), refused.message);
  }
  // Leaving the filter out of the worker's request is refused too: the core always says.
  host.receive({ ...timeline, id: 4 }, 4);
  assertEquals(replies.shift()?.type, "error");
});
