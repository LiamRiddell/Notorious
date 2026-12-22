/**
 * @module
 * Laying connected blocks out as a tidy tree or a mind map (#1264): a root centered over its
 * children, a parent over the first and last of its children, subtrees packed as close as their
 * nearest levels allow, levels as wide as their widest block, the four directions, a block with
 * two parents under the first, a loop passed over, trees apart, the box kept at its top left
 * corner; a mind map's root in the middle with its branches shared by width; the engines by name;
 * and the edges of the input (no blocks, one, edges to blocks not given, to themselves and twice,
 * an id given twice) and hostile ones (ids named like inherited properties, look-alike ids, a
 * chain, a star and a random tree of 10,000 blocks, every pair of 200 blocks joined). However the
 * tree runs, no two blocks overlap and the same input lays out the same way.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import {
  GROUP_GAP,
  ITEM_GAP,
  LAYOUT_DIRECTIONS,
  LAYOUT_ENGINE_DIRECTION,
  LAYOUT_ENGINE_SIDES,
  LAYOUT_ENGINES,
  layOutBy,
  layOutFlow,
  layOutMindMap,
  type LayoutNode,
  type LayoutPlace,
  layOutTree,
  RANK_GAP,
  spreadByForce,
} from "../blocks.ts";
import { layOutBy as pageLayOutBy } from "../src/blocks/pageLayoutRun.ts";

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
 * Whether any two of the laid out blocks overlap; the first pair that does, or null.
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

/**
 * A seeded random number from 0 to 1, the same every run.
 */
function seeded(start: number): () => number {
  let seed = start;
  return () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed / 2_147_483_648;
  };
}

/**
 * A random tree of `count` blocks of many sizes: each block's parent one of the blocks before it.
 */
function randomTree(count: number, start: number) {
  const random = seeded(start);
  const nodes = Array.from(
    { length: count },
    (_, at) =>
      node(`n${at}`, random() * 4000, random() * 4000, 40 + random() * 300, 40 + random() * 200),
  );
  const edges = Array.from(
    { length: count - 1 },
    (_, at) => edge(`n${Math.floor(random() * (at + 1))}`, `n${at + 1}`),
  );
  return { nodes, edges };
}

const LEVEL = 50 + RANK_GAP;

Deno.test("tree layout: a root is centered over its children, a level down", () => {
  const nodes = [node("r"), node("a"), node("b", 200), node("c", 400)];
  const places = layOutTree(nodes, [edge("r", "a"), edge("r", "b"), edge("r", "c")], "down");
  const step = 100 + ITEM_GAP;
  assertEquals(byId(places), {
    "r": [step, 0],
    "a": [0, LEVEL],
    "b": [step, LEVEL],
    "c": [2 * step, LEVEL],
  });
});

Deno.test("tree layout: each parent sits over the middle of the first and last of its children", () => {
  const nodes = [node("r"), node("a"), node("b", 500), node("a1"), node("a2", 50), node("b1", 600)];
  const edges = [edge("r", "a"), edge("r", "b"), edge("a", "a1"), edge("a", "a2"), edge("b", "b1")];
  const places = byId(layOutTree(nodes, edges, "down"));
  // a1 and a2 side by side, a over them; b1 alone, b over it; r over a and b.
  assertEquals(places["a1"], [0, 2 * LEVEL]);
  assertEquals(places["a2"], [140, 2 * LEVEL]);
  assertEquals(places["a"], [70, LEVEL]);
  assertEquals(places["b1"], [280, 2 * LEVEL]);
  assertEquals(places["b"], [280, LEVEL]);
  assertEquals(places["r"], [175, 0]);
});

Deno.test("tree layout: a narrow subtree tucks under a wide parent's neighbor, by levels", () => {
  // a has a wide row of four children; b has none, so b sits beside a, not beside a's children.
  const nodes = [
    node("r"),
    node("a"),
    node("b", 900),
    ...["1", "2", "3", "4"].map((id) => node(`a${id}`, Number(id) * 10)),
  ];
  const edges = [
    edge("r", "a"),
    edge("r", "b"),
    ...["1", "2", "3", "4"].map((id) => edge("a", `a${id}`)),
  ];
  const places = byId(layOutTree(nodes, edges, "down"));
  const [ax] = present(places["a"]);
  const [bx] = present(places["b"]);
  assertEquals(bx - ax, 100 + ITEM_GAP, "b is one gap past a on their level");
});

Deno.test("tree layout: a level is a column as wide as its widest block, blocks centered in it", () => {
  const nodes = [node("r", 0, 0, 100, 300), node("a", 0, 0, 100, 50), node("b", 0, 100, 100, 80)];
  const places = byId(layOutTree(nodes, [edge("r", "a"), edge("r", "b")], "right"));
  // Running right, the root is 100 wide, so the next level starts 100 + RANK_GAP along.
  assertEquals(present(places["a"])[0], 100 + RANK_GAP);
  assertEquals(present(places["b"])[0], 100 + RANK_GAP);
  const wide = [node("r"), node("a", 0, 0, 300, 50), node("b", 400, 0, 100, 50)];
  const across = byId(layOutTree(wide, [edge("r", "a"), edge("r", "b")], "right"));
  // a is 300 long along the flow, b 100: b is centered in the 300 column.
  assertEquals(present(across["a"])[0], 100 + RANK_GAP);
  assertEquals(present(across["b"])[0], 100 + RANK_GAP + 100);
});

Deno.test("tree layout: each direction puts the root first that way", () => {
  const nodes = [node("r"), node("a"), node("b", 200, 100)];
  const edges = [edge("r", "a"), edge("r", "b")];
  const down = byId(layOutTree(nodes, edges, "down"));
  assertEquals(present(down["r"])[1] < present(down["a"])[1], true);
  const up = byId(layOutTree(nodes, edges, "up"));
  assertEquals(present(up["r"])[1] > present(up["a"])[1], true);
  const right = byId(layOutTree(nodes, edges, "right"));
  assertEquals(present(right["r"])[0] < present(right["a"])[0], true);
  const left = byId(layOutTree(nodes, edges, "left"));
  assertEquals(present(left["r"])[0] > present(left["a"])[0], true);
});

Deno.test("tree layout: the box starts at the top left corner of the box before", () => {
  const nodes = [node("r", 300, 700), node("a", 900, 400), node("b", 500, 1000)];
  for (const direction of LAYOUT_DIRECTIONS) {
    const places = layOutTree(nodes, [edge("r", "a"), edge("r", "b")], direction);
    assertEquals(Math.min(...places.map((place) => place.x)), 300, direction);
    assertEquals(Math.min(...places.map((place) => place.y)), 400, direction);
  }
});

Deno.test("tree layout: children keep the order they stand in across the flow", () => {
  const nodes = [node("r"), node("late", 900), node("early", 100)];
  const places = byId(layOutTree(nodes, [edge("r", "late"), edge("r", "early")], "down"));
  assert(present(places["early"])[0] < present(places["late"])[0]);
});

Deno.test("tree layout: a block with two parents is placed under the first", () => {
  const nodes = [node("p"), node("q", 400), node("child", 200)];
  const edges = [edge("q", "child"), edge("p", "child")];
  const places = byId(layOutTree(nodes, edges, "down"));
  // q came first, so child sits under q, and p is a root of its own.
  assertEquals(present(places["child"])[1], LEVEL);
  assertEquals(present(places["q"])[0], present(places["child"])[0]);
  assertEquals(present(places["p"])[1], 0);
});

Deno.test("tree layout: a loop is passed over where it would close", () => {
  const nodes = [node("a"), node("b", 0, 100), node("c", 0, 200)];
  const edges = [edge("a", "b"), edge("b", "c"), edge("c", "a")];
  const places = byId(layOutTree(nodes, edges, "down"));
  assertEquals(places, { a: [0, 0], b: [0, LEVEL], c: [0, 2 * LEVEL] });
});

Deno.test("tree layout: trees no connector joins are GROUP_GAP apart across the flow", () => {
  const nodes = [node("a"), node("a1"), node("b", 600), node("b1", 600)];
  const places = byId(layOutTree(nodes, [edge("a", "a1"), edge("b", "b1")], "down"));
  assertEquals(places, { a: [0, 0], a1: [0, LEVEL], b: [100 + GROUP_GAP, 0], b1: [180, LEVEL] });
});

Deno.test("tree layout: edges: no blocks, one, unknown and self edges, an edge twice, an id twice", () => {
  assertEquals(layOutTree([], [edge("a", "b")], "down"), []);
  assertEquals(layOutTree([node("a", 5, 6)], [], "down"), [{ id: "a", x: 5, y: 6 }]);
  const nodes = [node("a"), node("b", 300)];
  const odd = [edge("a", "nowhere"), edge("a", "a"), edge("a", "b"), edge("a", "b")];
  assertEquals(byId(layOutTree(nodes, odd, "down")), { a: [0, 0], b: [0, LEVEL] });
  // The second "a" is joined by no edge, so it is a tree of its own.
  const twice = layOutTree([node("a"), node("a", 500), node("b", 300)], [edge("a", "b")], "down");
  assertEquals(twice.length, 3);
  assertEquals(overlapping([node("a"), node("a"), node("b")], twice), null);
});

Deno.test("mind map: the root sits in the middle, its branches shared right and left", () => {
  const nodes = [
    node("r"),
    node("a", 0, 0),
    node("b", 0, 100),
    node("c", 0, 200),
    node("d", 0, 300),
  ];
  const edges = ["a", "b", "c", "d"].map((id) => edge("r", id));
  const places = byId(layOutMindMap(nodes, edges));
  const column = 100 + RANK_GAP;
  // a and c to the right, b and d to the left, each side centered on the root.
  assertEquals(places, {
    "r": [column, 45],
    "a": [2 * column, 0],
    "b": [0, 0],
    "c": [2 * column, 90],
    "d": [0, 90],
  });
});

Deno.test("mind map: a wide branch is balanced by the narrow ones on the other side", () => {
  const leaves = ["1", "2", "3", "4"].map((id) => node(`w${id}`, 0, Number(id) * 10));
  const nodes = [node("r"), node("wide", 0, 0), node("x", 0, 100), node("y", 0, 200), ...leaves];
  const edges = [
    edge("r", "wide"),
    edge("r", "x"),
    edge("r", "y"),
    ...leaves.map((leaf) => edge("wide", leaf.id)),
  ];
  const places = byId(layOutMindMap(nodes, edges));
  const rootX = present(places["r"])[0];
  // wide goes right first; x and y both go left, since wide's side holds more.
  assert(present(places["wide"])[0] > rootX);
  assert(present(places["x"])[0] < rootX);
  assert(present(places["y"])[0] < rootX);
  // wide's leaves run on away from the root, to the right.
  for (const leaf of leaves) assert(present(places[leaf.id])[0] > present(places["wide"])[0]);
});

Deno.test("mind map: a left branch's children run left, and maps apart stack down", () => {
  const nodes = [
    node("r"),
    node("a"),
    node("b", 0, 100),
    node("b1"),
    node("s", 0, 900),
    node("s1"),
  ];
  const edges = [edge("r", "a"), edge("r", "b"), edge("b", "b1"), edge("s", "s1")];
  const places = byId(layOutMindMap(nodes, edges));
  assert(present(places["b"])[0] < present(places["r"])[0]);
  assert(present(places["b1"])[0] < present(places["b"])[0]);
  // The second map starts GROUP_GAP under the first.
  assert(present(places["s"])[1] >= present(places["r"])[1] + 50 + GROUP_GAP);
  assertEquals(overlapping(nodes, layOutMindMap(nodes, edges)), null);
});

Deno.test("tree layout: no two blocks overlap and the same input lays out the same", () => {
  const { nodes, edges } = randomTree(400, 11);
  for (const direction of LAYOUT_DIRECTIONS) {
    const places = layOutTree(nodes, edges, direction);
    assertEquals(places.length, nodes.length);
    assertEquals(overlapping(nodes, places), null, direction);
    assertEquals(layOutTree(nodes, edges, direction), places, direction);
  }
  const map = layOutMindMap(nodes, edges);
  assertEquals(overlapping(nodes, map), null, "mind map");
  assertEquals(layOutMindMap(nodes, edges), map);
});

Deno.test("layout engines: each engine by name, with its own default direction and sides", () => {
  // Every engine: the ones going all the way around (#1265), then the ones reading no connectors
  // (#1266) last.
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
  // A grid and a packing, like the force layout and a mind map, run no way and lay out no flow.
  assertEquals(LAYOUT_ENGINE_DIRECTION, {
    layers: "right",
    force: null,
    tree: "down",
    mindMap: null,
    radial: null,
    circle: null,
    grid: null,
    pack: null,
  });
  assertEquals(LAYOUT_ENGINE_SIDES, {
    layers: true,
    force: false,
    tree: true,
    mindMap: true,
    radial: true,
    circle: true,
    grid: false,
    pack: false,
  });
  const nodes = [node("r"), node("a", 300), node("b", 0, 300)];
  const edges = [edge("r", "a"), edge("r", "b")];
  assertEquals(layOutBy("layers", nodes, edges), layOutFlow(nodes, edges, "right"));
  assertEquals(layOutBy("layers", nodes, edges, "up"), layOutFlow(nodes, edges, "up"));
  assertEquals(layOutBy("force", nodes, edges), spreadByForce(nodes, edges));
  assertEquals(layOutBy("tree", nodes, edges), layOutTree(nodes, edges, "down"));
  assertEquals(layOutBy("tree", nodes, edges, "left"), layOutTree(nodes, edges, "left"));
  assertEquals(layOutBy("mindMap", nodes, edges), layOutMindMap(nodes, edges));
});

Deno.test("layout engines: the page's stand-in refuses by name", () => {
  assertThrows(() => pageLayOutBy("tree", [node("a")], []), Error, "collaboration server");
});

Deno.test("tree layout: hostile: ids named like inherited properties", async () => {
  await expectPrototypeUntouched(() => {
    const nodes = PROTOTYPE_WORDS.map((word) => node(word));
    const edges = PROTOTYPE_WORDS.slice(1).map((word, at) =>
      edge(present(PROTOTYPE_WORDS[at], "the word before"), word)
    );
    const places = layOutTree(nodes, edges, "down");
    assertEquals(
      places.map((place) => place.y),
      PROTOTYPE_WORDS.map((_, at) => at * LEVEL),
    );
    assertEquals(overlapping(nodes, layOutMindMap(nodes, edges)), null);
  });
});

Deno.test("tree layout: hostile: look-alike ids are other blocks", () => {
  const nodes = [node("a"), node("а"), node("a​")];
  const places = byId(layOutTree(nodes, [edge("a", "а"), edge("а", "a​")], "down"));
  assertEquals(places, { a: [0, 0], "а": [0, LEVEL], "a​": [0, 2 * LEVEL] });
});

Deno.test("tree layout: hostile: 10,000 blocks as a chain, a star and a random tree stay quick", () => {
  const count = 10_000;
  const nodes = Array.from({ length: count }, (_, at) => node(`b${at}`, at % 97, at % 89));
  const chain = Array.from({ length: count - 1 }, (_, at) => edge(`b${at}`, `b${at + 1}`));
  const star = Array.from({ length: count - 1 }, (_, at) => edge("b0", `b${at + 1}`));
  const random = randomTree(count, 5);
  const started = performance.now();
  // A chain this long would overflow a recursive walk; every walk here keeps its own list.
  assertEquals(layOutTree(nodes, chain, "down").at(-1)?.y, (count - 1) * LEVEL);
  const laidStar = layOutTree(nodes, star, "right");
  assertEquals(new Set(laidStar.slice(1).map((place) => place.x)).size, 1);
  const map = layOutMindMap(nodes, star);
  assertEquals(overlapping(nodes, map), null);
  const tree = layOutTree(random.nodes, random.edges, "up");
  assertEquals(overlapping(random.nodes, tree), null);
  const took = performance.now() - started;
  // The time is held to its budget by `deno task benchmark:layout`; this only catches a blowup.
  assertFasterThan(took, 5_000, `10,000 blocks laid out four ways in ${took} ms`);
});

Deno.test("tree layout: hostile: every pair of 200 blocks joined", () => {
  const nodes = Array.from({ length: 200 }, (_, at) => node(`k${at}`));
  const edges = nodes.flatMap((from) =>
    nodes.flatMap((to) => from.id === to.id ? [] : [edge(from.id, to.id)])
  );
  const places = layOutTree(nodes, edges, "down");
  assertEquals(places.length, 200);
  assertEquals(overlapping(nodes, places), null);
  assertEquals(overlapping(nodes, layOutMindMap(nodes, edges)), null);
});
