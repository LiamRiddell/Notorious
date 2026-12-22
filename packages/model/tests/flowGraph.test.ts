/**
 * @module
 * The board read as a graph of flows (#530): incomers, outgoers, the connectors touching a block,
 * every block a flow reaches and whether one flows into another, over ordinary boards, the edges
 * of the input (free ends, loops, parallel connectors, ids given twice, depths of zero and none)
 * and hostile ones (ids named like inherited properties, look-alike ids, 100,000 connectors in a
 * chain and a star).
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { type FlowEdge, FlowGraph } from "../blocks.ts";

/**
 * A connector `id` from block `from` to block `to`.
 */
function edge(id: string, from: string, to: string): FlowEdge {
  return { id, from, to };
}

/**
 * a feeds b and c, b feeds d, c feeds d, and d feeds e.
 */
const DIAMOND = [
  edge("c1", "a", "b"),
  edge("c2", "a", "c"),
  edge("c3", "b", "d"),
  edge("c4", "c", "d"),
  edge("c5", "d", "e"),
];

Deno.test("flow graph: incomers and outgoers are the blocks next to a block each way", () => {
  const graph = new FlowGraph(DIAMOND);
  assertEquals(graph.edgeCount, 5);
  assertEquals(graph.outgoers("a"), ["b", "c"]);
  assertEquals(graph.incomers("a"), []);
  assertEquals(graph.incomers("d"), ["b", "c"]);
  assertEquals(graph.outgoers("d"), ["e"]);
  assertEquals(graph.connectedEdges("d"), ["c5", "c3", "c4"]);
  assertEquals(graph.edge("c3"), { from: "b", to: "d" });
  assertEquals(graph.edge("nowhere"), undefined);
});

Deno.test("flow graph: a reach follows the connectors one way or both, nearest first", () => {
  const graph = new FlowGraph(DIAMOND);
  assertEquals(graph.reach("a", "out"), [
    { id: "b", depth: 1 },
    { id: "c", depth: 1 },
    { id: "d", depth: 2 },
    { id: "e", depth: 3 },
  ]);
  assertEquals(graph.reach("a", "out", 1), [{ id: "b", depth: 1 }, { id: "c", depth: 1 }]);
  assertEquals(graph.reach("e", "in", 2), [{ id: "d", depth: 1 }, { id: "b", depth: 2 }, {
    id: "c",
    depth: 2,
  }]);
  assertEquals(graph.reach("b", "both", 1), [{ id: "d", depth: 1 }, { id: "a", depth: 1 }]);
  assertEquals(graph.reach("b", "both").map((step) => step.id), ["d", "a", "e", "c"]);
});

Deno.test("flow graph: a path runs only the way the connectors go", () => {
  const graph = new FlowGraph(DIAMOND);
  assert(graph.hasPath("a", "e"));
  assert(graph.hasPath("b", "d"));
  assert(!graph.hasPath("e", "a"));
  assert(!graph.hasPath("b", "c"));
  // A block reaches itself only through a loop.
  assert(!graph.hasPath("a", "a"));
  assert(!graph.hasPath("nowhere", "a"));
});

Deno.test("flow graph: the connectors within a set of blocks", () => {
  const graph = new FlowGraph(DIAMOND);
  assertEquals(graph.edgesWithin(new Set(["a", "b", "d"])), ["c1", "c3"]);
  assertEquals(graph.edgesWithin(new Set(["e"])), []);
  assertEquals(graph.edgesWithin(new Set()), []);
});

Deno.test("flow graph: edge: a free end joins nothing", () => {
  const graph = new FlowGraph([
    { id: "c1", from: "a", to: { x: 10, y: 20 } },
    { id: "c2", from: { x: 0, y: 0 }, to: "a" },
    { id: "c3", from: { x: 0, y: 0 }, to: { x: 5, y: 5 } },
    edge("c4", "a", "b"),
  ]);
  assertEquals(graph.edgeCount, 1);
  assertEquals(graph.outgoers("a"), ["b"]);
  assertEquals(graph.incomers("a"), []);
  assertEquals(graph.connectedEdges("a"), ["c4"]);
  assertEquals(graph.edge("c1"), undefined);
});

Deno.test("flow graph: edge: a loop, parallel connectors and an id given twice", () => {
  const graph = new FlowGraph([
    edge("loop", "a", "a"),
    edge("c1", "a", "b"),
    edge("c2", "a", "b"),
    edge("c3", "b", "a"),
    edge("c1", "b", "z"),
  ]);
  // The second c1 is passed over, so z joins nothing.
  assertEquals(graph.edgeCount, 4);
  assertEquals(graph.outgoers("z"), []);
  assertEquals(graph.incomers("z"), []);
  // The block is its own neighbor once, and b is named once for two connectors.
  assertEquals(graph.outgoers("a"), ["a", "b"]);
  assertEquals(graph.incomers("a"), ["a", "b"]);
  assertEquals(graph.connectedEdges("a"), ["loop", "c1", "c2", "c3"]);
  assert(graph.hasPath("a", "a"));
  assert(graph.hasPath("b", "b"));
  // The start is left out of a reach even when a loop leads back to it.
  assertEquals(graph.reach("a", "out"), [{ id: "b", depth: 1 }]);
});

Deno.test("flow graph: edge: no connectors, a block the graph does not hold, depth zero", () => {
  const empty = new FlowGraph([]);
  assertEquals(empty.edgeCount, 0);
  assertEquals(empty.incomers("a"), []);
  assertEquals(empty.reach("a", "both"), []);
  const graph = new FlowGraph(DIAMOND);
  assertEquals(graph.reach("nowhere", "both"), []);
  assertEquals(graph.reach("a", "out", 0), []);
  assertEquals(graph.reach("a", "out", Number.NaN), []);
  assertEquals(graph.reach("a", "out", -1), []);
  assertEquals(graph.reach("a", "out", Number.POSITIVE_INFINITY).length, 4);
  assertEquals(graph.connectedEdges("nowhere"), []);
});

Deno.test("flow graph: hostile: ids named like inherited properties are ordinary blocks", async () => {
  await expectPrototypeUntouched(() => {
    const words = PROTOTYPE_WORDS;
    // Each word feeds the next, the last the first.
    const next = (index: number) => present(words[(index + 1) % words.length], "the next word");
    const edges = words.map((word, index) => edge(word, word, next(index)));
    const graph = new FlowGraph(edges);
    assertEquals(graph.edgeCount, words.length);
    for (const [index, word] of words.entries()) {
      assertEquals(graph.outgoers(word), [next(index)]);
      assertEquals(graph.edge(word)?.from, word);
    }
    assertEquals(graph.reach("__proto__", "out").length, words.length - 1);
    assert(graph.hasPath("constructor", "__proto__"));
    assertEquals(graph.incomers("polluted"), []);
  });
});

Deno.test("flow graph: hostile: look-alike ids are other blocks", () => {
  // A Cyrillic a, a zero-width space and a trailing space each name a block of their own.
  const graph = new FlowGraph([
    edge("c1", "a", "b"),
    edge("c2", "а", "b"),
    edge("c3", "a​", "b"),
    edge("c4", "a ", "b"),
  ]);
  assertEquals(graph.outgoers("a"), ["b"]);
  assertEquals(graph.incomers("b"), ["a", "а", "a​", "a "]);
});

Deno.test("flow graph: hostile: 100,000 connectors in a chain and in a star stay quick", () => {
  const count = 100_000;
  const chain = Array.from(
    { length: count },
    (_, index) => edge(`c${index}`, `b${index}`, `b${index + 1}`),
  );
  const started = performance.now();
  const graph = new FlowGraph(chain);
  const reached = graph.reach("b0", "out");
  assertEquals(reached.length, count);
  assertEquals(reached.at(-1), { id: `b${count}`, depth: count });
  assert(graph.hasPath("b0", `b${count}`));
  assert(!graph.hasPath(`b${count}`, "b0"));
  // A loop closing the chain still ends.
  const ring = new FlowGraph([...chain, edge("back", `b${count}`, "b0")]);
  assertEquals(ring.reach("b500", "both").length, count);
  const star = new FlowGraph(
    Array.from({ length: count }, (_, index) => edge(`s${index}`, "hub", `leaf${index}`)),
  );
  assertEquals(star.outgoers("hub").length, count);
  assertEquals(star.reach(`leaf7`, "both", 2).length, count);
  // Well inside three seconds on the slowest machine the tests run on.
  assertFasterThan(performance.now() - started, 3_000, `took ${performance.now() - started} ms`);
});

Deno.test("flow graph: a flow runs through a block fed by another and feeding another", () => {
  const graph = new FlowGraph([
    ...DIAMOND,
    edge("c6", "e", "e"),
    edge("c7", "f", "g"),
    edge("c8", "g", "f"),
  ]);
  // b, c and d sit in the middle; a only feeds, e only loops back on itself after d.
  assertEquals(["a", "b", "c", "d", "e"].map((id) => graph.flowsThrough(id)), [
    false,
    true,
    true,
    true,
    false,
  ]);
  // f and g feed each other, so a flow runs through each by way of the other.
  assert(graph.flowsThrough("f") && graph.flowsThrough("g"));
  assert(!graph.flowsThrough("nowhere"));
  assert(!graph.flowsThrough("__proto__"));
});

Deno.test("flow graph: edges added and removed one at a time read as one built whole", () => {
  const kept = new FlowGraph();
  for (const one of DIAMOND) assert(kept.add(one));
  // The same id again, and an edge with a free end, are skipped as the constructor skips them.
  assertEquals(kept.add(edge("c1", "x", "y")), false);
  assertEquals(kept.add({ id: "free", from: "a", to: { x: 1, y: 2 } }), false);
  assert(kept.remove("c2"));
  assertEquals(kept.remove("c2"), false);
  assertEquals(kept.remove("never"), false);
  const built = new FlowGraph(DIAMOND.filter((one) => one.id !== "c2"));
  for (const id of ["a", "b", "c", "d", "e"]) {
    assertEquals(kept.outgoers(id), built.outgoers(id));
    assertEquals(kept.incomers(id), built.incomers(id));
    assertEquals(kept.connectedEdges(id), built.connectedEdges(id));
  }
  assertEquals(kept.edgeCount, 4);
  assertEquals(kept.edge("c2"), undefined);
  // A removed id may be added again, at the end of the order.
  assert(kept.add(edge("c2", "a", "c")));
  assertEquals(kept.outgoers("a"), ["b", "c"]);
});

Deno.test("flow graph: hostile: ids named like inherited properties are added and removed as any other", async () => {
  await expectPrototypeUntouched(() => {
    const graph = new FlowGraph();
    for (const word of PROTOTYPE_WORDS) graph.add(edge(word, word, "b"));
    for (const word of PROTOTYPE_WORDS) assert(graph.remove(word));
    assertEquals(graph.edgeCount, 0);
    assertEquals(graph.incomers("b"), []);
  });
});
