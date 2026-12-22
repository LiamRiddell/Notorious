import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import { RectGrid } from "../src/rectGrid.ts";
import { CELL_SIZE } from "../src/spatialIndex.ts";

/**
 * A square of `side` units at `x`, `y`.
 */
function square(x: number, y: number, side = 100) {
  return { x, y, w: side, h: side };
}

Deno.test("rect grid: finds the rectangles that meet an area, and only those", () => {
  const grid = new RectGrid();
  grid.set("near", square(10, 10));
  grid.set("far", square(CELL_SIZE * 40, CELL_SIZE * 40));
  grid.set("edge", square(CELL_SIZE, 0));
  assertEquals(grid.size, 3);
  assertEquals([...grid.query(square(0, 0, 200))], ["near"]);
  // A rectangle whose edge touches the area's edge meets it.
  assertEquals(grid.inOrder(square(0, 0, CELL_SIZE)), ["near", "edge"]);
  assertEquals(grid.inOrder(square(CELL_SIZE * 40 + 50, CELL_SIZE * 40 + 50, 1)), ["far"]);
  assertEquals(grid.inOrder(square(-CELL_SIZE * 5, -CELL_SIZE * 5, 10)), []);
});

Deno.test("rect grid: a long rectangle with both ends outside the area meets it", () => {
  const grid = new RectGrid();
  // Across 30 cells, both ends far off either side of a small view in its middle.
  grid.set("across", { x: -CELL_SIZE * 15, y: 500, w: CELL_SIZE * 30, h: 4 });
  assertEquals(grid.inOrder(square(0, 400, 300)), ["across"]);
  // Too large for the cells, it is kept apart and still found.
  grid.set("huge", { x: -1e7, y: -1e7, w: 2e7, h: 2e7 });
  assertEquals(grid.inOrder(square(0, 400, 300)), ["across", "huge"]);
  assertEquals(grid.inOrder(square(CELL_SIZE * 100, -CELL_SIZE * 100, 10)), ["huge"]);
});

Deno.test("rect grid: answers in the order ids were first set, whatever cells the area covers", () => {
  const grid = new RectGrid();
  const ids = ["e", "d", "c", "b", "a"];
  ids.forEach((id, at) => grid.set(id, square((4 - at) * CELL_SIZE * 2, 0)));
  const everywhere = { x: -10, y: -10, w: CELL_SIZE * 12, h: 200 };
  assertEquals(grid.inOrder(everywhere), ids);
  // Moved, an id keeps its place; taken out and set again, it goes last.
  grid.set("c", square(CELL_SIZE * 9, 50));
  assertEquals(grid.inOrder(everywhere), ids);
  grid.delete("d");
  grid.set("d", square(0, 0));
  assertEquals(grid.inOrder(everywhere), ["e", "c", "b", "a", "d"]);
  // An area too large for the cells walks every id, in the same order.
  assertEquals(grid.inOrder({ x: -1e9, y: -1e9, w: 2e9, h: 2e9 }), ["e", "c", "b", "a", "d"]);
});

Deno.test("rect grid: a moved rectangle leaves its old cells", () => {
  const grid = new RectGrid();
  grid.set("moving", square(0, 0));
  grid.set("moving", square(CELL_SIZE * 20, 0));
  assertEquals(grid.inOrder(square(0, 0, 50)), []);
  assertEquals(grid.inOrder(square(CELL_SIZE * 20, 0, 50)), ["moving"]);
  assertEquals(grid.rect("moving"), square(CELL_SIZE * 20, 0));
  // The same rectangle again, as another object, changes nothing.
  grid.set("moving", { ...square(CELL_SIZE * 20, 0) });
  assertEquals(grid.size, 1);
});

Deno.test("rect grid: keepOnly, delete and clear let ids go", () => {
  const grid = new RectGrid();
  for (let at = 0; at < 10; at++) grid.set(`r${at}`, square(at * 300, 0));
  grid.keepOnly(new Set(["r1", "r9"]));
  assertEquals(grid.inOrder({ x: 0, y: 0, w: 5000, h: 200 }), ["r1", "r9"]);
  grid.delete("r1");
  grid.delete("never there");
  assertEquals(grid.size, 1);
  grid.clear();
  assertEquals(grid.size, 0);
  assertEquals(grid.inOrder({ x: -1e9, y: -1e9, w: 2e9, h: 2e9 }), []);
  assertEquals(grid.rect("r9"), undefined);
});

Deno.test("rect grid: a zero-sized rectangle and a zero-sized area still meet", () => {
  const grid = new RectGrid();
  grid.set("dot", { x: 7, y: 7, w: 0, h: 0 });
  assertEquals(grid.inOrder({ x: 7, y: 7, w: 0, h: 0 }), ["dot"]);
  assertEquals(grid.inOrder({ x: 8, y: 8, w: 0, h: 0 }), []);
});

Deno.test("rect grid: hostile ids and numbers neither throw nor reach the prototype", async () => {
  await expectPrototypeUntouched(() => {
    const grid = new RectGrid();
    for (const word of PROTOTYPE_WORDS) grid.set(word, square(0, 0));
    assertEquals(grid.inOrder(square(0, 0, 10)), [...PROTOTYPE_WORDS]);
    for (const word of PROTOTYPE_WORDS) grid.delete(word);
    assertEquals(grid.size, 0);
    // Every edge number as a place or a size is kept apart or in cells, and never found where
    // its rectangle does not reach.
    NUMERIC_EDGES.forEach((value, at) => {
      grid.set(`x${at}`, { x: value, y: 0, w: 10, h: 10 });
      grid.set(`w${at}`, { x: 0, y: 0, w: value, h: value });
    });
    const found = grid.inOrder(square(-50, -50, 20));
    for (const id of found) {
      const rect = grid.rect(id);
      assert(rect !== undefined && rect.x <= -30 && rect.x + rect.w >= -50, id);
    }
    // An area that is not a number meets nothing.
    assertEquals(grid.inOrder({ x: Number.NaN, y: 0, w: 10, h: 10 }), []);
    grid.keepOnly(new Set());
    assertEquals(grid.size, 0);
  });
});

Deno.test("rect grid: of 10,000 rectangles a small view finds the 20 it shows", () => {
  const grid = new RectGrid();
  for (let at = 0; at < 10_000; at++) {
    grid.set(`c${at}`, square((at % 100) * 300, Math.floor(at / 100) * 300, 260));
  }
  const view = { x: 3000, y: 3000, w: 1200, h: 900 };
  const found = grid.inOrder(view);
  // Columns 10 to 14 and rows 10 to 13 meet it, a block of 5 by 4.
  assertEquals(found.length, 20);
  assertEquals(found[0], "c1010");
});
