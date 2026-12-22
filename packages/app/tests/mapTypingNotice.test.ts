/**
 * @module
 * What a mind map key asks of the plan (mapTypingNotice.ts, #1832, ADR-0520): a map of more than
 * the most nodes is asked not to be laid out and is told once for that map, never for a map at the
 * most or fewer, never for a block in no map, never again for the same map, and a chain, a cycle or
 * a star of thousands of lines costs a bounded walk and no hang.
 */
import "#sticky-page";
import { assertEquals } from "@std/assert";
import { MOST_TYPED_DEPTH, MOST_TYPED_NODES } from "@notorious/commands";
import { mapKeyInput, type MapReader } from "../src/mapTypingNotice.ts";

/**
 * A scene of blocks and lines: block ids with whether each is a root, and lines from one to
 * another.
 */
function scene(
  roots: readonly string[],
  lines: readonly (readonly [string, string])[],
): MapReader {
  const ends = lines.map(([from, to]) => ({ from, to }));
  return {
    block: (id) => ({ style: roots.includes(id) ? { mapRoot: true } : {} }),
    connectorsTouching: (id) => ends.filter((line) => line.from === id || line.to === id),
  };
}

/**
 * A root `m` with `count` nodes under it, as a fan of tens.
 */
function fan(count: number): MapReader {
  const lines: [string, string][] = [];
  for (let at = 0; at < count; at++) lines.push([at < 10 ? "m" : `n${at % 10}`, `n${at}`]);
  return scene(["m"], lines);
}

/**
 * What a key's input is and what the status line hears for block `id` of `on`.
 */
function keyed(
  on: MapReader,
  id: string,
  relation: "child" | "sibling" | "promote" = "child",
  side?: string,
): { input: object; heard: string[] } {
  const heard: string[] = [];
  const input = mapKeyInput(on, id, relation, side, { message: (text) => heard.push(text) });
  return { input, heard };
}

Deno.test("map key: a map past the most asks the plan not to lay it out, and says so once", () => {
  const big = fan(MOST_TYPED_NODES + 1);
  const first = keyed(big, "n15");
  assertEquals(first.input, { id: "n15", layOut: false });
  assertEquals(first.heard.length, 1);
  assertEquals(first.heard[0]?.includes("Arrange"), true);
  const again = keyed(big, "n15");
  assertEquals(again.input, { id: "n15", layOut: false }, "still asked not to lay out");
  assertEquals(again.heard, [], "not told again for the same map");
  assertEquals(keyed(big, "n3").heard, [], "nor from another node of it");
});

Deno.test("map key: a side named is kept in the input of a map past the most", () => {
  const big = fan(MOST_TYPED_NODES + 1);
  assertEquals(keyed(big, "n15", "child", "left").input, {
    id: "n15",
    side: "left",
    layOut: false,
  });
});

Deno.test("map key: a map of the most nodes or fewer is left to lay out, and nothing is said", () => {
  const small = keyed(fan(MOST_TYPED_NODES - 1), "n15");
  assertEquals(small.input, { id: "n15" });
  assertEquals(small.heard, []);
});

Deno.test("map key: moving a node up a level is never asked to skip its layout", () => {
  const big = fan(MOST_TYPED_NODES + 1);
  assertEquals(keyed(big, "n15", "promote").input, { id: "n15" });
  assertEquals(keyed(big, "n15", "promote").heard, []);
});

Deno.test("map key: a block in no map, a missing block and no scene say nothing", () => {
  const on = scene([], [["a", "b"]]);
  assertEquals(keyed(on, "b").input, { id: "b" });
  assertEquals(keyed(on, "nobody").heard, []);
  assertEquals(mapKeyInput(null, "b", "child", undefined, { message: () => {} }), { id: "b" });
});

Deno.test("map key: a chain deeper than the walk, and a cycle, end without a notice", () => {
  const chain: [string, string][] = [];
  for (let at = 0; at < MOST_TYPED_DEPTH * 3; at++) chain.push([`c${at}`, `c${at + 1}`]);
  assertEquals(keyed(scene(["c0"], chain), `c${MOST_TYPED_DEPTH * 3}`).heard, []);
  assertEquals(keyed(scene(["a"], [["a", "b"], ["b", "a"], ["b", "b"]]), "b").heard, []);
});
