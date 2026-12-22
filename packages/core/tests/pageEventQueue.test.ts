/**
 * @module
 * A page's queue of events (../src/pageEventQueue.ts) and the board's coalescing
 * (../src/boardEventCoalescing.ts, ../src/boardPatchMerge.ts), #1444: a block moved a hundred
 * times before the page asks waits once at its last place; every topic's events still reach the
 * page in the order of their numbers; nothing handed out changes; a snapshot holds merging back;
 * and hostile names, data the core never routed and a queue past its limit are each met honestly.
 */
import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { Block } from "@notorious/model";
import type { CoreEvent } from "@notorious/protocol";
import { ownField } from "@notorious/validation";
import { BOARD_COALESCING, rememberPatch } from "../src/boardEventCoalescing.ts";
import { BoardPatchMerger, mergeBoardPatches } from "../src/boardPatchMerge.ts";
import type { BoardPatch } from "../src/boardView.ts";
import { NO_COALESCING, PageEventQueue } from "../src/pageEventQueue.ts";

/**
 * A note as the board reads it, at `x`.
 */
function note(id: string, x = 0): Block {
  return {
    id,
    kind: "note",
    x,
    y: 0,
    w: 320,
    h: 180,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    style: {},
    z: "",
    locked: false,
    lockedBy: null,
  };
}

/**
 * A patch of board `b` numbered `seq`, remembered as the core remembers what it routes.
 */
function patch(seq: number, blocks: Block[] = [], removed: string[] = []): BoardPatch {
  const made: BoardPatch = {
    board: "b",
    seq,
    blocks,
    removed,
    removedBy: [],
    connectors: [],
    disconnected: [],
  };
  rememberPatch(made);
  return made;
}

/**
 * An event of the board topic numbered `seq`.
 */
function event(seq: number, name: string, data: unknown, topic = "board/b"): CoreEvent {
  return { type: "event", topic, seq, name, data };
}

/**
 * A queue as the page bridge makes one.
 */
function queue(limit = 10_000): PageEventQueue {
  return new PageEventQueue(limit, BOARD_COALESCING);
}

/**
 * The x of `id` in a patch event's data.
 */
function xOf(data: unknown, id: string): unknown {
  const blocks = ownField(data, "blocks");
  if (!Array.isArray(blocks)) return undefined;
  return ownField(blocks.find((block) => ownField(block, "id") === id), "x");
}

Deno.test("page queue: a block moved a hundred times before the page asks waits once, at its last place", () => {
  const events = queue();
  for (let seq = 1; seq <= 100; seq++) {
    events.push(event(seq, "board.patch", patch(seq, [note("n1", seq)])));
  }
  assertEquals(events.size, 1);
  const { events: sent, restart } = events.after(0);
  assertEquals(restart, false);
  assertEquals(sent.length, 1);
  assertEquals([sent[0]?.seq, xOf(sent[0]?.data, "n1")], [100, 100]);
  assertEquals(events.cursor, 100, "every event still takes its own cursor");
});

Deno.test("page queue: what the page was handed never changes, and what follows waits anew", () => {
  const events = queue();
  events.push(event(1, "board.patch", patch(1, [note("n1", 1)])));
  const first = events.after(0).events;
  events.push(event(2, "board.patch", patch(2, [note("n1", 2)])));
  events.push(event(3, "board.patch", patch(3, [note("n1", 3)])));
  // An answer that was lost is asked for again from the same cursor and answered the same.
  const again = events.after(0).events;
  assertStrictEquals(again[0], first[0]);
  assertEquals(again.map((one) => [one.seq, xOf(one.data, "n1")]), [[1, 1], [3, 3]]);
});

Deno.test("page queue: each topic's events reach the page in the order of their numbers", () => {
  const events = queue();
  events.push(event(1, "board.patch", patch(1, [note("a")])));
  events.push(event(2, "board.locks", { board: "b", locks: [{ block: "a" }] }));
  events.push(event(1, "app.changed", {}, "app"));
  events.push(event(3, "board.patch", patch(3, [note("b")])));
  events.push(event(4, "board.locks", { board: "b", locks: [] }));
  events.push(event(5, "board.presence", { board: "b", presence: [] }));
  events.push(event(6, "board.presence", { board: "b", presence: [{ session: "s2" }] }));
  const sent = events.after(0).events;
  const board = sent.filter((one) => one.topic === "board/b");
  assertEquals(board.map((one) => [one.seq, one.name]), [
    [3, "board.patch"],
    [4, "board.locks"],
    [6, "board.presence"],
  ]);
  assertEquals(ownField(board[0]?.data, "blocks"), [note("a"), note("b")]);
  assertEquals(ownField(board[2]?.data, "presence"), [{ session: "s2" }]);
  assertEquals(sent.filter((one) => one.topic === "app").length, 1);
});

Deno.test("page queue: a snapshot or a reload holds merging back, and each note keeps its own results", () => {
  const events = queue();
  events.push(event(1, "board.patch", patch(1, [note("a", 1)])));
  events.push(event(2, "board.snapshot", { board: "b" }));
  events.push(event(3, "board.patch", patch(3, [note("a", 3)])));
  events.push(event(4, "board.reloaded", { board: "b" }));
  events.push(event(5, "board.patch", patch(5, [note("a", 5)])));
  events.push(event(6, "board.results", { board: "b", results: { block: "a", lines: [1] } }));
  events.push(event(7, "board.results", { board: "b", results: { block: "c", lines: [] } }));
  events.push(event(8, "board.results", { board: "b", results: { block: "a", lines: [2] } }));
  assertEquals(events.after(0).events.map((one) => [one.seq, one.name]), [
    [1, "board.patch"],
    [2, "board.snapshot"],
    [3, "board.patch"],
    [4, "board.reloaded"],
    [5, "board.patch"],
    [7, "board.results"],
    [8, "board.results"],
  ]);
});

Deno.test("page queue: an event numbered before the one waiting is queued as it came", () => {
  // A topic followed again resends what the page missed, numbered as the first time.
  const events = queue();
  events.push(event(10, "board.patch", patch(10, [note("a", 10)])));
  events.push(event(6, "board.patch", patch(6, [note("a", 6)])));
  events.push(event(7, "board.patch", patch(7, [note("a", 7)])));
  const sent = events.after(0).events;
  assertEquals(sent.map((one) => [one.seq, xOf(one.data, "a")]), [[10, 10], [7, 7]]);
});

Deno.test("page queue: a merge waiting when an older event comes is handed out as one patch", () => {
  // Patches 9 and 10 wait merged; the topic followed again resends 6 and 7 after them.
  const events = queue();
  for (const seq of [9, 10, 6, 7]) {
    events.push(event(seq, "board.patch", patch(seq, [note("a", seq)])));
  }
  const sent = events.after(0).events;
  assertEquals(sent.map((one) => [one.seq, xOf(one.data, "a")]), [[10, 10], [7, 7]]);
  for (const one of sent) assert(!(one.data instanceof BoardPatchMerger), "a patch, not a merge");
});

Deno.test("page queue: past its limit the oldest go, a page behind them starts over, and nothing merges into them", () => {
  const events = new PageEventQueue(10, NO_COALESCING);
  for (let seq = 1; seq <= 25; seq++) events.push(event(seq, "app.changed", {}, "app"));
  assertEquals(events.size, 10);
  assertEquals(events.after(14).restart, true);
  assertEquals(events.after(15).restart, false);
  assertEquals(events.after(25), { events: [], restart: false });
  // A patch waiting when it is pushed out of the queue takes no merge after.
  const small = new PageEventQueue(2, BOARD_COALESCING);
  small.push(event(1, "board.patch", patch(1, [note("a", 1)])));
  small.push(event(1, "app.changed", {}, "app"));
  small.push(event(2, "app.changed", {}, "app"));
  small.push(event(2, "board.patch", patch(2, [note("a", 2)])));
  const sent = small.after(0);
  assertEquals(sent.restart, true);
  assertEquals(sent.events.map((one) => [one.name, one.seq]), [["app.changed", 2], [
    "board.patch",
    2,
  ]]);
});

Deno.test("page queue: hostile: prototype names, data the core never routed and odd results merge safely or not at all", async () => {
  await expectPrototypeUntouched(() => {
    const events = queue();
    for (const word of PROTOTYPE_WORDS) {
      events.push(event(1, "board.patch", patch(1, [note(word, 1)]), `board/${word}`));
      events.push(event(2, "board.patch", patch(2, [note(word, 2)]), `board/${word}`));
      events.push(event(3, word, {}, `board/${word}`));
      events.push(event(4, "board.results", { results: { block: word } }, `board/${word}`));
      events.push(event(5, "board.results", { results: { block: word } }, `board/${word}`));
    }
    const sent = events.after(0).events;
    assertEquals(sent.length, PROTOTYPE_WORDS.length * 3);
    // A patch-named event whose data the core never routed is never merged by guesswork.
    const strange = queue();
    strange.push(event(1, "board.patch", { blocks: [note("a", 1)] }));
    strange.push(event(2, "board.patch", { blocks: [note("a", 2)] }));
    assertEquals(strange.after(0).events.length, 2);
    // Results that name no note are held as they came, and hold merging back.
    const odd = queue();
    for (
      const [seq, data] of [[1, null], [2, { results: 5 }], [3, { results: { block: 7 } }]] as const
    ) {
      odd.push(event(seq, "board.results", data));
    }
    assertEquals(odd.after(0).events.length, 3);
  });
});

Deno.test("page queue: oversized: 10,000 patches of one block each wait as one patch of 10,000", () => {
  const events = queue();
  for (let seq = 1; seq <= 10_000; seq++) {
    events.push(event(seq, "board.patch", patch(seq, [note(`n${seq}`, seq)])));
  }
  const sent = events.after(0).events;
  assertEquals(sent.length, 1);
  const blocks = ownField(sent[0]?.data, "blocks");
  assert(Array.isArray(blocks));
  assertEquals(blocks.length, 10_000);
});

Deno.test("merged board patches: removals, who removed, others' changes, whole fields and comments", () => {
  const ana = { kind: "person", name: "Ana" } as const;
  const thread = (id: string) => ({
    id,
    anchor: { type: "board", x: 0, y: 0 } as const,
    createdBy: ana,
    messages: [{ id: "m1", author: ana, text: id, createdAt: 1, mentions: [] }],
  });
  const one: BoardPatch = {
    ...patch(1, [note("a", 1), note("b", 1)]),
    changedByOthers: ["a", "b"],
    startView: { x: 0, y: 0, w: 800, h: 600 },
    comments: [thread("t1")],
    tags: [],
  };
  const two: BoardPatch = {
    ...patch(2, [note("c")], ["b"]),
    removedBy: [{ block: "b", name: "Ben", yours: false }],
    startView: null,
    background: "gray",
    commentsRemoved: ["t1"],
    layers: [],
  };
  const three: BoardPatch = { ...patch(3, [note("b", 3)]), commentReads: [] };
  const merged = mergeBoardPatches([one, two]);
  assertEquals(merged?.seq, 2);
  assertEquals(merged?.blocks.map((block) => block.id), ["a", "c"]);
  assertEquals([merged?.removed, merged?.removedBy], [["b"], [{
    block: "b",
    name: "Ben",
    yours: false,
  }]]);
  assertEquals(merged?.changedByOthers, ["a"], "b was taken away after");
  assertEquals([merged?.startView, merged?.background, merged?.tags, merged?.layers], [
    null,
    "gray",
    [],
    [],
  ]);
  assertEquals([merged?.comments, merged?.commentsRemoved], [undefined, ["t1"]]);
  // Brought back after it was taken away, a block is no longer removed, nor its remover named.
  const back = mergeBoardPatches([one, two, three]);
  assertEquals([back?.removed, back?.removedBy, back?.commentReads], [[], [], []]);
  assertEquals(mergeBoardPatches([]), null);
  assertStrictEquals(mergeBoardPatches([one]), one);
});
