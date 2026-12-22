/**
 * @module
 * Removing many blocks in one change costs each block once (#1324). Whether the document holds a
 * root map is read from its path, not from its shallow value, whose cost grew with the change in
 * progress, so removing 10,000 blocks took seconds; and the threads pinned to blocks are read once
 * per `indexed` run, not once per removed block, which took tens of seconds on a board with 200
 * threads. Boundary: a root never written, one written then emptied, and a read that must not
 * write a root. The paths people take: a thread added or moved during the run, and a revert of a
 * change made during it, each read again. Hostile: root names that are prototype words.
 */
import "#sticky-kind";
import { assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "../module.ts";
import { hasRoot, loroOf } from "../src/crdt.ts";

const ANA = { kind: "person", name: "Ana" } as const;

/**
 * A board of `count` stickies in a row, 120 units apart.
 */
function stickies(count: number): Board {
  const board = Board.create();
  for (let index = 0; index < count; index++) {
    board.addBlock({ id: `s${index}`, kind: "sticky", x: index * 120, y: 0, w: 100, h: 100 });
  }
  board.commit("the stickies");
  return board;
}

/**
 * A message with `id`, naming no one.
 */
function draft(id: string) {
  return { id, text: "Look here", mentions: [] };
}

Deno.test("roots: a root is there once written, and reading for it writes nothing", () => {
  const board = stickies(1);
  const loro = loroOf(board.document);
  const before = Object.keys(loro.toJSON());
  assertEquals(hasRoot(loro, "comments"), false);
  assertEquals(hasRoot(loro, "blocks"), Object.hasOwn(loro.getShallowValue(), "blocks"));
  assertEquals(Object.keys(loro.toJSON()), before, "the read wrote no root");
  board.addComment("t1", { type: "board", x: 0, y: 0 }, draft("m1"), ANA, 1);
  assertEquals(hasRoot(loro, "comments"), true);
  board.removeComment("t1", ANA);
  assertEquals(hasRoot(loro, "comments"), Object.hasOwn(loro.getShallowValue(), "comments"));
});

Deno.test("hostile: prototype words and paths are never roots", async () => {
  const loro = loroOf(stickies(1).document);
  await expectPrototypeUntouched(() => {
    for (const name of [...PROTOTYPE_WORDS, "", "blocks/s0", "/", "comments/"]) {
      assertEquals(hasRoot(loro, name), Object.hasOwn(loro.getShallowValue(), name), name);
    }
  });
});

Deno.test("removals: 10,000 blocks with 200 pinned threads go in one run, each pin kept where drawn", () => {
  const board = stickies(10_000);
  for (let thread = 0; thread < 200; thread++) {
    const block = `s${thread * 50}`;
    board.addComment(
      `t${thread}`,
      { type: "block", block, x: 0.5, y: 0.5 },
      draft(`m${thread}`),
      ANA,
      1,
    );
  }
  board.commit("the pins");
  const started = performance.now();
  board.indexed(() => {
    for (let index = 0; index < 10_000; index++) board.removeBlock(`s${index}`);
  });
  const took = performance.now() - started;
  assertEquals(board.blockCount, 0);
  for (let thread = 0; thread < 200; thread++) {
    const anchor = board.comment(`t${thread}`)?.anchor;
    assertEquals(anchor?.type === "block" ? anchor.at : null, { x: thread * 50 * 120 + 50, y: 50 });
  }
  // A generous bound, far past the half second it takes, and far under the forty it took.
  assertFasterThan(took, 10_000, `${took} ms`);
});

Deno.test("removals: a thread pinned during the run, or moved in it, is read again", () => {
  const board = stickies(3);
  board.indexed(() => {
    board.removeBlock("s0");
    board.addComment("t1", { type: "block", block: "s1", x: 0, y: 0 }, draft("m1"), ANA, 1);
    board.addComment("t2", { type: "block", block: "s2", x: 0, y: 0 }, draft("m2"), ANA, 1);
    board.moveComment("t2", { type: "block", block: "s1", x: 1, y: 1 });
    board.removeBlock("s1");
  });
  // Both threads now pinned to s1 stay where s1 drew them, at its top left and bottom right.
  const at = (id: string) => {
    const anchor = board.comment(id)?.anchor;
    return anchor?.type === "block" ? anchor.at : null;
  };
  assertEquals([at("t1"), at("t2")], [{ x: 120, y: 0 }, { x: 220, y: 100 }]);
});

Deno.test("removals: a revert during the run reads the pins again", () => {
  const board = stickies(3);
  board.addComment("t1", { type: "block", block: "s0", x: 0, y: 0 }, draft("m1"), ANA, 1);
  board.commit("a pin");
  board.indexed(() => {
    const mark = board.document.mark();
    board.moveComment("t1", { type: "block", block: "s1", x: 0, y: 0 });
    // A removal reads the pins with t1 on s1, then the revert takes the move back.
    board.removeBlock("s2");
    board.revertTo(mark, "taken back");
    // The revert put the pin back on s0, so removing s0 keeps it there.
    board.removeBlock("s0");
  });
  const anchor = board.comment("t1")?.anchor;
  assertEquals(anchor?.type === "block" ? [anchor.block, anchor.at] : null, ["s0", { x: 0, y: 0 }]);
});
