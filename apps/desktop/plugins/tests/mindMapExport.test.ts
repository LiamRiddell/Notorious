/**
 * @module
 * A mind map in the Markdown export (#1833): each map is a heading of its root's words and a nested
 * list, a level of two spaces of indent, the nodes of each level across the flow (a two sided map's
 * right side before its left), the words kept exactly, a node's lines joined by a space; a board
 * with no map writes no file; a loop of lines is walked once, a map past 2,000 nodes is cut, and
 * hostile words (a heading mark, markup, prototype names, an empty node) are text, never structure.
 */
import "../modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board, boardToMarkdown } from "@notorious/model";
import { headingText, MAX_EXPORTED_NODES, MIND_MAPS_FILE, mindMapsBody } from "@notorious/model";
import { createRegistry } from "@notorious/commands";
import {
  CONNECTORS_COMMANDS,
  type MapLayout,
  parseOutline,
} from "@notorious/plugin-connectors/commands";

/**
 * A map: a root `m` at 0,0 in `layout`, and `nodes` as `[id, parent, x, y, text]`, each joined to
 * its parent by a line, in the order given.
 */
function map(
  layout: MapLayout,
  nodes: readonly (readonly [string, string, number, number, string])[],
  rootText = "Topic",
): Board {
  const made = Board.create();
  made.addBlock({
    id: "m",
    kind: "shape",
    x: 0,
    y: 0,
    w: 160,
    h: 56,
    text: rootText,
    style: { shape: "round_rectangle", mapRoot: true, mapLayout: layout },
  });
  for (const [id, , x, y, text] of nodes) {
    made.addBlock({ id, kind: "shape", x, y, w: 160, h: 56, text });
  }
  for (const [id, parent] of nodes) made.addConnector(`${parent}-${id}`, parent, id);
  made.commit();
  return made;
}

/**
 * The Markdown a board's maps are written as.
 */
function written(board: Board): string {
  return mindMapsBody([...board.blocks().values()], [...board.connectors().values()]);
}

Deno.test("mind map export: a map is a heading and a nested list, children across the flow", () => {
  const board = map("right_tree", [
    ["b", "m", 240, 80, "B"],
    ["a", "m", 240, 0, "A"],
    ["a1", "a", 480, 0, "A1"],
    ["a2", "a", 480, 80, "A2"],
  ]);
  assertEquals(written(board), "## Topic\n\n- Topic\n  - A\n    - A1\n    - A2\n  - B\n");
});

Deno.test("mind map export: a map laid out down reads across the page, two sided right before left", () => {
  const down = map("down_tree", [
    ["b", "m", 300, 200, "B"],
    ["a", "m", 0, 200, "A"],
  ]);
  assertEquals(written(down), "## Topic\n\n- Topic\n  - A\n  - B\n");
  const both = map("two_sided", [
    ["l1", "m", -300, 0, "Left one"],
    ["r1", "m", 300, 100, "Right one"],
    ["l2", "m", -300, 100, "Left two"],
    ["r2", "m", 300, 0, "Right two"],
  ]);
  assertEquals(
    written(both),
    "## Topic\n\n- Topic\n  - Right two\n  - Right one\n  - Left one\n  - Left two\n",
  );
});

Deno.test("mind map export: it is a file of the board's Markdown export, and a board with no map has none", () => {
  const board = map("right_tree", [["a", "m", 240, 0, "A"]]);
  const files = boardToMarkdown({
    name: "Board",
    blocks: [...board.blocks().values()],
    connectors: [...board.connectors().values()],
    results: new Map(),
  });
  const file = files.find((one) => one.name === `${MIND_MAPS_FILE}.md`);
  assertEquals(file?.text, "# Mind maps\n\n## Topic\n\n- Topic\n  - A\n");
  const plain = Board.create();
  plain.addBlock({ id: "s", kind: "shape", x: 0, y: 0, w: 100, h: 50, text: "Not a map" });
  plain.commit();
  const none = boardToMarkdown({
    name: "Board",
    blocks: [...plain.blocks().values()],
    connectors: [],
    results: new Map(),
  });
  assert(!none.some((one) => one.name.startsWith(MIND_MAPS_FILE)));
});

Deno.test("mind map export: the words are kept exactly, lines joined, an empty node an empty item", () => {
  const board = map("right_tree", [
    ["a", "m", 240, 0, "\u{1F680} Launch\nplan"],
    ["b", "m", 240, 80, "שלום مرحبا"],
    ["c", "m", 240, 160, "   "],
    ["d", "m", 240, 240, "Anа with a Cyrillic а"],
  ]);
  assertEquals(
    written(board),
    "## Topic\n\n- Topic\n  - \u{1F680} Launch plan\n  - שלום مرحبا\n  -\n  - Anа with a Cyrillic а\n",
  );
});

Deno.test("mind map export: a loop of lines is walked once and a huge map is cut", () => {
  const looped = map("right_tree", [["a", "m", 240, 0, "A"], ["b", "a", 480, 0, "B"]]);
  looped.addConnector("loop", "b", "a");
  looped.commit();
  assertEquals(written(looped), "## Topic\n\n- Topic\n  - A\n    - B\n");
  const nodes = Array.from(
    { length: MAX_EXPORTED_NODES + 50 },
    (_, at) => [`n${at}`, "m", 240, at * 60, `N${at}`] as const,
  );
  const items = written(map("right_tree", nodes)).split("\n").filter((line) => line.includes("- "));
  assertEquals(items.length, MAX_EXPORTED_NODES);
});

Deno.test("mind map export: hostile words are text, never a heading, markup or a prototype", () => {
  assertEquals(headingText("# Plan\nB"), "\\# Plan B");
  assertEquals(headingText(""), "");
  const words = ["# heading", "<script>alert(1)</script>", "- - nested?", ...PROTOTYPE_WORDS];
  const board = map(
    "right_tree",
    words.map((text, at) => [`n${at}`, "m", 240, at * 60, text] as const),
    "# Root",
  );
  const body = written(board);
  assert(body.startsWith("## \\# Root\n\n- # Root\n"), body.slice(0, 40));
  for (const text of words) assert(body.includes(`  - ${text}\n`), text);
  // Only the one heading line of this map: no word became a heading of its own.
  assertEquals(body.split("\n").filter((line) => line.startsWith("#")).length, 1);
});

Deno.test("mind map export: two maps are two headings, in board order", () => {
  const board = map("right_tree", [["a", "m", 240, 0, "A"]]);
  board.addBlock({
    id: "m2",
    kind: "shape",
    x: 0,
    y: 900,
    w: 160,
    h: 56,
    text: "Second",
    style: { shape: "round_rectangle", mapRoot: true },
  });
  board.commit();
  assertEquals(
    written(board),
    "## Topic\n\n- Topic\n  - A\n\n## Second\n\n- Second\n",
  );
});

/**
 * The board `board.mindmap.add` makes from `outline`: its shapes and lines added to an empty board.
 */
function madeFrom(outline: string): Board {
  const registry = createRegistry([CONNECTORS_COMMANDS]);
  const command = registry.get("board.mindmap.add");
  assert(command?.kind === "edit");
  const operations = command.plan(command.input.read({ outline }, "input"), Board.create(), {
    board: null,
  });
  const made = Board.create();
  for (const operation of operations) {
    if (operation.action === "add") made.addBlock(operation.block);
    if (operation.action === "connect" && typeof operation.from === "string") {
      if (typeof operation.to === "string") {
        made.addConnector(operation.id, operation.from, operation.to);
      }
    }
  }
  made.commit();
  return made;
}

Deno.test("mind map export: an outline made as a map and exported reads back as the same outline (#1833)", () => {
  const nl = String.fromCharCode(10);
  const small = [
    "- Topic",
    "  - \u{1F680} Launch",
    "    - \u05E9\u05DC\u05D5\u05DD \u0645\u0631\u062D\u0628\u0627",
    "    - An\u0430 with a Cyrillic",
    "  - __proto__",
    "  - Plan <b>bold</b>",
  ].join(nl);
  const big = ["- Root"];
  for (let branch = 0; branch < 20; branch++) {
    big.push(`  - Branch ${branch}`);
    for (let leaf = 0; leaf < 9; leaf++) big.push(`    - Leaf ${branch}.${leaf}`);
  }
  for (const outline of [small, big.join(nl)]) {
    const back = written(madeFrom(outline)).split(nl).slice(2).join(nl);
    const read = (text: string) => parseOutline(text).map((item) => [item.text, item.level]);
    assertEquals(read(back), read(outline));
  }
  assertEquals(parseOutline(big.join(nl)).length, 201, "a 201 node map");
});
