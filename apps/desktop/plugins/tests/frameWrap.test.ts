/**
 * @module
 * Framing blocks with `board.frame.wrap` (#74): the frame's box (the blocks' bounds plus the
 * margin, rounded out), its name, where it goes (the frame the blocks share, or the board), which
 * blocks go into it, and the refusals: a block that is not there, blocks in different frames, an
 * id taken, a box past the board's edge, and inputs out of shape.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import { Board, MAX_COORDINATE } from "@notorious/model";
import type { BoardOperation } from "@notorious/protocol";
import { CommandError, createRegistry, InputError } from "@notorious/commands";
import {
  boardWrapSource,
  FRAMES_COMMANDS,
  planWrap,
  WRAP_PADDING,
} from "@notorious/plugin-frames/commands";

const registry = createRegistry([FRAMES_COMMANDS]);

/**
 * A board with two stickies spanning (0, 0) to (400, 200), and a frame f holding a note n.
 */
function stickies(): Board {
  const board = Board.create();
  board.addBlock({ id: "s1", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.addBlock({ id: "s2", kind: "sticky", x: 200, y: 50, w: 200, h: 150 });
  board.addBlock({ id: "f", kind: "frame", x: 1000, y: 0, w: 720, h: 460, title: "Frame 4" });
  board.addBlock({ id: "n", kind: "note", x: 1100, y: 100, w: 320, h: 180, parent: "f" });
  board.commit();
  return board;
}

/**
 * The edits `board.frame.wrap` plans for `input` on `board`, read through its schema first.
 */
function plan(board: Board, input: unknown): readonly BoardOperation[] {
  const command = registry.get("board.frame.wrap");
  assert(command?.kind === "edit");
  return command.plan(command.input.read(input, "input"), board, { board: null });
}

/**
 * Applies planned edits to `board`, as the board actor does once it has checked them.
 */
function apply(board: Board, operations: readonly BoardOperation[]): void {
  for (const operation of operations) {
    if (operation.action === "add") board.addBlock(operation.block);
    if (operation.action === "parent") board.setParent(operation.id, operation.parent);
  }
}

Deno.test("frame wrap: two stickies get a frame 40 units out, named one past the highest", () => {
  const board = stickies();
  const operations = plan(board, { ids: ["s1", "s2"], id: "w" });
  assertEquals(operations, [
    {
      action: "add",
      block: { id: "w", kind: "frame", x: -40, y: -40, w: 480, h: 280, title: "Frame 5" },
    },
    { action: "parent", id: "s1", parent: "w" },
    { action: "parent", id: "s2", parent: "w" },
  ]);
  apply(board, operations);
  assertEquals([board.block("s1")?.parent, board.block("s2")?.parent], ["w", "w"]);
  assertEquals(WRAP_PADDING, 40);
});

Deno.test("frame wrap: padding, a name and one block; the box is rounded out", () => {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "note", x: 10.5, y: 20.25, w: 99.5, h: 50.5 });
  const [add] = plan(board, { ids: ["a"], id: "w", title: "Ideas", padding: 0 });
  assert(add?.action === "add");
  assertEquals([add.block.x, add.block.y, add.block.w, add.block.h, add.block.title], [
    10,
    20,
    100,
    51,
    "Ideas",
  ]);
  // Without an id the frame gets a new one the board does not use.
  const [made] = plan(board, { ids: ["a"] });
  assert(made?.action === "add" && !board.hasBlock(made.block.id));
});

Deno.test("frame wrap: blocks sharing a frame get the new frame inside it", () => {
  const board = stickies();
  const operations = plan(board, { ids: ["n"], id: "w" });
  const [add] = operations;
  assert(add?.action === "add");
  assertEquals(add.block.parent, "f");
  apply(board, operations);
  assertEquals([board.block("w")?.parent, board.block("n")?.parent], ["f", "w"]);
});

Deno.test("frame wrap: a frame and its child go in together, the child staying in its frame", () => {
  const board = stickies();
  const operations = plan(board, { ids: ["f", "n"], id: "w" });
  assertEquals(operations.slice(1), [{ action: "parent", id: "f", parent: "w" }]);
  apply(board, operations);
  assertEquals([board.block("f")?.parent, board.block("n")?.parent], ["w", "f"]);
});

Deno.test("hostile: blocks in different frames, a missing block and a taken id are refused", () => {
  const board = stickies();
  const mixed = assertThrows(() => plan(board, { ids: ["s1", "n"] }), CommandError);
  assertEquals(mixed.reason, "invalid");
  assert(mixed.message.includes("different frames"), mixed.message);
  // A block removed by someone else since the selection was made.
  const gone = assertThrows(() => plan(board, { ids: ["s1", "gone"] }), CommandError);
  assertEquals([gone.reason, gone.message], ["missing", "ids: no block gone"]);
  const taken = assertThrows(() => plan(board, { ids: ["s1"], id: "s2" }), CommandError);
  assertEquals(taken.reason, "exists");
  for (const word of PROTOTYPE_WORDS) {
    const refused = assertThrows(() => plan(board, { ids: [word] }), CommandError);
    assertEquals(refused.reason, "missing", word);
  }
  assertEquals(Object.hasOwn(Object.prototype, "parent"), false);
});

Deno.test("hostile: a frame that would pass the board's edge is refused, and inputs out of shape", () => {
  const board = Board.create();
  board.addBlock({ id: "edge", kind: "note", x: MAX_COORDINATE - 100, y: 0, w: 100, h: 100 });
  const edge = assertThrows(() => plan(board, { ids: ["edge"] }), CommandError);
  assertEquals(edge.reason, "invalid");
  for (
    const input of [
      { ids: [] },
      { ids: ["edge", "edge"] },
      { ids: ["edge"], padding: -1 },
      { ids: ["edge"], padding: "40" },
      { ids: ["edge"], title: "x".repeat(501) },
      { ids: "edge" },
      { ids: ["edge"], extra: true },
    ]
  ) {
    assertThrows(() => plan(board, input), InputError, undefined, JSON.stringify(input));
  }
});

Deno.test("frame wrap: 10,000 blocks plan one frame and one reparent each, quickly", () => {
  const board = Board.create();
  const ids: string[] = [];
  for (let index = 0; index < 10_000; index++) {
    const id = `b${index}`;
    board.addBlock({
      id,
      kind: "sticky",
      x: (index % 100) * 250,
      y: Math.floor(index / 100) * 250,
      w: 200,
      h: 200,
    });
    ids.push(id);
  }
  board.commit();
  const started = performance.now();
  const operations = planWrap({ ids, id: "w" }, boardWrapSource(board));
  const took = performance.now() - started;
  assertEquals(operations.length, 10_001);
  const [add] = operations;
  assert(add?.action === "add");
  assertEquals([add.block.x, add.block.y, add.block.w, add.block.h], [-40, -40, 25_030, 25_030]);
  // Generous for a shared machine; the board actor's whole change is measured by the benchmark.
  assertFasterThan(took, 2_000, `${took} ms`);
});
