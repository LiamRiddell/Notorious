/**
 * @module
 * Laying connected blocks out as a radial tree or a circle (#1265): the root in the middle, each
 * ring one connector further out and clear of the ring inside it, children inside their parent's
 * share of the turn and in the order they stand, the middle chosen as the root or the most
 * connected block, sets apart in a row; every block evenly on one circle, the first at the top, in
 * a deepest first walk so a tree's connectors never cross, the ring sized by the widest block; the
 * box kept at its top left corner; the engines by name; the edges of the input (no blocks, one,
 * unknown and self edges, an edge twice, an id twice) and hostile ones (ids named like inherited
 * properties, look-alike ids, a chain, a star and a random tree of 10,000 blocks, every pair of
 * 200 blocks joined). However they are joined, no two blocks overlap and the same input lays out
 * the same way.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import {
  GROUP_GAP,
  ITEM_GAP,
  layOutBy,
  layOutCircle,
  type LayoutNode,
  type LayoutPlace,
  layOutRadial,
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
 * The middle of each laid out block, by id, for blocks 100 by 50 unless `nodes` says otherwise.
 */
function middles(
  places: readonly LayoutPlace[],
  nodes: readonly LayoutNode[] = [],
): Record<string, { x: number; y: number }> {
  const out: Record<string, { x: number; y: number }> = {};
  for (const [at, place] of places.entries()) {
    const size = nodes[at] ?? node(place.id);
    out[place.id] = { x: place.x + size.w / 2, y: place.y + size.h / 2 };
  }
  return out;
}

/**
 * How far apart two points are.
 */
function distance(first: { x: number; y: number }, second: { x: number; y: number }): number {
  return Math.hypot(first.x - second.x, first.y - second.y);
}

/**
 * The angle of `point` around `middle`.
 */
function angleAround(point: { x: number; y: number }, middle: { x: number; y: number }): number {
  return Math.atan2(point.y - middle.y, point.x - middle.x);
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
 * A random tree of `count` blocks of many sizes, from a fixed seed: each block's parent one of
 * the blocks before it.
 */
function randomTree(count: number, start: number) {
  let seed = start;
  const random = () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed / 2_147_483_648;
  };
  const nodes = Array.from(
    { length: count },
    (_, at) =>
      node(`n${at}`, random() * 4000, random() * 4000, 40 + random() * 300, 40 + random() * 200),
  );
  const edges = Array.from(
    { length: Math.max(0, count - 1) },
    (_, at) => edge(`n${Math.floor(random() * (at + 1))}`, `n${at + 1}`),
  );
  return { nodes, edges };
}

const DIAGONAL = Math.hypot(100, 50);

Deno.test("radial layout: the root in the middle, its children evenly on the first ring", () => {
  const nodes = [node("r"), node("a", 500), node("b", 0, 500), node("c", -500), node("d", 0, -500)];
  const edges = ["a", "b", "c", "d"].map((id) => edge("r", id));
  const at = middles(layOutRadial(nodes, edges));
  const root = present(at["r"]);
  // Each child has a quarter of the turn, so the ring is set by the gap from the root.
  const ring = DIAGONAL + RANK_GAP;
  const angles = ["d", "a", "b", "c"].map((id) => {
    assertAlmostEquals(distance(present(at[id]), root), ring, 1e-6, id);
    return angleAround(present(at[id]), root);
  });
  for (let k = 1; k < angles.length; k++) {
    assertAlmostEquals(present(angles[k]) - present(angles[k - 1]), Math.PI / 2, 1e-6);
  }
});

Deno.test("radial layout: each ring one connector further out, inside its parent's share", () => {
  const nodes = [node("r"), node("a", 500), node("b", -500), node("a1", 900), node("a2", 900, 99)];
  const edges = [edge("r", "a"), edge("r", "b"), edge("a", "a1"), edge("a", "a2")];
  const at = middles(layOutRadial(nodes, edges));
  const root = present(at["r"]);
  const first = distance(present(at["a"]), root);
  assertAlmostEquals(distance(present(at["b"]), root), first, 1e-6);
  const second = distance(present(at["a1"]), root);
  assertAlmostEquals(distance(present(at["a2"]), root), second, 1e-6);
  assert(second >= first + DIAGONAL + RANK_GAP - 1e-6, `${second} after ${first}`);
  // a holds two of the three leaves' room, so its share is the wider and its children sit in it.
  const aAngle = angleAround(present(at["a"]), root);
  for (const id of ["a1", "a2"]) {
    const gap = Math.abs(angleAround(present(at[id]), root) - aAngle);
    assert(Math.min(gap, 2 * Math.PI - gap) < Math.PI / 2, id);
  }
});

Deno.test("radial layout: the middle is the most connected root, else the most connected block", () => {
  // b has the most connectors, but a is the only block no connector leads to.
  const rooted = [node("a"), node("b", 200), node("c", 400), node("d", 200, 200)];
  const tree = middles(layOutRadial(rooted, [edge("a", "b"), edge("b", "c"), edge("b", "d")]));
  const firstRing = distance(present(tree["b"]), present(tree["a"]));
  assertAlmostEquals(firstRing, DIAGONAL + RANK_GAP, 1e-6);
  assert(distance(present(tree["c"]), present(tree["a"])) > DIAGONAL + RANK_GAP);
  // Every block of a loop has a connector leading to it, so the most connected, c, is the middle.
  const loop = [node("a"), node("b", 200), node("c", 400), node("d", 600)];
  const edges = [edge("a", "b"), edge("b", "c"), edge("c", "a"), edge("c", "d")];
  const around = middles(layOutRadial(loop, edges));
  for (const id of ["a", "b", "d"]) {
    assertAlmostEquals(
      distance(present(around[id]), present(around["c"])),
      DIAGONAL + RANK_GAP,
      1e-6,
    );
  }
});

Deno.test("radial layout: children keep the order they stand in around the middle", () => {
  const nodes = [node("r"), node("right", 600), node("below", 0, 600), node("left", -600)];
  const at = middles(layOutRadial(nodes, ["left", "below", "right"].map((id) => edge("r", id))));
  const root = present(at["r"]);
  // The first child by angle, right, keeps its place; the others follow it clockwise, a third of
  // the turn each, as they stood.
  const angles = ["right", "below", "left"].map((id) => angleAround(present(at[id]), root));
  assertAlmostEquals(present(angles[0]), 0, 1e-6);
  assertAlmostEquals(present(angles[1]), 2 * Math.PI / 3, 1e-6);
  assertAlmostEquals(present(angles[2]), -2 * Math.PI / 3, 1e-6);
});

Deno.test("radial layout: sets no connector joins go one after another, GROUP_GAP apart", () => {
  const nodes = [node("a"), node("a1", 0, 300), node("b", 2000), node("b1", 2000, 300)];
  const places = layOutRadial(nodes, [edge("a", "a1"), edge("b", "b1")]);
  const left = places.slice(0, 2);
  const right = places.slice(2);
  const end = Math.max(...left.map((place) => place.x + 100));
  assertAlmostEquals(Math.min(...right.map((place) => place.x)), end + GROUP_GAP, 1e-6);
  assertEquals(
    Math.min(...left.map((place) => place.y)),
    Math.min(...right.map((place) => place.y)),
  );
});

Deno.test("radial and circle layouts: the box starts at the top left corner of the box before", () => {
  const nodes = [node("r", 300, 700), node("a", 900, 400), node("b", 500, 1000)];
  for (const layOut of [layOutRadial, layOutCircle]) {
    const places = layOut(nodes, [edge("r", "a"), edge("r", "b")]);
    assertAlmostEquals(Math.min(...places.map((place) => place.x)), 300, 1e-6);
    assertAlmostEquals(Math.min(...places.map((place) => place.y)), 400, 1e-6);
  }
});

Deno.test("radial and circle layouts: edges: no blocks, one, odd edges, an id twice", () => {
  for (const layOut of [layOutRadial, layOutCircle]) {
    assertEquals(layOut([], [edge("a", "b")]), []);
    assertEquals(layOut([node("a", 5, 6)], [edge("a", "a")]), [{ id: "a", x: 5, y: 6 }]);
    const odd = [edge("a", "nowhere"), edge("a", "a"), edge("a", "b"), edge("a", "b")];
    const plain = layOut([node("a"), node("b", 300)], [edge("a", "b")]);
    assertEquals(layOut([node("a"), node("b", 300)], odd), plain);
    // The second "a" is joined by no edge, so it is a set of its own.
    const twiceNodes = [node("a"), node("a", 500), node("b", 300)];
    const twice = layOut(twiceNodes, [edge("a", "b")]);
    assertEquals(twice.length, 3);
    assertEquals(overlapping(twiceNodes, twice), null);
  }
});

Deno.test("circle layout: every block evenly on one ring, the first at the top, clockwise", () => {
  const nodes = Array.from({ length: 6 }, (_, at) => node(`c${at}`, at * 200));
  const edges = nodes.slice(1).map((block, at) => edge(`c${at}`, block.id));
  const at = middles(layOutCircle(nodes, edges));
  const points = nodes.map((block) => present(at[block.id]));
  const middle = {
    x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
    y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
  };
  // Any two blocks are one sixth of the turn apart at least, so that chord clears the widest.
  const radius = (DIAGONAL + ITEM_GAP) / (2 * Math.sin(Math.PI / 6));
  for (const [k, point] of points.entries()) {
    assertAlmostEquals(distance(point, middle), radius, 1e-6);
    const angle = -Math.PI / 2 + (2 * Math.PI * k) / 6;
    assertAlmostEquals(point.x - middle.x, radius * Math.cos(angle), 1e-6);
    assertAlmostEquals(point.y - middle.y, radius * Math.sin(angle), 1e-6);
  }
});

Deno.test("circle layout: two blocks a diagonal and a gap apart, a wide block sizes the ring", () => {
  const pair = middles(layOutCircle([node("a"), node("b", 900)], [edge("a", "b")]));
  assertAlmostEquals(distance(present(pair["a"]), present(pair["b"])), DIAGONAL + ITEM_GAP, 1e-6);
  const nodes = [node("a"), node("wide", 300, 0, 600, 400), node("b", 600)];
  const places = layOutCircle(nodes, [edge("a", "wide"), edge("wide", "b")]);
  assertEquals(overlapping(nodes, places), null);
});

Deno.test("circle layout: the order follows the connectors, so a tree's lines never cross", () => {
  // The blocks stand scrambled, but the chain runs once around the ring in connector order.
  const scrambled = [3, 0, 4, 1, 5, 2].map((place, at) => node(`s${at}`, place * 200));
  const chain = scrambled.slice(1).map((block, at) => edge(`s${at}`, block.id));
  const at = middles(layOutCircle(scrambled, chain));
  const top = present(at["s1"]);
  // s1 stands first along the board, so it is at the top and its chain runs out both ways.
  assert(scrambled.every((block) => present(at[block.id]).y >= top.y - 1e-6));
  const { nodes, edges } = randomTree(80, 3);
  const places = layOutCircle(nodes, edges);
  const step = new Map(places.map((place, k) => [place.id, k]));
  const centers = middles(places, nodes);
  const middle = {
    x: Object.values(centers).reduce((sum, point) => sum + point.x, 0) / nodes.length,
    y: Object.values(centers).reduce((sum, point) => sum + point.y, 0) / nodes.length,
  };
  const turn = (id: string) => {
    const angle = angleAround(present(centers[id]), middle) + Math.PI / 2;
    return (angle + 4 * Math.PI) % (2 * Math.PI);
  };
  const chords = edges.map(({ from, to }) => [turn(from), turn(to)].sort((one, two) => one - two));
  // Two chords of a circle cross when exactly one end of one lies between the ends of the other;
  // two that share an end meet there and do not cross.
  for (const [k, [low, high]] of chords.entries()) {
    for (const [other, otherHigh] of chords.slice(k + 1)) {
      const inside = (angle = 0) => angle > (low ?? 0) + 1e-9 && angle < (high ?? 0) - 1e-9;
      assert(
        inside(other) === inside(otherHigh) ||
          [other, otherHigh].some((end) =>
            [low, high].some((mine) => Math.abs((end ?? 0) - (mine ?? 0)) < 1e-9)
          ),
        `chords ${k} cross`,
      );
    }
  }
  assert(step.size === nodes.length);
});

Deno.test("radial and circle layouts: no two blocks overlap and the same input lays out the same", () => {
  const { nodes, edges } = randomTree(400, 11);
  // A few loose blocks and a second tree, so the sets are laid out apart too.
  const more = [...nodes, node("loose", 50, 50), node("other", 90, 90), node("other1", 0, 900)];
  const all = [...edges, edge("other", "other1"), edge("n3", "n7"), edge("n9", "n2")];
  for (const layOut of [layOutRadial, layOutCircle]) {
    const places = layOut(more, all);
    assertEquals(places.length, more.length);
    assertEquals(overlapping(more, places), null);
    assertEquals(layOut(more, all), places);
  }
});

Deno.test("radial and circle layouts: each engine by name", () => {
  const nodes = [node("r"), node("a", 300), node("b", 0, 300)];
  const edges = [edge("r", "a"), edge("r", "b")];
  assertEquals(layOutBy("radial", nodes, edges), layOutRadial(nodes, edges));
  assertEquals(layOutBy("circle", nodes, edges), layOutCircle(nodes, edges));
});

Deno.test("radial and circle layouts: hostile: ids named like inherited properties", async () => {
  await expectPrototypeUntouched(() => {
    const nodes = PROTOTYPE_WORDS.map((word, at) => node(word, at * 10));
    const edges = PROTOTYPE_WORDS.slice(1).map((word, at) =>
      edge(present(PROTOTYPE_WORDS[at], "the word before"), word)
    );
    for (const layOut of [layOutRadial, layOutCircle]) {
      const places = layOut(nodes, edges);
      assertEquals(places.map((place) => place.id), [...PROTOTYPE_WORDS]);
      assertEquals(overlapping(nodes, places), null);
    }
  });
});

Deno.test("radial and circle layouts: hostile: look-alike ids are other blocks", () => {
  const nodes = [node("a"), node("а", 300), node("a​", 600)];
  const at = middles(layOutRadial(nodes, [edge("a", "а"), edge("а", "a​")]));
  assertAlmostEquals(distance(present(at["а"]), present(at["a"])), DIAGONAL + RANK_GAP, 1e-6);
  assert(distance(present(at["a​"]), present(at["a"])) > DIAGONAL + RANK_GAP);
  assertEquals(layOutCircle(nodes, []).length, 3);
});

Deno.test("radial and circle layouts: hostile: 10,000 blocks as a chain, a star and a random tree", () => {
  const count = 10_000;
  const nodes = Array.from({ length: count }, (_, at) => node(`b${at}`, at % 97, at % 89));
  const chain = Array.from({ length: count - 1 }, (_, at) => edge(`b${at}`, `b${at + 1}`));
  const star = Array.from({ length: count - 1 }, (_, at) => edge("b0", `b${at + 1}`));
  const random = randomTree(count, 5);
  const started = performance.now();
  // A chain this long would overflow a recursive walk; every walk here keeps its own list.
  for (const layOut of [layOutRadial, layOutCircle]) {
    for (const edges of [chain, star]) assertEquals(overlapping(nodes, layOut(nodes, edges)), null);
    assertEquals(overlapping(random.nodes, layOut(random.nodes, random.edges)), null);
  }
  const took = performance.now() - started;
  // The time is held to its budget by `deno task benchmark:layout`; this only catches a blowup.
  assertFasterThan(took, 5_000, `10,000 blocks laid out six ways in ${took} ms`);
});

Deno.test("radial and circle layouts: hostile: every pair of 200 blocks joined", () => {
  const nodes = Array.from({ length: 200 }, (_, at) => node(`k${at}`, at));
  const edges = nodes.flatMap((from) =>
    nodes.flatMap((to) => from.id === to.id ? [] : [edge(from.id, to.id)])
  );
  for (const layOut of [layOutRadial, layOutCircle]) {
    const places = layOut(nodes, edges);
    assertEquals(places.length, 200);
    assertEquals(overlapping(nodes, places), null);
  }
});
