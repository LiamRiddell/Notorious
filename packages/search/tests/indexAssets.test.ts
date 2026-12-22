/**
 * @module
 * What a query of pointed content asks the index (#1675): the assets the blocks on a set of boards
 * point at, and the kind of a block it holds, so a match is listed only under blocks in scope.
 */
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { SearchIndex } from "../module.ts";

const BOARD_A = "01JB8Q00000000000000000BEN";
const BOARD_B = "01JB8Q00000000000000000XYZ";
const DATASET = "01JB8Q0000000000000000DATA";
const NOTES = "01JB8Q0000000000000000NTES";

/**
 * An index with a dataset on boards A and B, and notes on board B alone.
 */
function indexed(): SearchIndex {
  const index = new SearchIndex();
  const block = (board: string, id: string, kind: string, assets: string[]) =>
    index.set({ id, board, kind, title: "", text: "", assets });
  block(BOARD_A, "t1", "table", [DATASET]);
  block(BOARD_B, "t2", "table", [DATASET]);
  block(BOARD_B, "d1", "doc", [NOTES]);
  block(BOARD_B, "n1", "note", []);
  return index;
}

Deno.test("index assets: the assets of a scope, and of every board", () => {
  const index = indexed();
  assertEquals([...index.assetsOn([BOARD_A])], [DATASET]);
  assertEquals([...index.assetsOn([BOARD_B])].sort(), [DATASET, NOTES]);
  assertEquals([...index.assetsOn(null)].sort(), [DATASET, NOTES]);
  assertEquals([...index.assetsOn([])], []);
  assertEquals([...index.assetsOn(["01JB8Q00000000000000000NNN"])], []);
  // A block removed takes its pointers with it, on its board alone.
  index.remove(BOARD_B, "t2");
  assertEquals([...index.assetsOn([BOARD_A])], [DATASET]);
  assertEquals([...index.assetsOn([BOARD_B])], [NOTES]);
});

Deno.test("index assets: a block's kind, and none for a block it does not hold", () => {
  const index = indexed();
  assertEquals(index.kindOf(BOARD_A, "t1"), "table");
  assertEquals(index.kindOf(BOARD_B, "d1"), "doc");
  assertEquals(index.kindOf(BOARD_A, "d1"), undefined);
  index.remove(BOARD_A, "t1");
  assertEquals(index.kindOf(BOARD_A, "t1"), undefined);
});

Deno.test("index assets: prototype names are boards and ids like any other", async () => {
  await expectPrototypeUntouched(() => {
    const index = indexed();
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(index.kindOf(word, word), undefined);
      assertEquals([...index.assetsOn([word])], []);
    }
  });
});
