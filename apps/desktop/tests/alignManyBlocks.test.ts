/**
 * @module
 * Aligning, distributing and tidying a large selection (#1737, design specification 4.21): two
 * thousand blocks are lined up as one change that one undo takes back, named for the undo toast by
 * the command's title ("Align blocks", as 4.11.1 names a step), and refused whole for a block that
 * is gone or a list that is too long; the board stays one change however many blocks move.
 */
import { assert, assertEquals } from "@std/assert";
import type { CommandCall } from "@notorious/protocol";
import { seeded } from "./everyKindBoard.ts";
import { assertFasterThan } from "#test-kit";

const MANY = 2_000;
const ids = Array.from({ length: MANY }, (_, at) => `m${at}`);

/**
 * The calls that add `MANY` stickies at a scattered left edge, 250 apart across and 100 down.
 */
function additions(): CommandCall[] {
  return ids.map((id, at) => ({
    command: "board.block.add",
    input: {
      block: {
        id,
        kind: "sticky",
        x: 20_000 + (at % 40) * 250 + (at % 7),
        y: 20_000 + Math.floor(at / 40) * 300,
        w: 200,
        h: 200,
      },
    },
  }));
}

Deno.test("align many: two thousand blocks line up as one change one undo takes back, named by its title", () => {
  const board = seeded("sticky");
  // Two runs, each within what one change holds.
  for (const part of [additions().slice(0, 1_000), additions().slice(1_000)]) {
    assert(board.run(part)?.type === "done", "the stickies are made");
  }
  const before = board.state();
  const started = performance.now();
  const done = board.run([{ command: "board.block.align", input: { ids, edge: "left" } }]);
  const took = performance.now() - started;
  assert(done?.type === "done", "the align is accepted");
  assert(done.seq !== null, "something moved");
  assertEquals(done.history?.undoLabel, "Align blocks", "the undo toast's name");
  const lefts = new Set(ids.map((id) => board.board.block(id)?.x));
  assertEquals(lefts.size, 1, "every block on one left edge");
  assertFasterThan(took, 2_000, `the actor lines up ${MANY} blocks in ${Math.round(took)} ms`);
  assert(board.undo(), "one undo");
  assertEquals(board.state(), before, "the one undo took every block back");
});

Deno.test("align many: a block that is gone, a list of one and a duplicate refuse the whole change", () => {
  const board = seeded("sticky");
  assert(board.run(additions().slice(0, 100))?.type === "done");
  const before = board.state();
  const refused: unknown[][] = [
    [...ids.slice(0, 50), "gone"],
    ["m0"],
    [],
    ["m0", "m0"],
    ["__proto__", "constructor"],
    ["m0\u200b", "m1"],
  ];
  for (const some of refused) {
    const answer = board.run([{
      command: "board.block.align",
      input: { ids: some, edge: "left" },
    }]);
    assert(
      answer === null || answer.type !== "done",
      `${JSON.stringify(some).slice(0, 40)} is refused`,
    );
    assertEquals(board.state(), before, "nothing moved");
  }
});
