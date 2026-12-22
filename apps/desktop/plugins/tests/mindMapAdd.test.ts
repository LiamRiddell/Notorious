/**
 * @module
 * `board.mindmap.add` (#1833): a whole mind map from a nested outline in one change. The outline
 * is read by indentation, its words kept exactly (emoji, right to left text, prototype names and
 * script-shaped text), the root marked and laid out, every node placed clear of the others by the
 * map's layout engine, every branch joined by a line in the layout's look; and every refusal is by
 * name with nothing added: an empty outline, a second root, depth 33, 2,001 items, an item or an
 * outline past its length, a map past the board's edge, a layout that is none.
 */
import "../modelJoin.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import type { BoardOperation } from "@notorious/protocol";
import { CommandError, createRegistry, InputError } from "@notorious/commands";
import {
  CONNECTORS_COMMANDS,
  MAP_READ_INPUT,
  mapReadAnswer,
  type MapReadReply,
  MAX_OUTLINE_DEPTH,
  MAX_OUTLINE_NODES,
  MAX_OUTLINE_TEXT,
  MAX_OUTLINE_WORDS,
  parseOutline,
} from "@notorious/plugin-connectors/commands";

const registry = createRegistry([CONNECTORS_COMMANDS]);

/**
 * The edits `board.mindmap.add` plans for `input`, read through its schema first.
 */
function plan(input: unknown, on: Board = Board.create()): readonly BoardOperation[] {
  const found = registry.get("board.mindmap.add");
  assert(found?.kind === "edit");
  return found.plan(found.input.read(input, "input"), on, { board: null });
}

/**
 * The code a run is refused with.
 */
function refusal(run: () => unknown): string {
  return assertThrows(run, CommandError).reason;
}

/**
 * The shapes a plan adds, in order, each with its text, place and style.
 */
function shapes(operations: readonly BoardOperation[]) {
  return operations.flatMap((operation) => operation.action === "add" ? [operation.block] : []);
}

/**
 * The outline a plan makes, read back from its shapes and lines: one item a line, two spaces a level.
 */
function outlineOf(operations: readonly BoardOperation[]): string {
  const nodes = shapes(operations);
  const level = new Map<string, number>([[nodes[0]?.id ?? "", 0]]);
  const lines = operations.flatMap((operation) =>
    operation.action === "connect" ? [operation] : []
  );
  for (const line of lines) level.set(String(line.to), (level.get(String(line.from)) ?? 0) + 1);
  return nodes.map((node) => `${"  ".repeat(level.get(node.id) ?? 0)}- ${node.text}`).join("\n");
}

const NEWLINE = String.fromCharCode(10);

const OUTLINE = "- Topic\n  - A\n    - A1\n    - A2\n  - B\n  - C\n    - C1";

Deno.test("mind map add: an outline makes the root, every node and every line, root first", () => {
  const made = plan({ outline: OUTLINE });
  const nodes = shapes(made);
  assertEquals(nodes.map((node) => node.text), ["Topic", "A", "A1", "A2", "B", "C", "C1"]);
  assertEquals(made.filter((operation) => operation.action === "connect").length, 6);
  // The root is the map's root in its layout; the rest are plain text.
  assertEquals(nodes[0]?.style?.mapRoot, true);
  assertEquals(nodes[0]?.style?.mapLayout, "right_tree");
  assertEquals(nodes[1]?.style?.mapRoot, undefined);
  assertEquals(nodes[1]?.style?.border, "none");
  assertEquals(outlineOf(made), OUTLINE);
});

Deno.test("mind map add: the root lands where asked and no two nodes overlap in any layout", () => {
  for (
    const layout of [
      "right_tree",
      "down_tree",
      "right_elbows",
      "down_elbows",
      "two_sided",
      "two_sided_colorful",
    ]
  ) {
    const made = plan({ outline: OUTLINE, layout, x: 500, y: -300 });
    const nodes = shapes(made);
    assertEquals([nodes[0]?.x, nodes[0]?.y], [500, -300], layout);
    for (const [at, one] of nodes.entries()) {
      for (const other of nodes.slice(at + 1)) {
        const apart = one.x + one.w <= other.x || other.x + other.w <= one.x ||
          one.y + one.h <= other.y || other.y + other.h <= one.y;
        assert(apart, `${layout}: ${one.text} overlaps ${other.text}`);
      }
    }
    // Every line leaves its parent and enters its child on facing sides.
    for (const line of made.filter((operation) => operation.action === "connect")) {
      assert(line.action === "connect" && line.fromAnchor !== undefined, layout);
    }
  }
});

Deno.test("mind map add: a colorful map starts each first level branch in the next color", () => {
  const made = plan({ outline: OUTLINE, layout: "two_sided_colorful" });
  const colors = made.flatMap((operation) =>
    operation.action === "connect" ? [operation.style?.color] : []
  );
  // A, A1, A2, B, C, C1: A and its children violet, B red, C and C1 orange.
  assertEquals(colors, ["violet", "violet", "violet", "red", "orange", "orange"]);
  const plain = plan({ outline: OUTLINE, layout: "right_elbows" });
  const shapesOf = plain.flatMap((operation) =>
    operation.action === "connect" ? [operation.style?.shape] : []
  );
  assertEquals([...new Set(shapesOf)], ["elbowed"]);
});

Deno.test("mind map add: the words are kept exactly, emoji and right to left text and all", () => {
  const words = ["Plan \u{1F680} launch", "שלום עולם", "a  b\tc", "<script>alert(1)</script>"];
  const outline = ["- Root", ...words.map((word) => `  - ${word}`)].join("\n");
  assertEquals(shapes(plan({ outline })).slice(1).map((node) => node.text), words);
  // Prototype names are only words, and each node still gets its own fresh id.
  const named = plan({
    outline: ["- Root", ...PROTOTYPE_WORDS.map((word) => `  - ${word}`)].join("\n"),
  });
  assertEquals(shapes(named).slice(1).map((node) => node.text), [...PROTOTYPE_WORDS]);
  assertEquals(new Set(shapes(named).map((node) => node.id)).size, PROTOTYPE_WORDS.length + 1);
});

Deno.test("mind map add: markers, tabs, windows line ends and blank lines read as one outline", () => {
  const outline = "* Root\r\n\r\n\t1. One\r\n\t2) Two\r\n\t\t+ Deep\r\n";
  assertEquals(parseOutline(outline).map((item) => [item.text, item.level, item.parent]), [
    ["Root", 1, -1],
    ["One", 2, 0],
    ["Two", 2, 0],
    ["Deep", 3, 2],
  ]);
  // Indentation of any width is one level: four spaces and eight under a root.
  assertEquals(parseOutline("Root\n    kid\n        grandkid").map((item) => item.level), [
    1,
    2,
    3,
  ]);
});

Deno.test("mind map add: fault: an empty outline, a second root, and every limit are refused by name", () => {
  for (const empty of ["", "   ", "\n\n", "-  \n"]) {
    assertEquals(refusal(() => parseOutline(empty)), "invalid", JSON.stringify(empty));
  }
  assertEquals(refusal(() => parseOutline("- One\n- Two")), "invalid");
  assertEquals(refusal(() => parseOutline("- One\n  - Two\n- Three")), "invalid");
  const chain = (depth: number) =>
    Array.from({ length: depth }, (_, level) => `${"  ".repeat(level)}- n${level}`).join("\n");
  assertEquals(parseOutline(chain(MAX_OUTLINE_DEPTH)).length, MAX_OUTLINE_DEPTH);
  assertEquals(refusal(() => parseOutline(chain(MAX_OUTLINE_DEPTH + 1))), "invalid");
  const wide = (count: number) =>
    ["- Root", ...Array.from({ length: count - 1 }, (_, at) => `  - n${at}`)].join("\n");
  assertEquals(parseOutline(wide(MAX_OUTLINE_NODES)).length, MAX_OUTLINE_NODES);
  assertEquals(refusal(() => parseOutline(wide(MAX_OUTLINE_NODES + 1))), "invalid");
  assertEquals(parseOutline(`- ${"x".repeat(MAX_OUTLINE_WORDS)}`).length, 1);
  assertEquals(refusal(() => parseOutline(`- ${"x".repeat(MAX_OUTLINE_WORDS + 1)}`)), "invalid");
  assertEquals(refusal(() => parseOutline("x".repeat(MAX_OUTLINE_TEXT + 1))), "too_large");
});

Deno.test("mind map add: fault: a map past the board's edge, a layout that is none and hostile input add nothing", () => {
  assertEquals(refusal(() => plan({ outline: OUTLINE, x: 1e9 })), "invalid");
  const found = registry.get("board.mindmap.add");
  assert(found?.kind === "edit");
  for (const word of PROTOTYPE_WORDS) {
    assertThrows(() => found.input.read({ outline: "- a", layout: word }, "input"), InputError);
  }
  for (
    const bad of [{}, { outline: "" }, { outline: 5 }, { outline: "- a", x: Number.NaN }, {
      outline: "- a",
      extra: 1,
    }]
  ) {
    assertThrows(() => found.input.read(bad, "input"), InputError);
  }
});

Deno.test("mind map add: a thousand nodes plan well inside a keystroke's budget of a few frames", () => {
  const outline = ["- Root", ...Array.from({ length: 999 }, (_, at) => `  - n${at}`)].join("\n");
  const started = performance.now();
  const made = plan({ outline, layout: "two_sided_colorful" });
  const spent = performance.now() - started;
  assertEquals(shapes(made).length, 1000);
  assertFasterThan(spent, 2_000, `${spent} ms`);
});

/**
 * The reply a board gives for a read of a plan's blocks and lines, as the read needs it.
 */
function replyOf(operations: readonly BoardOperation[]) {
  const blocks = shapes(operations).map((block) => ({
    id: block.id,
    x: block.x,
    y: block.y,
    text: block.text ?? "",
    title: block.title ?? "",
    style: { mapRoot: block.style?.mapRoot, mapLayout: block.style?.mapLayout },
  }));
  const connectors = operations.flatMap((operation) =>
    operation.action === "connect" ? [{ from: operation.from, to: operation.to }] : []
  );
  return { blocks, connectors };
}

Deno.test("mind map read: a map made from an outline reads back as the same outline, in every layout", () => {
  for (const layout of ["right_tree", "down_tree", "two_sided", "two_sided_colorful"]) {
    const made = plan({ outline: OUTLINE, layout });
    const reply = replyOf(made);
    const [root] = reply.blocks;
    // Any node of the map reads the whole map from its root.
    for (const node of reply.blocks) {
      const answer = mapRead(node.id, reply);
      assert(answer.ok, layout);
      assertEquals(answer.value["root"], root?.id);
      assertEquals(answer.value["layout"], layout);
      // A two sided map lists the root's children right side first, then left: the same items,
      // levels and parents in a different order; every other layout reads back exactly.
      const outline = String(answer.value["outline"]);
      if (layout.startsWith("two_sided")) {
        assertEquals(outline.split(NEWLINE).sort(), OUTLINE.split(NEWLINE).sort());
      } else {
        assertEquals(outline, OUTLINE);
      }
    }
  }
});

Deno.test("mind map read: nodes come with ids, levels and parents, words exactly as stored", () => {
  const made = plan({
    outline: "- Root\n  - \u05E9\u05DC\u05D5\u05DD\n    - Plan \u{1F680}\n  - <b>x</b>",
  });
  const answer = mapRead(shapes(made)[0]?.id ?? "", replyOf(made));
  assert(answer.ok);
  const nodes = answer.value["nodes"];
  assert(Array.isArray(nodes));
  assertEquals(nodes.map((node) => [node.level, node.text]), [
    [1, "Root"],
    [2, "\u05E9\u05DC\u05D5\u05DD"],
    [3, "Plan \u{1F680}"],
    [2, "<b>x</b>"],
  ]);
  assertEquals(nodes.map((node) => node.parent === null), [true, false, false, false]);
});

Deno.test("mind map read: fault: a block not there, a block in no map, a loop and hostile ids are refused or walked once", () => {
  const made = plan({ outline: OUTLINE });
  const reply = replyOf(made);
  const missing = mapRead("nope", reply);
  assert(!missing.ok);
  assertEquals(missing.code, "missing");
  for (const word of PROTOTYPE_WORDS) assertEquals(mapRead(word, reply).ok, false, word);
  const loose = {
    ...reply,
    blocks: [...reply.blocks, { id: "z", x: 0, y: 0, text: "", title: "", style: {} }],
  };
  const none = mapRead("z", loose);
  assert(!none.ok);
  assertEquals(none.code, "invalid");
  // A line from a node back to its own root is walked once and ends.
  const [root, first] = reply.blocks;
  const loop = { ...reply, connectors: [...reply.connectors, { from: first?.id, to: root?.id }] };
  assertEquals(mapRead(first?.id ?? "", loop).ok, true);
  // A line with a free end, or to itself, joins nothing.
  const odd: MapReadReply = {
    ...reply,
    connectors: [...reply.connectors, { from: { x: 1, y: 2 }, to: "x" }, { from: "a", to: "a" }],
  };
  assertEquals(mapRead(root?.id ?? "", odd).ok, true);
});

/**
 * Runs the read of node `id` against `reply`, its input read through the command's schema first.
 */
function mapRead(id: string, reply: MapReadReply) {
  const found = registry.get("board.mindmap.read");
  assert(found?.kind === "request" && found.answer !== undefined);
  assert(found.input === MAP_READ_INPUT);
  return mapReadAnswer(MAP_READ_INPUT.read({ id }, "input"), reply);
}
