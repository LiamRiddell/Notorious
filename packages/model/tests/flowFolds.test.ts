/**
 * @module
 * What a fold puts away (#550, ADR-0139): `foldedAway` and `foldedCount` over ordinary flows
 * (chains, merges, a diamond, folds inside folds), the edges of the input (loops below a fold, a
 * fold in its own loop, a connector to itself, an id no flow names, a frame inside a hidden frame,
 * a loop of parents) and hostile ones (ids named like inherited properties, 10,000 blocks in a
 * chain, a star and a loop).
 */
import { assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { type FlowEdge, FlowGraph, foldedAway, foldedCount } from "../blocks.ts";

/**
 * The graph of connectors written as `from>to` pairs, each its own connector.
 */
function graphOf(...pairs: string[]): FlowGraph {
  const edges: FlowEdge[] = pairs.map((pair, index) => {
    const [from = "", to = ""] = pair.split(">");
    return { id: `c${index}`, from, to };
  });
  return new FlowGraph(edges);
}

/**
 * What `folded` put away on `graph`, sorted so the order the walk found them in does not matter.
 */
function hidden(graph: FlowGraph, folded: string[], parents?: Map<string, string | null>) {
  return [...foldedAway(graph, folded, parents)].sort();
}

Deno.test("flow folds: a fold puts away what only it leads to, and shows itself", () => {
  const chain = graphOf("a>b", "b>c", "x>y");
  assertEquals(hidden(chain, ["a"]), ["b", "c"]);
  assertEquals(foldedCount(chain, "a"), 2);
  // Folding further down puts away less; nothing folded puts away nothing.
  assertEquals(hidden(chain, ["b"]), ["c"]);
  assertEquals(hidden(chain, []), []);
  // A diamond: every block below a is only reached through it.
  const diamond = graphOf("a>b", "a>c", "b>d", "c>d", "d>e");
  assertEquals(hidden(diamond, ["a"]), ["b", "c", "d", "e"]);
  // Folding b alone: d is still fed by c, which is shown, so d and e stay.
  assertEquals(hidden(diamond, ["b"]), []);
  assertEquals(foldedCount(diamond, "b"), 0);
});

Deno.test("flow folds: a block two flows meet hides only when both are folded away", () => {
  const merge = graphOf("a>b", "b>m", "s>m", "m>z");
  assertEquals(hidden(merge, ["a"]), ["b"]);
  assertEquals(hidden(merge, ["a", "s"]), ["b", "m", "z"]);
  // A feeder folded away itself no longer holds a block up.
  const deep = graphOf("f>a", "a>c", "f>x", "x>c");
  assertEquals(hidden(deep, ["f"]), ["a", "c", "x"]);
});

Deno.test("flow folds: folds inside folds, and a folded block a shown block also feeds", () => {
  const chain = graphOf("a>b", "b>c", "c>d");
  // b is put away by a, and keeps what it leads to folded when a is unfolded.
  assertEquals(hidden(chain, ["a", "b"]), ["b", "c", "d"]);
  assertEquals(hidden(chain, ["b"]), ["c", "d"]);
  // s feeds b too, so b stays shown, still folded: c and d stay away.
  const fed = graphOf("a>b", "s>b", "b>c", "c>d");
  assertEquals(hidden(fed, ["a", "b"]), ["c", "d"]);
  // The same folds in any order put away the same blocks, as on every replica.
  assertEquals(hidden(fed, ["b", "a"]), hidden(fed, ["a", "b"]));
});

Deno.test("flow folds: a loop below a fold hides with it rather than holding itself up", () => {
  const loop = graphOf("a>b", "b>c", "c>b", "c>d");
  assertEquals(hidden(loop, ["a"]), ["b", "c", "d"]);
  // A loop fed from outside the fold stays, and so does what it leads to.
  const fedLoop = graphOf("a>b", "b>c", "c>b", "s>c", "c>d");
  assertEquals(hidden(fedLoop, ["a"]), []);
});

Deno.test("flow folds: a fold never hides itself, in its own loop or through a connector to itself", () => {
  // a leads to b and b back to a: folding a puts away b, never a.
  const back = graphOf("a>b", "b>a");
  assertEquals(hidden(back, ["a"]), ["b"]);
  assertEquals(foldedCount(back, "a"), 1);
  // Both folded with nothing outside feeding them: each shows, so neither hides the other.
  assertEquals(hidden(back, ["a", "b"]), []);
  // Fed from outside, a stays shown and its fold puts away b.
  const fed = graphOf("s>a", "a>b", "b>a");
  assertEquals(hidden(fed, ["a"]), ["b"]);
  // A longer loop through the folded block: everything but the fold goes.
  const ring = graphOf("a>b", "b>c", "c>a", "c>d");
  assertEquals(hidden(ring, ["a"]), ["b", "c", "d"]);
  // A connector to itself leads nowhere else.
  const self = graphOf("a>a");
  assertEquals(hidden(self, ["a"]), []);
  assertEquals(foldedCount(self, "a"), 0);
});

Deno.test("flow folds: a fold no flow names, and a block no flow leaves, put away nothing", () => {
  const graph = graphOf("a>b");
  assertEquals(hidden(graph, ["ghost", "b", ""]), []);
  assertEquals(foldedCount(graph, "ghost"), 0);
  assertEquals(hidden(new FlowGraph([]), ["a"]), []);
  // A connector with a free end joins nothing, so it leads nowhere.
  const free = new FlowGraph([{ id: "c1", from: "a", to: { x: 1, y: 2 } }]);
  assertEquals(hidden(free, ["a"]), []);
});

Deno.test("flow folds: what a hidden frame or group holds goes with it, at any depth", () => {
  const graph = graphOf("a>f", "a>s");
  const parents = new Map<string, string | null>([
    ["a", null],
    ["f", null],
    ["inner", "f"],
    ["deep", "inner"],
    ["s", null],
    ["free", null],
  ]);
  assertEquals(hidden(graph, ["a"], parents), ["deep", "f", "inner", "s"]);
  assertEquals(foldedCount(graph, "a", parents), 4);
  // A block inside the folded block itself stays: the fold shows itself and what it holds.
  parents.set("held", "a");
  assertEquals(hidden(graph, ["a"], parents).includes("held"), false);
  // Nothing hidden reads no parents at all.
  assertEquals(hidden(graph, [], parents), []);
});

Deno.test("flow folds: hostile: a loop of parents is walked once", () => {
  const graph = graphOf("a>f");
  const parents = new Map<string, string | null>([
    ["f", null],
    ["p", "q"],
    ["q", "p"],
    ["r", "q"],
  ]);
  assertEquals(hidden(graph, ["a"], parents), ["f"]);
  // A loop of parents with a hidden block on it puts away every block that names it.
  parents.set("q", "f");
  assertEquals(hidden(graph, ["a"], parents), ["f", "p", "q", "r"]);
});

Deno.test("flow folds: hostile: ids named like inherited properties are ordinary blocks", async () => {
  await expectPrototypeUntouched(() => {
    const words = [...PROTOTYPE_WORDS];
    const pairs = words.slice(1).map((word, index) => `${words[index]}>${word}`);
    const graph = graphOf(...pairs);
    const first = words[0] ?? "";
    assertEquals(foldedCount(graph, first), new Set(words.slice(1)).size);
    const parents = new Map<string, string | null>(words.map((word) => [word, null]));
    parents.set("held", words[1] ?? "");
    assertEquals(foldedAway(graph, [first], parents).has("held"), true);
  });
});

Deno.test("flow folds: hostile: 10,000 blocks in a chain, a star and a loop", () => {
  const count = 10_000;
  const ids = Array.from({ length: count }, (_, index) => `n${index}`);
  const chain = graphOf(...ids.slice(1).map((id, index) => `${ids[index]}>${id}`));
  const started = performance.now();
  assertEquals(foldedCount(chain, "n0"), count - 1);
  // Folding every block puts away all but the first, which nothing feeds.
  assertEquals(foldedAway(chain, ids).size, count - 1);
  const star = graphOf(...ids.slice(1).map((id) => `n0>${id}`));
  assertEquals(foldedCount(star, "n0"), count - 1);
  // The chain closed into a loop, folded at its start: a fold never hides itself.
  const loop = graphOf(...ids.map((id, index) => `${id}>${ids[(index + 1) % count]}`));
  assertEquals(foldedCount(loop, "n0"), count - 1);
  assertEquals(foldedAway(loop, ["n0"]).has("n0"), false);
  // A frame holding a long chain of frames hidden with it.
  const parents = new Map<string, string | null>(
    ids.map((id, index) => [id, ids[index - 1] ?? null]),
  );
  assertEquals(foldedCount(graphOf("x>n0"), "x", parents), count);
  const took = performance.now() - started;
  assertFasterThan(took, 5_000, `took ${took} ms`);
});
