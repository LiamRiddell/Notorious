/**
 * @module
 * What each dot-vote request does to a board's vote (#1010, ADR-0243), apart from the actor: start
 * (one at a time, in a frame that exists, clearing old counts), place and take (a block the vote
 * takes, in its scope, dots to spare), and end or cancel (the facilitator, or any person once the
 * facilitator has left). Every refusal names its code. Hostile: block ids that are inherited
 * properties or not ids at all, frames nested past the depth looked at.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { inScope, runVote, type VoteWriter } from "../src/voteActions.ts";
import { VoteTable } from "../src/voteTable.ts";

const ANA: VoteWriter = { kind: "person", name: "Ana", session: "s1", facilitatorPresent: true };
const BEN: VoteWriter = { kind: "person", name: "Ben", session: "s2", facilitatorPresent: true };
const SCOUT: VoteWriter = { kind: "agent", name: "Scout", session: "s3", facilitatorPresent: true };

/**
 * A board with a frame `f` holding sticky `a` and a frame `g` that holds note `b`, a loose sticky
 * `c`, an image `i` and a note `n` holding nothing.
 */
function setup(): Board {
  const board = Board.create();
  board.addBlock({ id: "f", kind: "frame", x: 0, y: 0, w: 1000, h: 1000 });
  board.addBlock({ id: "g", kind: "frame", x: 600, y: 600, w: 300, h: 300, parent: "f" });
  board.addBlock({ id: "a", kind: "sticky", x: 10, y: 10, w: 100, h: 100, parent: "f" });
  board.addBlock({ id: "b", kind: "note", x: 610, y: 610, w: 100, h: 100, parent: "g" });
  board.addBlock({ id: "c", kind: "sticky", x: 2000, y: 0, w: 100, h: 100 });
  board.addBlock({ id: "n", kind: "note", x: 2000, y: 500, w: 100, h: 100 });
  board.commit();
  return board;
}

const START = {
  action: "start",
  dots: 2,
  scope: "board",
  kinds: ["sticky", "note"],
} as const;

Deno.test("vote rules: start opens a vote and a second start is refused conflict", () => {
  const board = setup();
  const table = new VoteTable();
  const first = runVote(board, table, ANA, START);
  assert(first.ok);
  assertEquals(first.write, null);
  assert(table.isOpen);
  const second = runVote(board, table, BEN, START);
  assert(!second.ok);
  assertEquals(second.code, "conflict");
  assertEquals(table.facilitator?.name, "Ana");
});

Deno.test("vote rules: a vote in a frame needs a frame that exists, and only a frame", () => {
  const board = setup();
  const table = new VoteTable();
  const gone = runVote(board, table, ANA, { ...START, scope: "nope" });
  assert(!gone.ok);
  assertEquals(gone.code, "missing");
  const notFrame = runVote(board, table, ANA, { ...START, scope: "a" });
  assert(!notFrame.ok);
  assertEquals(notFrame.code, "invalid");
  assertEquals(table.isOpen, false);
  assert(runVote(board, table, ANA, { ...START, scope: "g" }).ok);
});

Deno.test("vote rules: starting clears the counts the last vote left in its scope only", () => {
  const board = setup();
  board.setVotes("a", 3);
  board.setVotes("b", 1);
  board.setVotes("c", 4);
  board.commit();
  const table = new VoteTable();
  const started = runVote(board, table, ANA, { ...START, scope: "g" });
  assert(started.ok);
  assertEquals([...(started.write ?? [])], [["b", null]]);
  table.close();
  const whole = runVote(board, table, ANA, START);
  assert(whole.ok);
  assertEquals([...(whole.write ?? [])].sort(), [["a", null], ["b", null], ["c", null]]);
});

Deno.test("vote rules: a dot goes on a block the vote takes, inside its scope, while dots last", () => {
  const board = setup();
  const table = new VoteTable();
  runVote(board, table, ANA, { ...START, scope: "f", kinds: ["sticky"] });
  const refused = (block: string, code: string, writer = BEN) => {
    const outcome = runVote(board, table, writer, { action: "place", block });
    assert(!outcome.ok, block);
    assertEquals(outcome.code, code, block);
  };
  refused("nope", "missing");
  refused("b", "invalid"); // a note, and the vote takes stickies
  refused("c", "invalid"); // a sticky outside the frame
  refused("f", "invalid"); // a frame
  const first = runVote(board, table, BEN, { action: "place", block: "a" });
  assert(first.ok);
  assertEquals(first.note, "1 dots left");
  assert(runVote(board, table, BEN, { action: "place", block: "a" }).ok);
  refused("a", "conflict");
  // The agent has dots of its own.
  assert(runVote(board, table, SCOUT, { action: "place", block: "a" }).ok);
});

Deno.test("vote rules: a dot in a nested frame counts for the outer frame's vote", () => {
  const board = setup();
  const table = new VoteTable();
  runVote(board, table, ANA, { ...START, scope: "f" });
  assert(runVote(board, table, BEN, { action: "place", block: "b" }).ok);
  assertEquals(inScope(board, "f", "b"), true);
  assertEquals(inScope(board, "g", "a"), false);
  assertEquals(inScope(board, "board", "c"), true);
});

Deno.test("vote rules: taking back needs a dot on that block, and no vote refuses missing", () => {
  const board = setup();
  const table = new VoteTable();
  const none = runVote(board, table, BEN, { action: "place", block: "a" });
  assert(!none.ok);
  assertEquals(none.code, "missing");
  runVote(board, table, ANA, START);
  const empty = runVote(board, table, BEN, { action: "take", block: "a" });
  assert(!empty.ok);
  assertEquals(empty.code, "conflict");
  runVote(board, table, BEN, { action: "place", block: "a" });
  const back = runVote(board, table, BEN, { action: "take", block: "a" });
  assert(back.ok);
  assertEquals(back.note, "2 dots left");
});

Deno.test("vote rules: ending writes each block's total and drops dots on removed blocks", () => {
  const board = setup();
  const table = new VoteTable();
  runVote(board, table, ANA, START);
  runVote(board, table, ANA, { action: "place", block: "a" });
  runVote(board, table, BEN, { action: "place", block: "a" });
  runVote(board, table, BEN, { action: "place", block: "c" });
  board.removeBlock("c");
  board.commit();
  const ended = runVote(board, table, ANA, { action: "end" });
  assert(ended.ok);
  assertEquals([...(ended.write ?? [])], [["a", 2]]);
  assertEquals(ended.note, "vote ended: 2 dots on 1 blocks");
  assertEquals(table.isOpen, false);
});

Deno.test("vote rules: a vote nobody placed a dot in ends with nothing to write", () => {
  const board = setup();
  const table = new VoteTable();
  runVote(board, table, ANA, START);
  const ended = runVote(board, table, ANA, { action: "end" });
  assert(ended.ok);
  assertEquals(ended.write, null);
});

Deno.test("vote rules: only the facilitator ends it, or a person once they have left", () => {
  const board = setup();
  const table = new VoteTable();
  runVote(board, table, ANA, START);
  runVote(board, table, BEN, { action: "place", block: "a" });
  for (const action of ["end", "cancel"] as const) {
    const refused = runVote(board, table, BEN, { action });
    assert(!refused.ok);
    assertEquals(refused.code, "not_allowed");
  }
  // An agent is not enough even once the facilitator has left; a person is.
  const agent = runVote(board, table, { ...SCOUT, facilitatorPresent: false }, { action: "end" });
  assert(!agent.ok);
  assertEquals(agent.code, "not_allowed");
  const taken = runVote(board, table, { ...BEN, facilitatorPresent: false }, { action: "end" });
  assert(taken.ok);
  assertEquals([...(taken.write ?? [])], [["a", 1]]);
  const nothing = runVote(board, table, ANA, { action: "end" });
  assert(!nothing.ok);
  assertEquals(nothing.code, "missing");
});

Deno.test("vote rules: canceling writes nothing and drops the dots", () => {
  const board = setup();
  const table = new VoteTable();
  runVote(board, table, ANA, START);
  runVote(board, table, BEN, { action: "place", block: "a" });
  const canceled = runVote(board, table, ANA, { action: "cancel" });
  assert(canceled.ok);
  assertEquals(canceled.write, null);
  assertEquals(table.tally().size, 0);
});

Deno.test("vote rules: hostile block ids are refused missing and reach no property", async () => {
  const board = setup();
  const table = new VoteTable();
  runVote(board, table, ANA, START);
  await expectPrototypeUntouched(() => {
    const hostile = [...PROTOTYPE_WORDS, "", " ", "a b", "a\n", "<script>", "a".repeat(500), "‮a"];
    for (const block of hostile) {
      for (const action of ["place", "take"] as const) {
        const outcome = runVote(board, table, BEN, { action, block });
        assert(!outcome.ok, block);
        assert(
          outcome.code === "missing" || outcome.code === "conflict",
          `${block} ${outcome.code}`,
        );
      }
    }
  });
});

Deno.test("vote rules: frames nested past the depth looked at are outside the scope", () => {
  const board = Board.create();
  board.addBlock({ id: "top", kind: "frame", x: 0, y: 0, w: 100, h: 100 });
  let parent = "top";
  for (let level = 0; level < 5; level++) {
    const id = `f${level}`;
    board.addBlock({ id, kind: "frame", x: 0, y: 0, w: 50, h: 50, parent });
    parent = id;
  }
  board.addBlock({ id: "leaf", kind: "sticky", x: 0, y: 0, w: 10, h: 10, parent });
  board.commit();
  assertEquals(inScope(board, "top", "leaf"), true);
  assertEquals(inScope(board, "f4", "top"), false);
});
