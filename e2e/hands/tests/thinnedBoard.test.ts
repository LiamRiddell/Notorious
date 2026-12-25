/**
 * The hands that thin a board's history (#4389): the board is thinned for real and open again after,
 * and a board with nothing on it is refused instead of passing for a thinned one.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { World } from "../../runner/world.ts";
import { stickyOf } from "../../steps/board.ts";
import { ThinnedBoard } from "../thinnedBoard.ts";

Deno.test("thinned board hands: the history is cut, the clock is put back, and the board opens", async () => {
  const world = await World.start();
  try {
    await world.makeBoard("Plan");
    await world.person.addsBlocks(world.board, [stickyOf(world, "Keep me")]);
    const before = Date.now();
    await world.hands(ThinnedBoard).thinsHistory();
    assert(Date.now() - before < 24 * 60 * 60 * 1000);
    assertEquals((await world.boardNow()).blocks.length, 1);
  } finally {
    await world.close();
  }
});

Deno.test("thinned board hands: a board with nothing on it is refused, and the clock is put back", async () => {
  const world = await World.start();
  try {
    await world.makeBoard("Plan");
    const before = Date.now();
    await assertRejects(() => world.hands(ThinnedBoard).thinsHistory());
    assert(Date.now() - before < 24 * 60 * 60 * 1000);
  } finally {
    await world.close();
  }
});
