/**
 * @module
 * Mind maps with `board.mindmap.child` and `board.mindmap.sibling` (#166): where a child and a
 * sibling go, what they copy, the elbowed line from the parent, staying in a frame, a node's
 * parent and children read from its lines, and the refusals: a block that is not there, a frame,
 * a root asked for a sibling, a node past the board's edge, and inputs out of shape.
 * The shape is the shapes plugin's kind (ADR-0368), joined here as the app joins it in every
 * process.
 */
import "../modelJoin.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board, MAX_COORDINATE } from "@notorious/model";
import type { BoardOperation } from "@notorious/protocol";
import {
  CommandError,
  createRegistry,
  InputError,
  mapChildren,
  mapParent,
} from "@notorious/commands";
import { CONNECTORS_COMMANDS } from "@notorious/plugin-connectors/commands";

const registry = createRegistry([CONNECTORS_COMMANDS]);

/**
 * A board with a 200 by 100 rounded root r at 0,0 reading "Launch" and its child c at 240,0,
 * joined from r's right side, and a frame f holding a shape s with room around it.
 */
function board(): Board {
  const made = Board.create();
  const style = { shape: "round_rectangle", fill: "light_blue" } as const;
  made.addBlock({ id: "r", kind: "shape", x: 0, y: 0, w: 200, h: 100, text: "Launch", style });
  made.addBlock({ id: "c", kind: "shape", x: 240, y: 0, w: 200, h: 100, text: "Design", style });
  made.addConnector("rc", "r", "c");
  made.addBlock({ id: "f", kind: "frame", x: 1000, y: 0, w: 1200, h: 600, title: "Map" });
  made.addBlock({ id: "s", kind: "shape", x: 1100, y: 100, w: 160, h: 80, parent: "f" });
  made.commit();
  return made;
}

/**
 * The edits `command` plans for `input`, read through its schema first.
 */
function plan(on: Board, command: string, input: unknown): readonly BoardOperation[] {
  const found = registry.get(command);
  assert(found?.kind === "edit");
  return found.plan(found.input.read(input, "input"), on, { board: null });
}

/**
 * The block an add edit adds and the line a connect edit draws, as records.
 */
function made(operations: readonly BoardOperation[]): Record<string, unknown>[] {
  const add = operations.find((operation) => operation.action === "add");
  const connect = operations.find((operation) => operation.action === "connect");
  assert(add?.action === "add" && connect?.action === "connect");
  return [{ ...add.block }, { ...connect }];
}

/**
 * The code a plan is refused with.
 */
function refusal(run: () => unknown): string {
  return assertThrows(run, CommandError).reason;
}

Deno.test("mind map: a first child goes 80 to the node's right, joined right to left", () => {
  const [block, line] = made(plan(board(), "board.mindmap.child", { id: "s" }));
  assertEquals([block?.["x"], block?.["y"], block?.["w"], block?.["h"]], [1340, 100, 160, 80]);
  assertEquals(
    [line?.["from"], line?.["to"], line?.["fromAnchor"], line?.["toAnchor"], line?.["style"]],
    ["s", block?.["id"], "right", "left", { shape: "elbowed" }],
  );
});

Deno.test("mind map: a later child goes 16 below the lowest child, at its left edge", () => {
  const [block, line] = made(plan(board(), "board.mindmap.child", { id: "r" }));
  assertEquals([block?.["x"], block?.["y"], line?.["from"]], [240, 116, "r"]);
});

Deno.test("mind map: a sibling goes 16 below the node, joined from its parent", () => {
  const [block, line] = made(plan(board(), "board.mindmap.sibling", { id: "c" }));
  assertEquals([block?.["x"], block?.["y"], line?.["from"], line?.["fromAnchor"]], [
    240,
    116,
    "r",
    "right",
  ]);
});

Deno.test("mind map: a node copies the kind and style, never the text", () => {
  const [block] = made(plan(board(), "board.mindmap.sibling", { id: "c" }));
  assertEquals([block?.["kind"], block?.["style"], block?.["text"]], [
    "shape",
    { shape: "round_rectangle", fill: "light_blue" },
    undefined,
  ]);
});

Deno.test("mind map: a spot a block takes is passed by downwards", () => {
  const on = board();
  on.addBlock({ id: "x", kind: "sticky", x: 240, y: 120, w: 200, h: 100 });
  on.commit();
  const [block] = made(plan(on, "board.mindmap.sibling", { id: "c" }));
  assert(typeof block?.["y"] === "number" && block["y"] >= 220);
});

Deno.test("mind map: a node in a frame stays in it when it fits, and leaves it when not", () => {
  const [inside] = made(plan(board(), "board.mindmap.child", { id: "s" }));
  assertEquals(inside?.["parent"], "f");
  const [outside] = made(plan(board(), "board.mindmap.child", { id: "c" }));
  assertEquals(outside?.["parent"], undefined);
});

Deno.test("mind map: a root has no sibling, and Enter in it takes a new line instead", () => {
  assertEquals(refusal(() => plan(board(), "board.mindmap.sibling", { id: "r" })), "invalid");
  assertEquals(refusal(() => plan(board(), "board.mindmap.sibling", { id: "s" })), "invalid");
});

Deno.test("mind map: a frame and a missing block are refused by name", () => {
  for (const command of ["board.mindmap.child", "board.mindmap.sibling"]) {
    assertEquals(refusal(() => plan(board(), command, { id: "f" })), "bad_block");
    assertEquals(refusal(() => plan(board(), command, { id: "nope" })), "missing");
    // Prototype names and a Cyrillic look-alike of the root's id are refused, by the input or as
    // blocks the board does not have.
    for (const id of [...PROTOTYPE_WORDS, String.fromCodePoint(0x440)]) {
      const error = assertThrows(() => plan(board(), command, { id }));
      assert(
        error instanceof InputError || error instanceof CommandError && error.reason === "missing",
      );
    }
  }
});

Deno.test("mind map: a node past the board's edge is refused, nothing half added", () => {
  const on = board();
  const edge = MAX_COORDINATE - 100;
  on.addBlock({ id: "far", kind: "shape", x: edge, y: 0, w: 90, h: 90 });
  on.commit();
  assertEquals(refusal(() => plan(on, "board.mindmap.child", { id: "far" })), "invalid");
});

Deno.test("mind map: inputs out of shape are refused before any plan", () => {
  for (const input of [{}, { id: 7 }, { id: "" }, { id: "r", extra: true }, null, "r"]) {
    assertThrows(() => plan(board(), "board.mindmap.child", input), InputError);
  }
  assertThrows(
    () => plan(board(), "board.mindmap.sibling", { id: "x".repeat(10_000) }),
    InputError,
  );
});

Deno.test("mind map: a node's parent and children come from its lines, ends on points skipped", () => {
  const point = { x: 5, y: 5 };
  const lines = [
    { from: point, to: "n" },
    { from: "n", to: "n" },
    { from: "p", to: "n" },
    { from: "q", to: "n" },
    { from: "n", to: "a" },
    { from: "n", to: point },
    { from: "n", to: "b" },
    { from: "n", to: "a" },
  ];
  assertEquals(mapParent(lines, "n"), "p");
  assertEquals(mapChildren(lines, "n"), ["a", "b"]);
  assertEquals(mapParent([], "n"), null);
  assertEquals(mapChildren([{ from: "n", to: point }], "n"), []);
});

/**
 * A board with a 160 by 56 root m at 0,0 marked as a mind map's root in `layout`, and a child l
 * joined to its left side, on the left of it.
 */
function rootBoard(layout: "right_tree" | "down_tree" = "right_tree"): Board {
  const made = Board.create();
  const style = { shape: "round_rectangle", mapRoot: true, mapLayout: layout } as const;
  made.addBlock({ id: "m", kind: "shape", x: 0, y: 0, w: 160, h: 56, text: "Topic", style });
  made.addBlock({ id: "l", kind: "shape", x: -240, y: 0, w: 160, h: 56, text: "Left" });
  made.addConnector("ml", "m", "l");
  made.commit();
  return made;
}

Deno.test("mind map: a child goes on each side a plus circle names, joined from that side", () => {
  const expected = {
    top: [0, -136, "top", "bottom"],
    right: [240, 0, "right", "left"],
    bottom: [0, 136, "bottom", "top"],
    left: [-240, 72, "left", "right"],
  } as const;
  for (const [side, [x, y, from, to]] of Object.entries(expected)) {
    const [block, line] = made(plan(rootBoard(), "board.mindmap.child", { id: "m", side }));
    assertEquals(
      [block?.["x"], block?.["y"], line?.["fromAnchor"], line?.["toAnchor"]],
      [x, y, from, to],
      side,
    );
  }
});

/**
 * A two sided map: a root m with a child r that the layout puts on its right and a child l it puts
 * on its left, laid out as the engine leaves them.
 */
function twoSidedBoard(): Board {
  const made = Board.create();
  const style = { shape: "round_rectangle", mapRoot: true, mapLayout: "two_sided" } as const;
  made.addBlock({ id: "m", kind: "shape", x: 0, y: 0, w: 160, h: 56, text: "Topic", style });
  made.addBlock({ id: "r", kind: "shape", x: 240, y: 0, w: 160, h: 56, text: "Right" });
  made.addBlock({ id: "l", kind: "shape", x: -240, y: 72, w: 160, h: 56, text: "Left" });
  made.addConnector("mr", "m", "r");
  made.addConnector("ml", "m", "l");
  made.commit();
  return made;
}

/**
 * Where block `id` stands once `operations` are made: its move, or where it is.
 */
function standing(on: Board, operations: readonly BoardOperation[], id: string) {
  const move = operations.find((operation) => operation.action === "move" && operation.id === id);
  const block = on.block(id);
  return move?.action === "move"
    ? { x: move.x, y: move.y }
    : { x: block?.x ?? 0, y: block?.y ?? 0 };
}

Deno.test("mind map: Tab on a left branch grows its child to the left, the map laid out", () => {
  const on = twoSidedBoard();
  const operations = plan(on, "board.mindmap.child", { id: "l" });
  const [block, line] = made(operations);
  const left = standing(on, operations, "l");
  assert(left.x < 0, "the left branch is on the left of the root");
  assert(typeof block?.["x"] === "number" && block["x"] + 160 <= left.x, "the child left of it");
  assertEquals([line?.["fromAnchor"], line?.["toAnchor"]], ["left", "right"]);
});

Deno.test("mind map: a root laid out down grows its first child down", () => {
  const [block, line] = made(plan(rootBoard("down_tree"), "board.mindmap.child", { id: "m" }));
  assertEquals([block?.["y"], line?.["fromAnchor"]], [136, "bottom"]);
});

Deno.test("mind map: a sibling on a left branch goes below it, joined from the root's left", () => {
  const on = twoSidedBoard();
  const operations = plan(on, "board.mindmap.sibling", { id: "l" });
  const [block, line] = made(operations);
  const left = standing(on, operations, "l");
  assertEquals([line?.["from"], line?.["fromAnchor"], line?.["toAnchor"]], ["m", "left", "right"]);
  assert(typeof block?.["y"] === "number" && block["y"] >= left.y + 56 + 16, "below the node");
  assertEquals(block?.["x"], left.x, "in the node's column");
});

Deno.test("mind map: a child of a root never carries the root's mark or layout", () => {
  const [block] = made(plan(rootBoard(), "board.mindmap.child", { id: "m", side: "right" }));
  // A child of a root is plain text on its branch: no fill and no border (#1903).
  assertEquals(block?.["style"], { shape: "round_rectangle", fill: "none", border: "none" });
});

Deno.test("mind map: a side that is no side is refused by name before any plan", () => {
  for (const side of ["up", "RIGHT", "", 1, null, ...PROTOTYPE_WORDS, "right\u200b"]) {
    assertThrows(() => plan(rootBoard(), "board.mindmap.child", { id: "m", side }), InputError);
  }
});
