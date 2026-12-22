/**
 * @module
 * Which blocks show a mind map's plus circles (#1902): a root, its descendants however deep within
 * the bound, and nothing else. Hostile: a cycle of lines with no root, a cycle through a root, a
 * chain past the bound, and prototype words as ids.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { isMapNode, MAP_DEPTH, mapParentOf, setMapNodesDrawn } from "../src/mindMapNodes.ts";

/**
 * A walk over `parents` (child to parent) with `roots` marked.
 */
function nodeOf(roots: readonly string[], parents: Readonly<Record<string, string>>) {
  const parentMap = new Map(Object.entries(parents));
  return (id: string) =>
    isMapNode(id, (block) => roots.includes(block), (block) => parentMap.get(block));
}

Deno.test("mind map nodes: a root and its descendants are nodes, a lone block is not", () => {
  const node = nodeOf(["r"], { a: "r", b: "a", c: "b" });
  assertEquals(["r", "a", "b", "c", "x"].map(node), [true, true, true, true, false]);
});

Deno.test("hostile: a cycle with no root ends and is no map; one through a root is", () => {
  assertEquals(nodeOf([], { a: "b", b: "c", c: "a" })("a"), false);
  assertEquals(nodeOf(["b"], { a: "b", b: "a" })("a"), true);
  assertEquals(nodeOf([], { a: "a" })("a"), false);
});

Deno.test("hostile: a chain longer than the bound stops the walk", () => {
  const parents: Record<string, string> = {};
  for (let step = 0; step < MAP_DEPTH * 2; step += 1) parents[`n${step}`] = `n${step + 1}`;
  const node = nodeOf([`n${MAP_DEPTH * 2}`], parents);
  assertEquals(node("n0"), false);
  assertEquals(node(`n${MAP_DEPTH + 1}`), true);
});

Deno.test("hostile: prototype words as ids are plain ids", () => {
  for (const word of PROTOTYPE_WORDS) {
    assert(!nodeOf([], { [word]: "r" })(word));
    assert(nodeOf(["r"], { [word]: "r" })(word));
  }
});

Deno.test("mapParentOf: the first line into a block from a block, never one out or from a point", () => {
  const connectors = new Map<string, { readonly from: unknown; readonly to: unknown }>([
    ["out", { from: "a", to: "b" }],
    ["point", { from: { x: 0, y: 0 }, to: "a" }],
    ["in", { from: "r", to: "a" }],
  ]);
  const lines = { touching: () => ["out", "point", "missing", "in"], connectors };
  assertEquals(mapParentOf(lines, "a"), "r");
  assertEquals(mapParentOf({ touching: () => [], connectors }, "a"), undefined);
});

Deno.test("mind map nodes: while the page does not draw map nodes, no block is one, and it comes back", () => {
  const node = nodeOf(["r"], { a: "r" });
  setMapNodesDrawn(false);
  try {
    assertEquals(["r", "a", "x"].map(node), [false, false, false]);
  } finally {
    setMapNodesDrawn(true);
  }
  assertEquals(["r", "a", "x"].map(node), [true, true, false]);
});
