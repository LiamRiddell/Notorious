/**
 * @module
 * Laying connected blocks out as a flow (#551): ranks one past every feeder, a tree with its root
 * level with the middle of its children, each of the four directions, a loop broken where it
 * closes, groups no flow joins laid out apart, the box kept at its top left corner; and the edges
 * of the input (no blocks, one, edges to blocks not given and to themselves, an edge twice) and
 * hostile ones (ids named like inherited properties, look-alike ids, 10,000 blocks in a chain, a
 * star and a tangle, every pair of 200 blocks joined). However the flow runs, no two blocks
 * overlap and the same input lays out the same way.
 */
import { assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import {
  GROUP_GAP,
  ITEM_GAP,
  LAYOUT_DIRECTIONS,
  layOutFlow,
  type LayoutNode,
  type LayoutPlace,
  RANK_GAP,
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
 * Whether any two of the laid out blocks overlap.
 */
function overlapping(nodes: readonly LayoutNode[], places: readonly LayoutPlace[]): string | null {
  const boxes = places.map((place, at) => {
    const size = present(nodes[at], "the node");
    return { id: place.id, x: place.x, y: place.y, w: size.w, h: size.h };
  });
  // Sorted by left edge, so only boxes that start before one ends are compared with it.
  boxes.sort((first, second) => first.x - second.x);
  for (const [at, box] of boxes.entries()) {
    for (const other of boxes.slice(at + 1)) {
      if (other.x >= box.x + box.w) break;
      if (other.y < box.y + box.h && box.y < other.y + other.h) return `${box.id} ${other.id}`;
    }
  }
  return null;
}

Deno.test("flow layout: a chain runs one rank a block, RANK_GAP apart", () => {
  const nodes = [node("a"), node("b", 10, 300), node("c", 500, 500)];
  const places = layOutFlow(nodes, [edge("a", "b"), edge("b", "c")], "right");
  const step = 100 + RANK_GAP;
  assertEquals(byId(places), { a: [0, 0], b: [step, 0], c: [2 * step, 0] });
});

Deno.test("flow layout: a tree's root sits level with the middle of its children", () => {
  const nodes = [node("root"), node("x"), node("y"), node("z")];
  const places = layOutFlow(
    nodes,
    [edge("root", "x"), edge("root", "y"), edge("root", "z")],
    "right",
  );
  const gap = 50 + ITEM_GAP;
  assertEquals(byId(places), {
    root: [0, gap],
    x: [100 + RANK_GAP, 0],
    y: [100 + RANK_GAP, gap],
    z: [100 + RANK_GAP, 2 * gap],
  });
});

Deno.test("flow layout: a block sits one rank past its furthest feeder", () => {
  // a feeds b and d; b feeds c; c feeds d: d goes after c, not beside b.
  const nodes = ["a", "b", "c", "d"].map((id) => node(id));
  const edges = [edge("a", "b"), edge("b", "c"), edge("c", "d"), edge("a", "d")];
  const places = byId(layOutFlow(nodes, edges, "right"));
  assertEquals(places["d"]?.[0], 3 * (100 + RANK_GAP));
});

Deno.test("flow layout: each direction turns the same layout", () => {
  const nodes = [node("root"), node("x"), node("y")];
  const edges = [edge("root", "x"), edge("root", "y")];
  assertEquals(byId(layOutFlow(nodes, edges, "right")), {
    root: [0, 45],
    x: [220, 0],
    y: [220, 90],
  });
  assertEquals(byId(layOutFlow(nodes, edges, "down")), {
    root: [70, 0],
    x: [0, 170],
    y: [140, 170],
  });
  assertEquals(byId(layOutFlow(nodes, edges, "left")), {
    root: [220, 45],
    x: [0, 0],
    y: [0, 90],
  });
  assertEquals(byId(layOutFlow(nodes, edges, "up")), {
    root: [70, 170],
    x: [0, 0],
    y: [140, 0],
  });
});

Deno.test("flow layout: the box starts where the old box started", () => {
  const nodes = [node("a", -500, 2000), node("b", 300, 1800)];
  const places = byId(layOutFlow(nodes, [edge("a", "b")], "down"));
  assertEquals(places, { a: [-500, 1800], b: [-500, 1800 + 50 + RANK_GAP] });
});

Deno.test("flow layout: a loop is broken where it closes, and every block still placed", () => {
  const nodes = [node("a"), node("b"), node("c")];
  const places = layOutFlow(nodes, [edge("a", "b"), edge("b", "c"), edge("c", "a")], "right");
  assertEquals(byId(places), { a: [0, 0], b: [220, 0], c: [440, 0] });
  // Two blocks feeding each other: the first found comes first.
  const pair = byId(layOutFlow([node("p"), node("q")], [edge("q", "p"), edge("p", "q")], "right"));
  assertEquals(pair, { p: [0, 0], q: [220, 0] });
});

Deno.test("flow layout: groups no flow joins are laid out apart, one after another", () => {
  const nodes = [
    node("first"),
    node("second"),
    node("lone", 0, 0, 30, 30),
    node("third"),
    node("fourth"),
  ];
  const places = byId(
    layOutFlow(nodes, [edge("first", "second"), edge("third", "fourth")], "right"),
  );
  assertEquals(places, {
    first: [0, 0],
    second: [220, 0],
    lone: [0, 50 + GROUP_GAP],
    third: [0, 50 + GROUP_GAP + 30 + GROUP_GAP],
    fourth: [220, 50 + GROUP_GAP + 30 + GROUP_GAP],
  });
});

Deno.test("flow layout: edge: no blocks, one block, and edges that join nothing laid out", () => {
  assertEquals(layOutFlow([], [edge("a", "b")], "right"), []);
  assertEquals(layOutFlow([node("a", 7, 9)], [], "up"), [{ id: "a", x: 7, y: 9 }]);
  const nodes = [node("a"), node("b")];
  // An edge to a block not given, one to itself and one given twice change nothing.
  const plain = layOutFlow(nodes, [edge("a", "b")], "right");
  const noisy = layOutFlow(
    nodes,
    [edge("a", "ghost"), edge("a", "a"), edge("a", "b"), edge("a", "b"), edge("ghost", "b")],
    "right",
  );
  assertEquals(noisy, plain);
});

Deno.test("flow layout: blocks of different sizes are centered in their column", () => {
  const nodes = [node("wide", 0, 0, 300, 50), node("small", 0, 0, 100, 50), node("end")];
  const places = byId(
    layOutFlow(nodes, [edge("wide", "end"), edge("small", "end")], "right"),
  );
  assertEquals(places["wide"], [0, 0]);
  assertEquals(places["small"], [100, 50 + ITEM_GAP]);
  assertEquals(places["end"]?.[0], 300 + RANK_GAP);
});

Deno.test("flow layout: no two blocks overlap and the same input lays out the same", () => {
  // A seeded tangle of blocks of many sizes, every direction.
  let seed = 7;
  const random = () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed / 2_147_483_648;
  };
  const nodes = Array.from(
    { length: 300 },
    (_, at) =>
      node(`n${at}`, random() * 4000, random() * 4000, 40 + random() * 300, 40 + random() * 200),
  );
  const edges = Array.from(
    { length: 600 },
    () => edge(`n${Math.floor(random() * 300)}`, `n${Math.floor(random() * 300)}`),
  );
  for (const direction of LAYOUT_DIRECTIONS) {
    const places = layOutFlow(nodes, edges, direction);
    assertEquals(places.length, nodes.length);
    assertEquals(overlapping(nodes, places), null, direction);
    assertEquals(layOutFlow(nodes, edges, direction), places, direction);
  }
});

Deno.test("flow layout: hostile: ids named like inherited properties", async () => {
  await expectPrototypeUntouched(() => {
    const nodes = PROTOTYPE_WORDS.map((word) => node(word));
    const edges = PROTOTYPE_WORDS.slice(1).map((word, at) =>
      edge(present(PROTOTYPE_WORDS[at], "the word before"), word)
    );
    const places = layOutFlow(nodes, edges, "right");
    assertEquals(
      places.map((place) => place.x),
      PROTOTYPE_WORDS.map((_, at) => at * (100 + RANK_GAP)),
    );
    assertEquals(overlapping(nodes, places), null);
  });
});

Deno.test("flow layout: hostile: look-alike ids are other blocks", () => {
  const nodes = [node("a"), node("а"), node("a​")];
  const places = byId(layOutFlow(nodes, [edge("a", "а"), edge("а", "a​")], "right"));
  assertEquals(places, { a: [0, 0], "а": [220, 0], "a​": [440, 0] });
});

Deno.test("flow layout: hostile: 10,000 blocks in a chain, a star and a tangle stay quick", () => {
  const count = 10_000;
  const nodes = Array.from({ length: count }, (_, at) => node(`b${at}`, at % 97, at % 89));
  const chain = Array.from({ length: count - 1 }, (_, at) => edge(`b${at}`, `b${at + 1}`));
  const star = Array.from({ length: count - 1 }, (_, at) => edge("b0", `b${at + 1}`));
  const tangle = Array.from(
    { length: 30_000 },
    (_, at) => edge(`b${(at * 7919) % count}`, `b${(at * 104_729) % count}`),
  );
  const started = performance.now();
  // A chain this long would overflow a recursive walk; the walk keeps its own stack.
  const laidChain = layOutFlow(nodes, chain, "down");
  assertEquals(laidChain.at(-1)?.y, (count - 1) * (50 + RANK_GAP));
  const laidStar = layOutFlow(nodes, star, "right");
  assertEquals(new Set(laidStar.slice(1).map((place) => place.x)).size, 1);
  assertEquals(layOutFlow(nodes, tangle, "left").length, count);
  const took = performance.now() - started;
  assertFasterThan(took, 5_000, `10,000 blocks laid out three ways in ${took} ms`);
});

Deno.test("flow layout: hostile: every pair of 200 blocks joined", () => {
  const nodes = Array.from({ length: 200 }, (_, at) => node(`k${at}`));
  const edges = nodes.flatMap((from) =>
    nodes.flatMap((to) => from.id === to.id ? [] : [edge(from.id, to.id)])
  );
  const places = layOutFlow(nodes, edges, "right");
  assertEquals(places.length, 200);
  assertEquals(overlapping(nodes, places), null);
});
