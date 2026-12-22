/**
 * @module
 * Checking a connection before it is drawn (#538): `brokenRules` naming a connector from a block
 * to itself, one between blocks already joined that way, and one that closes a loop, each with a
 * sentence; only the rules asked, in a fixed order; nothing for a free end. Boundary: an empty
 * board, an empty list of rules, a loop through 10,000 blocks found within budget. Hostile:
 * blocks named like inherited properties.
 */
import { assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { ConnectorTarget } from "@notorious/protocol";
import {
  brokenRules,
  CONNECTION_LIMITS,
  CONNECTION_RULES,
  type FlowEdge,
  FlowGraph,
} from "../blocks.ts";

/**
 * A graph of edges given as "from>to" pairs, numbered in order.
 */
function graphOf(...pairs: string[]): FlowGraph {
  const edges: FlowEdge[] = pairs.map((pair, at) => {
    const [from = "", to = ""] = pair.split(">");
    return { id: `c${at}`, from, to };
  });
  return new FlowGraph(edges);
}

/**
 * The names of the rules a connection breaks, in order.
 */
function rulesBroken(graph: FlowGraph, from: ConnectorTarget, to: ConnectorTarget): string[] {
  return brokenRules(graph, from, to).map((broken) => broken.rule);
}

Deno.test("connection rules: a fresh join between two blocks breaks none", () => {
  assertEquals(rulesBroken(graphOf("a>b", "b>c"), "a", "c"), []);
  assertEquals(rulesBroken(graphOf(), "a", "b"), []);
  assertEquals(CONNECTION_RULES, ["self", "repeat", "loop"]);
});

Deno.test("connection rules: each rule named with a sentence that names the blocks", () => {
  const graph = graphOf("a>b", "b>c");
  assertEquals(brokenRules(graph, "a", "b"), [
    { rule: "repeat", message: "a already has a connector to b" },
  ]);
  assertEquals(brokenRules(graph, "c", "a"), [
    {
      rule: "loop",
      message: "a connector from c to a would close a loop: a flow already runs from a to c",
    },
  ]);
  assertEquals(brokenRules(graph, "b", "b"), [
    { rule: "self", message: "a connector from b would join it to itself" },
    { rule: "loop", message: "a connector from b to itself is a loop" },
  ]);
});

Deno.test("connection rules: a reverse join is a loop, not a repeat; a loop and a repeat at once", () => {
  assertEquals(rulesBroken(graphOf("a>b"), "b", "a"), ["loop"]);
  // a feeds b and b feeds a: another a to b repeats and closes the loop again.
  assertEquals(rulesBroken(graphOf("a>b", "b>a"), "a", "b"), ["repeat", "loop"]);
});

Deno.test("connection rules: only the rules asked, in the fixed order, and none for no rules", () => {
  const graph = graphOf("a>b", "b>a");
  assertEquals(brokenRules(graph, "a", "b", ["loop"]).map((each) => each.rule), ["loop"]);
  assertEquals(brokenRules(graph, "a", "b", ["loop", "repeat"]).map((each) => each.rule), [
    "repeat",
    "loop",
  ]);
  assertEquals(brokenRules(graph, "a", "a", ["loop"]).map((each) => each.rule), ["loop"]);
  assertEquals(brokenRules(graph, "a", "b", []), []);
});

Deno.test("connection rules: a free end joins nothing, so it breaks no rule", () => {
  const graph = graphOf("a>b");
  assertEquals(rulesBroken(graph, { x: 0, y: 0 }, "a"), []);
  assertEquals(rulesBroken(graph, "a", { x: -0, y: 1e9 }), []);
  assertEquals(rulesBroken(graph, { x: 0, y: 0 }, { x: 0, y: 0 }), []);
});

Deno.test("connection rules: free ends on the board are no edges for a loop either", () => {
  // a runs to a point and a point runs to b: no flow from b back to a.
  const graph = new FlowGraph([
    { id: "c1", from: "a", to: { x: 1, y: 1 } },
    { id: "c2", from: { x: 1, y: 1 }, to: "b" },
  ]);
  assertEquals(rulesBroken(graph, "b", "a"), []);
});

Deno.test("connection rules: a loop through a chain of 10,000 blocks is found within budget", () => {
  const pairs = Array.from({ length: 9_999 }, (_, at) => `b${at}>b${at + 1}`);
  const graph = graphOf(...pairs);
  const started = performance.now();
  assertEquals(rulesBroken(graph, "b9999", "b0"), ["loop"]);
  assertEquals(rulesBroken(graph, "b0", "b9999"), []);
  const took = performance.now() - started;
  assertFasterThan(took, 100, `took ${took} ms`);
});

Deno.test("connection rules: hostile: blocks named like inherited properties", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const graph = graphOf(`${word}>x`, "x>y");
      assertEquals(rulesBroken(graph, "y", word), ["loop"], word);
      assertEquals(rulesBroken(graph, word, "x"), ["repeat"], word);
      assertEquals(rulesBroken(graph, word, word), ["self", "loop"], word);
      assertEquals(rulesBroken(graph, "x", word), ["loop"], word);
      assertEquals(rulesBroken(graphOf(), word, "y"), [], word);
    }
  });
});

Deno.test("connection limits: a block at its most connectors breaks the limit, below it does not", () => {
  const graph = graphOf("a>b", "a>c", "d>c");
  assertEquals(CONNECTION_LIMITS, ["outgoing_limit", "incoming_limit"]);
  assertEquals(graph.outDegree("a"), 2);
  assertEquals(graph.inDegree("c"), 2);
  assertEquals(brokenRules(graph, "a", "d", [], { outgoing: 3, incoming: 1 }), []);
  assertEquals(brokenRules(graph, "a", "d", [], { outgoing: 2 }), [{
    rule: "outgoing_limit",
    message: "a already has 2 connectors leaving it, the most allowed is 2",
  }]);
  assertEquals(brokenRules(graph, "b", "c", [], { incoming: 2 }).map((each) => each.rule), [
    "incoming_limit",
  ]);
  // Counted in connectors: two to one block are two.
  assertEquals(brokenRules(graphOf("a>b", "a>b"), "a", "c", [], { outgoing: 2 }).length, 1);
});

Deno.test("connection limits: 0 takes none, an unnamed side is unlimited, rules come first", () => {
  const graph = graphOf("a>b");
  assertEquals(brokenRules(graph, "x", "y", [], { incoming: 0 }).length, 1);
  assertEquals(brokenRules(graph, "x", "y", [], { outgoing: 0, incoming: 0 }).length, 2);
  assertEquals(brokenRules(graph, "x", "y", [], {}), []);
  assertEquals(brokenRules(graph, "a", "b", ["repeat"], { outgoing: 1 }).map((each) => each.rule), [
    "repeat",
    "outgoing_limit",
  ]);
  // A block joined to itself counts on both sides.
  const self = graphOf("a>a");
  assertEquals([self.outDegree("a"), self.inDegree("a")], [1, 1]);
  assertEquals(self.outDegree("nobody"), 0);
});

Deno.test("connection limits: a free end breaks none, and blocks named like inherited properties count", async () => {
  assertEquals(
    brokenRules(graphOf("a>b"), { x: 0, y: 0 }, "b", [], { outgoing: 0, incoming: 0 }),
    [],
  );
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const graph = graphOf(`${word}>x`);
      assertEquals(graph.outDegree(word), 1);
      assertEquals(graph.inDegree(word), 0);
      assertEquals(brokenRules(graph, word, "y", [], { outgoing: 1 }).length, 1);
    }
  });
});
