/**
 * @module
 * Blocks that overlap and moving them apart (#505, #554): `overlappingPairs` naming the pairs
 * whose boxes share area, not those that only touch, in the order given, skipping what `skip`
 * names and stopping at `most`; `separateOverlaps` keeping every block that overlaps nothing,
 * keeping the block nearest the middle of a crowd, and leaving no two blocks overlapping, the
 * moved ones `OVERLAP_GAP` from the block they met; and `clear` and `PlacedBoxes` from the shared
 * clearing. Boundary: none, one, a block larger than the grid files, blocks on one point.
 * Hostile: 10,000 blocks stacked on one point, within budget, and ids named like inherited
 * properties.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  type LayoutNode,
  MAX_OVERLAP_PAIRS,
  OVERLAP_GAP,
  overlappingPairs,
  separateOverlaps,
} from "../blocks.ts";
import { clear, PlacedBoxes, tooNear } from "../src/blocks/clearPlaces.ts";

/**
 * A block `id` at `x`, `y`, 100 by 100 unless sized.
 */
function box(id: string, x: number, y: number, w = 100, h = 100): LayoutNode {
  return { id, x, y, w, h };
}

/**
 * Whether any two of `nodes`, placed at `places`, overlap.
 */
function anyOverlap(nodes: readonly LayoutNode[], places: readonly { x: number; y: number }[]) {
  const boxes = nodes.map((node, at) => ({ ...node, ...places[at] }));
  return overlappingPairs(boxes).pairs.length > 0;
}

Deno.test("overlaps: pairs that share area, not those that only touch", () => {
  const nodes = [box("a", 0, 0), box("b", 50, 50), box("c", 100, 0), box("d", 500, 500)];
  // a and c only touch along an edge; b overlaps both.
  assertEquals(overlappingPairs(nodes), { pairs: [["a", "b"], ["b", "c"]], more: false });
  assertEquals(overlappingPairs([]), { pairs: [], more: false });
  assertEquals(overlappingPairs([box("a", 0, 0)]), { pairs: [], more: false });
});

Deno.test("overlaps: among looks only from the blocks named, each pair once", () => {
  const nodes = [box("a", 0, 0), box("b", 50, 50), box("c", 80, 80), box("d", 500, 500)];
  assertEquals(overlappingPairs(nodes, { among: new Set(["c"]) }).pairs, [["a", "c"], ["b", "c"]]);
  assertEquals(overlappingPairs(nodes, { among: new Set(["a", "b"]) }).pairs, [
    ["a", "b"],
    ["a", "c"],
    ["b", "c"],
  ]);
  assertEquals(overlappingPairs(nodes, { among: new Set(["d"]) }).pairs, []);
  assertEquals(overlappingPairs(nodes, { among: new Set() }).pairs, []);
});

Deno.test("overlaps: a crowd on one point answers its first pairs and says there are more", () => {
  const nodes = Array.from({ length: 10_000 }, (_, at) => box(`n${at}`, 0, 0));
  const started = performance.now();
  const { pairs, more } = overlappingPairs(nodes);
  assertEquals([pairs.length, more], [MAX_OVERLAP_PAIRS, true]);
  assertEquals(pairs[0], ["n0", "n1"]);
  const one = overlappingPairs(nodes, { among: new Set(["n5"]) });
  assertEquals([one.pairs.length, one.more], [9_999, false]);
  const took = performance.now() - started;
  assertFasterThan(took, 1_000, `took ${took} ms`);
});

Deno.test("overlaps: skip leaves pairs out, and most stops early saying there are more", () => {
  const nodes = [box("f", 0, 0, 1000, 1000), box("a", 10, 10), box("b", 50, 50)];
  const skipFrame = (one: string, other: string) => one === "f" || other === "f";
  assertEquals(overlappingPairs(nodes, { skip: skipFrame }).pairs, [["a", "b"]]);
  assertEquals(overlappingPairs(nodes, { most: 1 }), { pairs: [["f", "a"]], more: true });
  assertEquals(overlappingPairs(nodes, { most: 3 }).more, false);
  assertEquals(MAX_OVERLAP_PAIRS, 10_000);
});

Deno.test("overlaps: a block larger than the grid files meets every block it covers", () => {
  // One huge block among small ones is compared with every block.
  const nodes = [
    box("small1", 0, 0, 10, 10),
    box("huge", -50_000, -50_000, 100_000, 100_000),
    box("small2", 20_000, 20_000, 10, 10),
    box("away", 90_000, 90_000, 10, 10),
  ];
  assertEquals(overlappingPairs(nodes).pairs, [["small1", "huge"], ["huge", "small2"]]);
});

Deno.test("separate: blocks that overlap nothing stay, and nothing overlaps after", () => {
  const nodes = [box("a", 0, 0), box("b", 30, 20), box("c", 400, 0), box("d", 520, 0)];
  const places = separateOverlaps(nodes);
  assertEquals(places.map((place) => place.id), ["a", "b", "c", "d"]);
  // c and d overlap nothing, so they stay; a, the first of the two nearest the middle, stays.
  assertEquals(places[0], { id: "a", x: 0, y: 0 });
  assertEquals(places[2], { id: "c", x: 400, y: 0 });
  assertEquals(places[3], { id: "d", x: 520, y: 0 });
  // b moves to the nearest side of a, its right, OVERLAP_GAP from it.
  assertEquals(places[1], { id: "b", x: 100 + OVERLAP_GAP, y: 20 });
  assert(!anyOverlap(nodes, places));
});

Deno.test("separate: a moved block never lands on a block that overlapped nothing", () => {
  // b over a; the place right of a is c's, which overlapped nothing, so b goes below a instead.
  const nodes = [box("a", 0, 0), box("b", 20, 10), box("c", 124, 0)];
  const places = separateOverlaps(nodes);
  assertEquals(places[2], { id: "c", x: 124, y: 0 });
  assertEquals(places[1], { id: "b", x: 20, y: 100 + OVERLAP_GAP });
  assert(!anyOverlap(nodes, places));
});

Deno.test("separate: nothing to do leaves every block where it is", () => {
  const nodes = [box("a", 0, 0), box("b", 100, 0), box("c", 0, 100)];
  assertEquals(separateOverlaps(nodes), nodes.map(({ id, x, y }) => ({ id, x, y })));
  assertEquals(separateOverlaps([]), []);
});

Deno.test("separate: blocks on one point fan out with no overlap, the same way every time", () => {
  const nodes = Array.from({ length: 9 }, (_, at) => box(`s${at}`, 0, 0, 120, 80));
  const places = separateOverlaps(nodes);
  assert(!anyOverlap(nodes, places));
  assertEquals(places[0], { id: "s0", x: 0, y: 0 });
  assertEquals(separateOverlaps(nodes), places);
});

Deno.test("separate: hostile: 10,000 blocks on one point clear within budget", () => {
  const nodes = Array.from({ length: 10_000 }, (_, at) => box(`n${at}`, 0, 0, 200, 200));
  const started = performance.now();
  const places = separateOverlaps(nodes);
  const took = performance.now() - started;
  assert(!anyOverlap(nodes, places));
  assertFasterThan(took, 1_500, `took ${took} ms`);
});

Deno.test("separate: boundary: negative and fractional places and sizes", () => {
  const nodes = [box("a", -1e6, -1e6, 0.5, 0.5), box("b", -1e6 + 0.25, -1e6, 0.5, 0.5)];
  const places = separateOverlaps(nodes);
  assert(!anyOverlap(nodes, places));
  assertEquals(places[0], { id: "a", x: -1e6, y: -1e6 });
});

Deno.test("clearing: tooNear with no gap is overlap, and with a gap is nearness", () => {
  const one = { x: 0, y: 0, w: 10, h: 10 };
  assert(!tooNear(one, { x: 10, y: 0, w: 10, h: 10 }, 0));
  assert(tooNear(one, { x: 9.5, y: 0, w: 10, h: 10 }, 0));
  assert(tooNear(one, { x: 30, y: 0, w: 10, h: 10 }, 40));
  assert(!tooNear(one, { x: 50, y: 0, w: 10, h: 10 }, 40));
});

Deno.test("clearing: clear moves a box beside the first it meets, apart by the spacing", () => {
  const placed = new PlacedBoxes(64, { near: 0, apart: 24 });
  placed.add({ x: 0, y: 0, w: 100, h: 100 });
  const moving = { x: 80, y: 0, w: 100, h: 100 };
  clear(moving, placed);
  assertEquals({ x: moving.x, y: moving.y }, { x: 124, y: 0 });
  const free = { x: 500, y: 500, w: 10, h: 10 };
  clear(free, placed);
  assertEquals({ x: free.x, y: free.y }, { x: 500, y: 500 });
});

Deno.test("overlaps: hostile: ids named like inherited properties", async () => {
  await expectPrototypeUntouched(() => {
    const nodes = PROTOTYPE_WORDS.map((word) => box(word, 0, 0));
    const { pairs } = overlappingPairs(nodes);
    assertEquals(pairs.length, (nodes.length * (nodes.length - 1)) / 2);
    const places = separateOverlaps(nodes);
    assertEquals(places.map((place) => place.id), PROTOTYPE_WORDS);
    assert(!anyOverlap(nodes, places));
  });
});
