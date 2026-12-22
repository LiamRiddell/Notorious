/**
 * @module
 * What the board's mirror says of the lines at a block (#1830): "connected to: Ship (arrow), Fix
 * (arrow)", the arrow where the line ends in an arrowhead at the other block, a plain name where it
 * does not; lines with a free end or a loop say nothing; at most five are named and the rest
 * counted; the words follow the language shown. Hostile: prototype names and look-alike names as
 * ids, lines that name no block.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { inLanguage } from "#plugin-words";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { mirrorOf } from "../src/boardMirror.ts";
import { connectionsFrom, MOST_CONNECTIONS } from "../src/lineMirror.ts";

/**
 * A block with its defaults, named by its text.
 */
function block(id: string, text: string, x: number): SceneBlock {
  return {
    id,
    kind: "shape",
    x,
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
    style: NO_STYLE,
  };
}

const BLOCKS: readonly SceneBlock[] = [
  block("r", "Review", 0),
  block("s", "Ship", 200),
  block("f", "Fix", 400),
  block("p", "Plan", 600),
];

/**
 * The names a block says it is connected to, from `lines`.
 */
function connectionsOf(lines: Parameters<typeof connectionsFrom>[0], id: string) {
  const byId = new Map(BLOCKS.map((one) => [one.id, one.text]));
  return connectionsFrom(lines, (one) => byId.get(one))(id);
}

/**
 * The description the mirror gives block `id`, selected, with `lines`.
 */
function described(lines: Parameters<typeof connectionsFrom>[0], id = "r") {
  const byId = new Map(BLOCKS.map((one) => [one.id, one.text]));
  const connections = connectionsFrom(lines, (one) => byId.get(one));
  return mirrorOf(BLOCKS, [id], undefined, undefined, null, undefined, connections).entries
    .find((entry) => entry.id === id)?.description;
}

Deno.test("line mirror: a block names the block at the other end of each line, with its arrow", () => {
  const lines = [{ from: "r", to: "s" }, { from: "r", to: "f" }, { from: "p", to: "r" }];
  assertEquals(connectionsOf(lines, "r"), [
    { name: "Ship", arrow: true },
    { name: "Fix", arrow: true },
    { name: "Plan", arrow: false },
  ]);
  assertEquals(connectionsOf(lines, "s"), [{ name: "Review", arrow: false }]);
});

Deno.test("line mirror: the caps decide where the arrow stands", () => {
  const lines = [
    { from: "r", to: "s", style: { startCap: "stealth", endCap: "none" } },
    { from: "r", to: "f", style: { endCap: "triangle" } },
  ];
  assertEquals(connectionsOf(lines, "r"), [
    { name: "Ship", arrow: false },
    { name: "Fix", arrow: true },
  ]);
  assertEquals(connectionsOf(lines, "s"), [{ name: "Review", arrow: true }]);
});

Deno.test("line mirror: a free end, a loop and a block that is not there say nothing", () => {
  const lines = [
    { from: "r", to: { x: 1, y: 2 } },
    { from: { x: 0, y: 0 }, to: "r" },
    { from: "r", to: "r" },
    { from: "r", to: "ghost" },
    { from: null, to: undefined },
  ];
  assertEquals(connectionsOf(lines, "r"), []);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(connectionsOf([{ from: word, to: word }, { from: word, to: "r" }], word), []);
  }
});

Deno.test("line mirror: the mirror says the lines after the place, five named and the rest counted", () => {
  const lines = [{ from: "r", to: "s" }, { from: "r", to: "f" }];
  assertEquals(described(lines), "1 of 4 on the board, connected to: Ship (arrow), Fix (arrow)");
  assertEquals(described([], "p"), "4 of 4 on the board");
  const many = Array.from({ length: MOST_CONNECTIONS + 3 }, () => ({ from: "r", to: "s" }));
  assertEquals(
    described(many),
    `1 of 4 on the board, connected to: ${
      Array.from({ length: MOST_CONNECTIONS }, () => "Ship (arrow)").join(", ")
    }, and 3 more`,
  );
});

Deno.test("line mirror: the words follow the language shown", async () => {
  const lines = [{ from: "r", to: "s" }];
  const english = described(lines);
  const accented = await inLanguage("en-XA", () => described(lines));
  assertEquals(english, "1 of 4 on the board, connected to: Ship (arrow)");
  assertEquals(accented === english, false);
});
