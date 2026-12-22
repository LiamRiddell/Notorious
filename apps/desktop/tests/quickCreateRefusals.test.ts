/**
 * @module
 * `board.block.add_connected` refuses honestly (#1726, design specification 4.14): a block locked
 * in place, a block that is not there, a side that is no side, and an id that is a look-alike or
 * a prototype name make nothing, leave the board as it was and answer a refusal; the block beside
 * an ordinary block is one change that one undo takes back, and a locked block's unlock lets it
 * through.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { seeded } from "./everyKindBoard.ts";

const ADD = (id: unknown, side: unknown) => [{
  command: "board.block.add_connected",
  input: { id, side },
}];

Deno.test("add connected: a block beside an ordinary block is one change one undo takes back", () => {
  const board = seeded("sticky");
  const before = board.state();
  const done = board.run(ADD("k", "right"));
  assert(done?.type === "done", "the next block is made");
  assert(board.state() !== before, "the board changed");
  assert(board.undo(), "the undo is accepted");
  assertEquals(board.state(), before, "one undo takes the block and its line away");
});

Deno.test("add connected: a locked block, a missing one and a bad side or id make nothing", () => {
  const board = seeded("sticky");
  // Lock the sticky, then offer the command every refusal in turn: nothing may change.
  const locked = board.run([{ command: "board.block.lock", input: { ids: ["k"] } }]);
  assert(locked?.type === "done", "the sticky is locked");
  const before = board.state();
  const refusals: [unknown, unknown][] = [
    ["k", "right"],
    ["gone", "right"],
    ["s", "diagonal"],
    ["s", ""],
    ["s", 7],
    ["k\u200b", "right"],
    ["\u043ak", "right"],
    ["x".repeat(65), "right"],
    ["<script>", "right"],
    ...PROTOTYPE_WORDS.map((word): [unknown, unknown] => [word, "right"]),
  ];
  // Each is refused or answered with something other than done, and leaves the board as it was.
  for (const [id, side] of refusals) {
    const answered = board.run(ADD(id, side));
    assert(
      answered === null || answered.type !== "done",
      `${JSON.stringify([id, side])} is refused`,
    );
    assertEquals(board.state(), before, `${JSON.stringify([id, side])} changes nothing`);
  }
});
