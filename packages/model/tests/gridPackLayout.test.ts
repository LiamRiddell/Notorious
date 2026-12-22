/**
 * @module
 * Laying blocks out as a grid and packing them tightly (#1266): the grid's columns nearest a
 * square or as given, reading order, each block in the middle of a cell as large as the largest,
 * the cells `ITEM_GAP` apart; the packing largest first, highest up then leftmost, at the width
 * whose box is nearest a square, `ITEM_GAP` between neighbors; both from the top left corner of
 * the box around the blocks, both by name through `layOutBy`, both refused by the page's
 * stand-in. The edges of the input (no blocks, one, blocks on one point, columns of none, past
 * the count and not a number) and hostile ones (ids named like inherited properties, look-alike
 * ids, 10,000 blocks of many sizes, one huge block among 10,000 tiny ones). However they are laid
 * out, no two blocks overlap and the same input lays out the same way.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  gridColumns,
  ITEM_GAP,
  layOutBy,
  layOutGrid,
  type LayoutNode,
  layOutPack,
  type LayoutPlace,
  PACK_WIDTHS,
} from "../blocks.ts";
import { layOutBy as pageLayOutBy } from "../src/blocks/pageLayoutRun.ts";

/**
 * A block `w` by `h` at x, y.
 */
function node(id: string, x = 0, y = 0, w = 100, h = 50): LayoutNode {
  return { id, x, y, w, h };
}

/**
 * Each place by id, as [x, y].
 */
function byId(places: readonly LayoutPlace[]): Record<string, [number, number]> {
  return Object.fromEntries(places.map((place) => [place.id, [place.x, place.y]]));
}

/**
 * The first two blocks closer than `gap` on both axes where `places` put them, or null when
 * every pair is at least `gap` apart on one axis. Pairs are found by sweeping left to right, so
 * 10,000 blocks are checked quickly.
 */
function tooNear(
  nodes: readonly LayoutNode[],
  places: readonly LayoutPlace[],
  gap: number,
): string | null {
  const boxes = nodes.map((each, at) => ({
    id: each.id,
    x: places[at]?.x ?? Number.NaN,
    y: places[at]?.y ?? Number.NaN,
    w: each.w,
    h: each.h,
  })).sort((one, other) => one.x - other.x);
  for (const [at, box] of boxes.entries()) {
    for (let next = at + 1; next < boxes.length; next++) {
      const other = boxes[next];
      if (other === undefined || other.x >= box.x + box.w + gap - 1e-6) break;
      const apartDown = other.y >= box.y + box.h + gap - 1e-6 ||
        box.y >= other.y + other.h + gap - 1e-6;
      if (!apartDown) return `${box.id} and ${other.id}`;
    }
  }
  return null;
}

/**
 * `count` blocks 40 to 340 wide and 40 to 240 high scattered over a square, from `seed`.
 */
function scattered(count: number, seed: number): LayoutNode[] {
  let state = seed;
  const random = () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
  return Array.from(
    { length: count },
    (_, at) =>
      node(`n${at}`, random() * 4000, random() * 4000, 40 + random() * 300, 40 + random() * 200),
  );
}

/**
 * The width and height of the box around the blocks where `places` put them.
 */
function boxOf(nodes: readonly LayoutNode[], places: readonly LayoutPlace[]) {
  const right = Math.max(...nodes.map((each, at) => (places[at]?.x ?? 0) + each.w));
  const bottom = Math.max(...nodes.map((each, at) => (places[at]?.y ?? 0) + each.h));
  const left = Math.min(...places.map((place) => place.x));
  const top = Math.min(...places.map((place) => place.y));
  return { left, top, w: right - left, h: bottom - top };
}

const CELL_X = 100 + ITEM_GAP;
const CELL_Y = 50 + ITEM_GAP;

Deno.test("grid layout: columns nearest a square, rounded up, never more than the blocks", () => {
  // Nine cells 140 by 90 with their gaps: 3 columns make a box 420 by 270, 2 would be 280 by 450.
  assertEquals(gridColumns(9, { w: 100, h: 50 }), 3);
  assertEquals(gridColumns(4, { w: 100, h: 100 }), 2);
  assertEquals(gridColumns(5, { w: 100, h: 100 }), 3);
  // Tall cells take more columns, wide cells fewer.
  assertEquals(gridColumns(16, { w: 50, h: 300 }), 8);
  assertEquals(gridColumns(16, { w: 300, h: 50 }), 3);
  // Boundaries: one, none, not a number, and a cell so tall the square would pass the count.
  assertEquals(gridColumns(1, { w: 100, h: 50 }), 1);
  assertEquals(gridColumns(0, { w: 100, h: 50 }), 1);
  assertEquals(gridColumns(Number.NaN, { w: 100, h: 50 }), 1);
  assertEquals(gridColumns(3, { w: 0, h: 10_000 }), 3);
});

Deno.test("grid layout: reading order, each block in the middle of its cell, from the box's corner", () => {
  const nodes = [
    node("fourth", 260, 300),
    node("second", 500, 10, 60, 30),
    node("third", 20, 310),
    node("first", 20, 0),
  ];
  // Four cells 100 by 50: two columns, the first two on the first row, the others on the second.
  assertEquals(byId(layOutGrid(nodes)), {
    first: [20, 0],
    second: [20 + CELL_X + 20, 10],
    third: [20, CELL_Y],
    fourth: [20 + CELL_X, CELL_Y],
  });
  // The places come in the order the blocks were given.
  assertEquals(layOutGrid(nodes).map((place) => place.id), ["fourth", "second", "third", "first"]);
});

Deno.test("grid layout: columns as given, past the count one row, fewer than one a column", () => {
  const nodes = ["a", "b", "c", "d", "e"].map((id, at) => node(id, at * 300, 0));
  const row = [0, 1, 2, 3, 4].map((at) => [at * CELL_X, 0]);
  const column = [0, 1, 2, 3, 4].map((at) => [0, at * CELL_Y]);
  const xy = (places: readonly LayoutPlace[]) => places.map((place) => [place.x, place.y]);
  assertEquals(xy(layOutGrid(nodes, 5)), row);
  assertEquals(xy(layOutGrid(nodes, 500)), row);
  assertEquals(xy(layOutGrid(nodes, 1)), column);
  assertEquals(xy(layOutGrid(nodes, 0)), column);
  assertEquals(xy(layOutGrid(nodes, -3)), column);
  assertEquals(xy(layOutGrid(nodes, 2.9)), xy(layOutGrid(nodes, 2)));
  // Not a number is passed over: nearest a square, as with none.
  assertEquals(layOutGrid(nodes, Number.NaN), layOutGrid(nodes));
  assertEquals(layOutGrid(nodes, Number.POSITIVE_INFINITY), layOutGrid(nodes));
});

Deno.test("grid layout: none, one, and blocks on one point keep the order given", () => {
  assertEquals(layOutGrid([]), []);
  assertEquals(layOutGrid([node("only", 30, 40)]), [{ id: "only", x: 30, y: 40 }]);
  const stacked = ["x", "y", "z", "w"].map((id) => node(id, 7, 7));
  assertEquals(byId(layOutGrid(stacked)), {
    x: [7, 7],
    y: [7 + CELL_X, 7],
    z: [7, 7 + CELL_Y],
    w: [7 + CELL_X, 7 + CELL_Y],
  });
});

Deno.test("pack layout: three equal blocks go two across, not a column", () => {
  const nodes = [
    node("a", 10, 0, 220, 200),
    node("b", 50, 300, 220, 200),
    node("c", 90, 900, 220, 200),
  ];
  assertEquals(byId(layOutPack(nodes)), { a: [10, 0], b: [270, 0], c: [10, 240] });
  assertEquals(PACK_WIDTHS[0], 1);
});

Deno.test("pack layout: largest first at the corner, smaller ones beside it, then under", () => {
  const nodes = [
    node("small", 900, 900, 100, 100),
    node("big", 400, 400, 300, 300),
    node("wide", 0, 0, 200, 100),
    node("tall", 50, 50, 100, 200),
  ];
  const places = byId(layOutPack(nodes));
  assertEquals(places["big"], [0, 0]);
  // The tall block is as large as the wide one, and goes first: higher up beside the big one.
  assertEquals(places["tall"], [300 + ITEM_GAP, 0]);
  // The wide block goes under the big one, and the small one, last, tucks under the tall one.
  assertEquals(places["wide"], [0, 300 + ITEM_GAP]);
  assertEquals(places["small"], [300 + ITEM_GAP, 200 + ITEM_GAP]);
  assertEquals(tooNear(nodes, layOutPack(nodes), ITEM_GAP), null);
});

Deno.test("pack layout: mixed sizes come out tight, near a square, every pair 40 apart", () => {
  for (const seed of [1, 7, 42]) {
    const nodes = scattered(1000, seed);
    const places = layOutPack(nodes);
    assertEquals(places.length, nodes.length);
    assertEquals(tooNear(nodes, places, ITEM_GAP), null, `seed ${seed}`);
    const box = boxOf(nodes, places);
    const ratio = box.w / box.h;
    assert(ratio > 0.75 && ratio < 1.34, `seed ${seed}: ${box.w} by ${box.h}`);
    // Tight: the box is little more than the room the blocks take with their gaps.
    const room = nodes.reduce((sum, each) => sum + (each.w + ITEM_GAP) * (each.h + ITEM_GAP), 0);
    assert(box.w * box.h < room * 1.4, `seed ${seed}: ${box.w * box.h} for ${room}`);
    // The packing starts at the corner of the box the blocks stood in.
    assertEquals([box.left, box.top], [
      Math.min(...nodes.map((each) => each.x)),
      Math.min(...nodes.map((each) => each.y)),
    ]);
    assertEquals(layOutPack(nodes), places, `seed ${seed}`);
  }
});

Deno.test("pack layout: none, one, and blocks on one point", () => {
  assertEquals(layOutPack([]), []);
  assertEquals(layOutPack([node("only", 30, 40)]), [{ id: "only", x: 30, y: 40 }]);
  const stacked = ["x", "y", "z", "w"].map((id) => node(id, 7, 7));
  const places = layOutPack(stacked);
  assertEquals(tooNear(stacked, places, ITEM_GAP), null);
  assertEquals(places.map((place) => place.id), ["x", "y", "z", "w"]);
  assertEquals(places[0], { id: "x", x: 7, y: 7 });
});

Deno.test("grid layout: mixed sizes never overlap, cells 40 apart, the same every time", () => {
  const nodes = scattered(1000, 3);
  const places = layOutGrid(nodes);
  assertEquals(tooNear(nodes, places, ITEM_GAP), null);
  assertEquals(layOutGrid(nodes), places);
  const box = boxOf(nodes, places);
  const ratio = box.w / box.h;
  assert(ratio > 0.75 && ratio < 1.34, `${box.w} by ${box.h}`);
});

Deno.test("grid and pack layouts: by name, reading no connectors and no direction", () => {
  const nodes = [node("r"), node("a", 300), node("b", 0, 300)];
  const edges = [{ from: "r", to: "a" }, { from: "r", to: "b" }];
  assertEquals(layOutBy("grid", nodes, edges), layOutGrid(nodes));
  assertEquals(layOutBy("grid", nodes, edges, undefined, 1), layOutGrid(nodes, 1));
  assertEquals(layOutBy("grid", nodes, []), layOutGrid(nodes));
  assertEquals(layOutBy("pack", nodes, edges), layOutPack(nodes));
  assertEquals(layOutBy("pack", nodes, edges, "up", 4), layOutPack(nodes));
  assertThrows(() => pageLayOutBy("grid", nodes, []), Error, "collaboration server");
  assertThrows(() => pageLayOutBy("pack", nodes, []), Error, "collaboration server");
});

Deno.test("grid and pack layouts: hostile: ids named like inherited properties", async () => {
  await expectPrototypeUntouched(() => {
    const nodes = PROTOTYPE_WORDS.map((word, at) => node(word, at * 11, at * 3));
    const grid = layOutGrid(nodes);
    assertEquals(grid.map((place) => place.id), [...PROTOTYPE_WORDS]);
    assertEquals(tooNear(nodes, grid, ITEM_GAP), null);
    const pack = layOutPack(nodes);
    assertEquals(pack.map((place) => place.id), [...PROTOTYPE_WORDS]);
    assertEquals(tooNear(nodes, pack, ITEM_GAP), null);
  });
});

Deno.test("grid and pack layouts: hostile: look-alike ids are other blocks", () => {
  const nodes = [node("a"), node("а", 0, 100), node("a​", 0, 200)];
  assertEquals(new Set(layOutGrid(nodes).map((place) => `${place.x},${place.y}`)).size, 3);
  assertEquals(tooNear(nodes, layOutPack(nodes), ITEM_GAP), null);
  assertEquals(layOutPack(nodes).map((place) => place.id), ["a", "а", "a​"]);
});

Deno.test("grid and pack layouts: hostile: 10,000 blocks, and one huge among 10,000 tiny, stay quick", () => {
  const many = scattered(10_000, 11);
  const huge = [
    node("huge", 0, 0, 100_000, 5_000),
    ...Array.from({ length: 10_000 }, (_, at) => node(`t${at}`, at, at, 1, 1)),
  ];
  const started = performance.now();
  assertEquals(tooNear(many, layOutGrid(many), ITEM_GAP), null);
  assertEquals(tooNear(many, layOutPack(many), ITEM_GAP), null);
  const packed = layOutPack(huge);
  assertEquals(tooNear(huge, packed, ITEM_GAP), null);
  assertEquals(packed[0], { id: "huge", x: 0, y: 0 });
  assertEquals(tooNear(huge, layOutGrid(huge), ITEM_GAP), null);
  const took = performance.now() - started;
  // The time is held to its budget by `deno task benchmark:layout`; this only catches a blowup.
  assertFasterThan(took, 10_000, `laid out in ${took} ms`);
});
