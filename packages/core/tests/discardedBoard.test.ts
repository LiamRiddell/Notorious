/**
 * @module
 * What a thread discard reports to the Core API (replayService.ts discardedBoard, #894): the
 * counts, the names of the tags and layers left out, and the number of other people's reactions
 * left out, each left out of the answer when there is none; the answer copies what it was given.
 */
import { assertEquals, assertNotStrictEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { discardedBoard, type ReplayDiscardPlan } from "../src/replayService.ts";

const BOARD = "01JB8Q00000000000000000BEN";

/**
 * A plan that restored two blocks, with `fields` over it.
 */
function plan(fields: Partial<ReplayDiscardPlan> = {}): ReplayDiscardPlan {
  return {
    calls: [],
    afterwards: [],
    changes: 2,
    restored: 2,
    kept: 0,
    tagsLeftOut: [],
    layersLeftOut: [],
    reactionsLeftOut: 0,
    picturesLeftOut: { count: 0, blocks: [] },
    ...fields,
  };
}

Deno.test("discardedBoard: no reaction left out leaves the field out of the answer", () => {
  assertEquals(discardedBoard(BOARD, plan()), { board: BOARD, changes: 2, restored: 2, kept: 0 });
});

Deno.test("discardedBoard: the reactions of other people left out are counted", () => {
  assertEquals(discardedBoard(BOARD, plan({ reactionsLeftOut: 3 })).reactionsLeftOut, 3);
  // The largest count a plan holds is reported whole.
  const most = plan({ reactionsLeftOut: Number.MAX_SAFE_INTEGER });
  assertEquals(discardedBoard(BOARD, most).reactionsLeftOut, Number.MAX_SAFE_INTEGER);
});

Deno.test("discardedBoard: the names are copied, and names like inherited properties are data", async () => {
  await expectPrototypeUntouched(() => {
    const names = [...PROTOTYPE_WORDS];
    const answer = discardedBoard(BOARD, plan({ tagsLeftOut: names, layersLeftOut: names }));
    assertEquals(answer.tagsLeftOut, names);
    assertNotStrictEquals(answer.tagsLeftOut, names);
    assertNotStrictEquals(answer.layersLeftOut, names);
  });
});
