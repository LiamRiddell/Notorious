/**
 * @module
 * Spreading connected blocks out by forces (#552): a connector pulled to its length, blocks that
 * overlap pushed apart, blocks already apart and unjoined left where they are, the same input
 * spread the same way; and the edges of the input (no blocks, one, edges to blocks not given and
 * to themselves, an edge twice, blocks stacked on one point, the board's far corner, one block
 * far larger than the rest) and hostile ones (ids named like inherited properties, look-alike
 * ids, 10,000 blocks as a chain, a star, a crowd and a pile on one point). However the blocks
 * start, no two end closer than `ITEM_GAP`.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import {
  ITEM_GAP,
  LAYOUT_ENGINES,
  type LayoutNode,
  type LayoutPlace,
  LINK_GAP,
  spreadByForce,
} from "../blocks.ts";

/**
 * A block 100 wide and 50 high at x, y.
 */
function node(id: string, x = 0, y = 0, w = 100, h = 50): LayoutNode {
  return { id, x, y, w, h };
}

/**
 * An edge from one block to another.
 */
function edge(from: string, to: string) {
  return { from, to };
}

/**
 * The places by id.
 */
function byId(places: readonly LayoutPlace[]): Record<string, [number, number]> {
  const out: Record<string, [number, number]> = {};
  for (const place of places) out[place.id] = [place.x, place.y];
  return out;
}

/**
 * The first two laid out blocks closer than `ITEM_GAP`, or null when none are.
 */
function tooNear(nodes: readonly LayoutNode[], places: readonly LayoutPlace[]): string | null {
  const boxes = places.map((place, at) => {
    const size = present(nodes[at], "the node");
    return { id: place.id, x: place.x, y: place.y, w: size.w, h: size.h };
  });
  // Sorted by left edge, so only boxes that start before one ends (and the gap) are compared.
  boxes.sort((first, second) => first.x - second.x);
  for (const [at, box] of boxes.entries()) {
    for (const other of boxes.slice(at + 1)) {
      if (other.x >= box.x + box.w + ITEM_GAP) break;
      if (other.y < box.y + box.h + ITEM_GAP && box.y < other.y + other.h + ITEM_GAP) {
        return `${box.id} ${other.id}`;
      }
    }
  }
  return null;
}

/**
 * The distance between the middles of two laid out blocks of `nodes`.
 */
function apart(
  nodes: readonly LayoutNode[],
  places: readonly LayoutPlace[],
  one: number,
  other: number,
) {
  const first = present(nodes[one], "the first node");
  const second = present(nodes[other], "the second node");
  const firstPlace = present(places[one], "the first place");
  const secondPlace = present(places[other], "the second place");
  return Math.hypot(
    secondPlace.x + second.w / 2 - firstPlace.x - first.w / 2,
    secondPlace.y + second.h / 2 - firstPlace.y - first.h / 2,
  );
}

const LENGTH = 2 * Math.hypot(100, 50) / 2 + LINK_GAP;

Deno.test("force layout: the engines are layers, force, tree, mindMap, radial, circle, grid and pack", () => {
  assertEquals([...LAYOUT_ENGINES], [
    "layers",
    "force",
    "tree",
    "mindMap",
    "radial",
    "circle",
    "grid",
    "pack",
  ]);
});

Deno.test("force layout: a connector far too long or too short is pulled to its length", () => {
  const far = [node("a"), node("b", 3000, 2000)];
  assertAlmostEquals(apart(far, spreadByForce(far, [edge("a", "b")]), 0, 1), LENGTH, 2);
  const near = [node("a"), node("b", 5, 5)];
  assertAlmostEquals(apart(near, spreadByForce(near, [edge("a", "b")]), 0, 1), LENGTH, 2);
});

Deno.test("force layout: a chain keeps its shape, each link near its length", () => {
  const nodes = ["a", "b", "c", "d"].map((id, at) => node(id, at * 900, at * 50));
  const edges = [edge("a", "b"), edge("b", "c"), edge("c", "d")];
  const places = spreadByForce(nodes, edges);
  for (const at of [0, 1, 2]) assertAlmostEquals(apart(nodes, places, at, at + 1), LENGTH, 5);
  // Still in order left to right, as they were.
  const xs = places.map((place) => place.x);
  assertEquals([...xs].sort((one, other) => one - other), xs);
});

Deno.test("force layout: blocks apart and unjoined stay where they are", () => {
  const nodes = [node("a"), node("b", 600, 0), node("c", 0, 600)];
  assertEquals(byId(spreadByForce(nodes, [])), { a: [0, 0], b: [600, 0], c: [0, 600] });
});

Deno.test("force layout: overlapping blocks are pushed apart, near where they were", () => {
  const nodes = [node("a"), node("b", 20, 10), node("c", 40, 20)];
  const places = spreadByForce(nodes, []);
  assertEquals(tooNear(nodes, places), null);
  for (const place of places) assert(Math.abs(place.x) + Math.abs(place.y) < 600, place.id);
});

Deno.test("force layout: edge: no blocks, one block, and edges that join nothing spread", () => {
  assertEquals(spreadByForce([], [edge("a", "b")]), []);
  assertEquals(spreadByForce([node("a", 7, 9)], []), [{ id: "a", x: 7, y: 9 }]);
  const nodes = [node("a"), node("b", 700, 0)];
  // An edge to a block not given, one to itself and one given twice change nothing.
  const plain = spreadByForce(nodes, [edge("a", "b")]);
  const noisy = spreadByForce(
    nodes,
    [edge("a", "ghost"), edge("a", "a"), edge("a", "b"), edge("a", "b"), edge("ghost", "b")],
  );
  assertEquals(noisy, plain);
});

Deno.test("force layout: edge: blocks stacked on one point are set apart", () => {
  const nodes = Array.from({ length: 50 }, (_, at) => node(`s${at}`, 100, 100));
  assertEquals(tooNear(nodes, spreadByForce(nodes, [])), null);
});

Deno.test("force layout: edge: at the board's far corner and with one block far the largest", () => {
  const corner = [node("a", 999_999_000, -999_999_000), node("b", 999_999_010, -999_999_000)];
  const places = spreadByForce(corner, [edge("a", "b")]);
  assertEquals(tooNear(corner, places), null);
  assertAlmostEquals(apart(corner, places, 0, 1), LENGTH, 2);
  // A frame 50,000 wide under a few stickies: everything ends apart.
  const nodes = [node("wide", 0, 0, 50_000, 300), node("a", 10, 10), node("b", 200, 20)];
  assertEquals(tooNear(nodes, spreadByForce(nodes, [edge("a", "b")])), null);
});

Deno.test("force layout: the same input spreads the same way, and blocks never meet", () => {
  // A seeded tangle of blocks of many sizes.
  let seed = 11;
  const random = () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed / 2_147_483_648;
  };
  const nodes = Array.from(
    { length: 300 },
    (_, at) =>
      node(`n${at}`, random() * 3000, random() * 3000, 40 + random() * 300, 40 + random() * 200),
  );
  const edges = Array.from(
    { length: 450 },
    () => edge(`n${Math.floor(random() * 300)}`, `n${Math.floor(random() * 300)}`),
  );
  const places = spreadByForce(nodes, edges);
  assertEquals(places.length, nodes.length);
  assertEquals(tooNear(nodes, places), null);
  assertEquals(spreadByForce(nodes, edges), places);
});

Deno.test("force layout: hostile: ids named like inherited properties", async () => {
  await expectPrototypeUntouched(() => {
    const nodes = PROTOTYPE_WORDS.map((word, at) => node(word, at * 10, 0));
    const edges = PROTOTYPE_WORDS.slice(1).map((word, at) =>
      edge(present(PROTOTYPE_WORDS[at], "the word before"), word)
    );
    const places = spreadByForce(nodes, edges);
    assertEquals(places.map((place) => place.id), [...PROTOTYPE_WORDS]);
    assertEquals(tooNear(nodes, places), null);
  });
});

Deno.test("force layout: hostile: look-alike ids are other blocks", () => {
  const nodes = [node("a"), node("а", 2000, 0), node("a​", 4000, 0)];
  const places = spreadByForce(nodes, [edge("a", "а")]);
  assertAlmostEquals(apart(nodes, places, 0, 1), LENGTH, 2);
  // The zero-width look-alike is joined to nothing and far from both, so it stays.
  assertEquals(byId(places)["a​"], [4000, 0]);
});

Deno.test("force layout: hostile: 10,000 blocks as a chain, a star, a crowd and a pile", () => {
  const count = 10_000;
  const crowd = Array.from(
    { length: count },
    (_, at) => node(`b${at}`, (at % 100) * 30, Math.floor(at / 100) * 30),
  );
  const pile = crowd.map((each) => node(each.id));
  const chain = Array.from({ length: count - 1 }, (_, at) => edge(`b${at}`, `b${at + 1}`));
  const star = Array.from({ length: count - 1 }, (_, at) => edge("b0", `b${at + 1}`));
  // Each run is checked apart; together they stay well within a few seconds.
  const started = performance.now();
  for (const [nodes, edges] of [[crowd, chain], [crowd, star], [crowd, []], [pile, []]] as const) {
    const places = spreadByForce(nodes, edges);
    assertEquals(places.length, count);
    assertEquals(tooNear(nodes, places), null);
  }
  const took = performance.now() - started;
  assertFasterThan(took, 15_000, `10,000 blocks spread four ways in ${took} ms`);
});
