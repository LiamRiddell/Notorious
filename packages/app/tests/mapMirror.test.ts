/**
 * @module
 * What the board's mirror says of a mind map (#1833): the root "Mind map, Topic, 3 branches" and
 * every other node "Branch, Design, level 1, 2 children", read from the lines; a block in no map, a
 * loop of lines and a climb past 64 levels say nothing of a map; the words follow the language
 * shown. Hostile: prototype names as ids, lines that name no block, an endless chain.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { inLanguage } from "#plugin-words";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { mirrorOf } from "../src/boardMirror.ts";
import { mapFactsFrom, MOST_LEVELS } from "../src/mapMirror.ts";

/**
 * A block with its defaults; the root carries the `mapRoot` mark.
 */
function node(id: string, text: string, root = false): SceneBlock {
  return {
    id,
    kind: "shape",
    x: 0,
    y: 0,
    w: 100,
    h: 50,
    title: "",
    text,
    parent: null,
    collapsed: false,
    z: id,
    locked: false,
    lockedBy: null,
    style: root ? { ...NO_STYLE, mapRoot: true } : NO_STYLE,
  };
}

const BLOCKS: readonly SceneBlock[] = [
  node("m", "Topic", true),
  node("a", "Design"),
  node("b", "Build"),
  node("c", "Ship"),
  node("a1", "Sketch"),
  node("a2", "Review"),
  node("loose", "Not in a map"),
];
const LINES = [
  { from: "m", to: "a" },
  { from: "m", to: "b" },
  { from: "m", to: "c" },
  { from: "a", to: "a1" },
  { from: "a", to: "a2" },
];

/**
 * The facts of a block of `BLOCKS`.
 */
function factsOf(id: string, lines: readonly { from: unknown; to: unknown }[] = LINES) {
  const byId = new Map(BLOCKS.map((block) => [block.id, block]));
  return mapFactsFrom((one) => byId.get(one), lines)(id);
}

Deno.test("map mirror: the root, a branch and a deeper node know their level and children", () => {
  assertEquals(factsOf("m"), { level: 0, children: 3, root: true });
  assertEquals(factsOf("a"), { level: 1, children: 2, root: false });
  assertEquals(factsOf("b"), { level: 1, children: 0, root: false });
  assertEquals(factsOf("a2"), { level: 2, children: 0, root: false });
});

Deno.test("map mirror: a block in no map, a loop and a chain past the limit say nothing", () => {
  assertEquals(factsOf("loose"), undefined);
  assertEquals(factsOf("nobody"), undefined);
  assertEquals(
    factsOf("a", [{ from: "a", to: "b" }, { from: "b", to: "a" }]),
    undefined,
    "a loop with no root",
  );
  // An endless chain of lines under the root: past the limit a node is in no map.
  const ids = Array.from({ length: MOST_LEVELS + 5 }, (_, at) => `n${at}`);
  const chain = ids.map((id, at) => ({ from: at === 0 ? "m" : ids[at - 1], to: id }));
  const blocks = new Map([...BLOCKS, ...ids.map((id) => node(id, id))].map((one) => [one.id, one]));
  const facts = mapFactsFrom((one) => blocks.get(one), chain);
  assertEquals(facts("n0")?.level, 1);
  assertEquals(facts(ids[MOST_LEVELS - 2] ?? "")?.level, MOST_LEVELS - 1);
  assertEquals(facts(ids.at(-1) ?? ""), undefined);
});

Deno.test("map mirror: lines that name no block, a point or a block's own line change nothing", () => {
  const odd = [
    ...LINES,
    { from: "m", to: { x: 1, y: 2 } },
    { from: { x: 0, y: 0 }, to: "a" },
    { from: "a", to: "a" },
    { from: null, to: undefined },
    { from: "ghost", to: "b" },
  ];
  assertEquals(factsOf("m", odd)?.children, 3);
  assertEquals(factsOf("a", odd)?.level, 1);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(factsOf(word, [...LINES, { from: word, to: word }]), undefined, word);
  }
});

/**
 * The name the mirror gives block `id` when the blocks `ids` are selected.
 */
function nameOf(blocks: readonly SceneBlock[], ids: readonly string[], id: string, lines = LINES) {
  const byId = new Map(blocks.map((block) => [block.id, block]));
  const facts = mapFactsFrom((one) => byId.get(one), lines);
  return mirrorOf(blocks, ids, undefined, undefined, null, facts).entries
    .find((entry) => entry.id === id)?.name;
}

Deno.test("map mirror: the mirror says the root and a branch in the words of the map", () => {
  const ids = ["m", "a", "b"];
  assertEquals(nameOf(BLOCKS, ids, "m"), "Mind map, Topic, 3 branches");
  assertEquals(nameOf(BLOCKS, ids, "a"), "Branch, Design, level 1, 2 children");
  assertEquals(nameOf(BLOCKS, ids, "b"), "Branch, Build, level 1, no children");
  // A block in no map reads as before, and with no facts nothing changes.
  assertEquals(nameOf(BLOCKS, ["loose"], "loose"), "Shape, Not in a map");
  const plain = mirrorOf(BLOCKS, ["m"]).entries.find((entry) => entry.id === "m");
  assertEquals(plain?.name, "Shape, Topic");
});

Deno.test("map mirror: one branch and one child use the singular", () => {
  const blocks = [node("m", "Topic", true), node("a", "Design"), node("a1", "Sketch")];
  const lines = [{ from: "m", to: "a" }, { from: "a", to: "a1" }];
  assertEquals(nameOf(blocks, ["m", "a"], "m", lines), "Mind map, Topic, 1 branch");
  assertEquals(nameOf(blocks, ["m", "a"], "a", lines), "Branch, Design, level 1, 1 child");
});

Deno.test("map mirror: the words follow the language shown", async () => {
  const english = nameOf(BLOCKS, ["m"], "m");
  const accented = await inLanguage("en-XA", () => nameOf(BLOCKS, ["m"], "m"));
  assertEquals(english, "Mind map, Topic, 3 branches");
  assertEquals(accented === english, false, "another language says it another way");
});
