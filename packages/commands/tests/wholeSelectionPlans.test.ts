/**
 * @module
 * Planning and undoing a gesture on a whole selection reads only what it changes (#1324): a move
 * or a resize of a block that is not a group is planned from its kind alone, and undone from the
 * two fields it changes, so a drag of 10,000 blocks reads none of them whole. A group, a frame
 * and a link card still read the whole block, as their plans and undos need. Boundary: a block
 * that is not there; a frame's preset coming back with its size. Hostile: prototype words and
 * look-alike letters as ids plan an edit the board refuses, and undo nothing.
 */
import "#sticky-kind";
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { createRegistry, inverseOf, UNKNOWN_PLACE } from "../module.ts";

/**
 * A board of `count` stickies, a group holding two notes, a frame made at a preset and a link
 * card shown as an embed.
 */
function boardOf(count: number): Board {
  const board = Board.create();
  for (let index = 0; index < count; index++) {
    board.addBlock({ id: `s${index}`, kind: "sticky", x: index, y: 0, w: 100, h: 100 });
  }
  board.addBlock({ id: "g1", kind: "group", x: 0, y: 500, w: 300, h: 100 });
  board.addBlock({ id: "n1", kind: "note", x: 0, y: 500, w: 100, h: 100, parent: "g1" });
  board.addBlock({ id: "n2", kind: "note", x: 200, y: 500, w: 100, h: 100, parent: "g1" });
  board.addBlock({ id: "f1", kind: "frame", x: 0, y: 900, w: 794, h: 1123, preset: "a4" });
  board.commit("the board");
  return board;
}

/**
 * Counts every whole-block read `board` makes while `run` runs.
 */
function wholeReads(board: Board, run: () => void): number {
  const read = board.block.bind(board);
  let reads = 0;
  board.block = (id) => {
    reads++;
    return read(id);
  };
  try {
    run();
  } finally {
    board.block = read;
  }
  return reads;
}

Deno.test("whole selection plans: 10,000 moves and resizes are planned and undone reading no block whole", () => {
  const board = boardOf(10_000);
  const registry = createRegistry();
  const move = registry.edit("board.block.move");
  const resize = registry.edit("board.block.resize");
  const writer = { kind: "person", name: "Ana" } as const;
  const reads = wholeReads(board, () => {
    for (let index = 0; index < 10_000; index++) {
      const id = `s${index}`;
      const moved = move?.plan({ id, x: index + 5, y: 7 }, board, UNKNOWN_PLACE) ?? [];
      assertEquals(moved, [{ action: "move", id, x: index + 5, y: 7 }]);
      assertEquals(moved.flatMap((edit) => inverseOf(board, edit, writer)), [
        { action: "move", id, x: index, y: 0 },
      ]);
      const sized = resize?.plan({ id, w: 150, h: 120 }, board, UNKNOWN_PLACE) ?? [];
      assertEquals(sized, [{ action: "resize", id, w: 150, h: 120 }]);
      assertEquals(inverseOf(board, { action: "resize", id, w: 150, h: 120 }), [
        { action: "resize", id, w: 100, h: 100 },
      ]);
    }
  });
  assertEquals(reads, 0);
});

Deno.test("whole selection plans: a group, a frame and a missing block still plan and undo as before", () => {
  const board = boardOf(1);
  const registry = createRegistry();
  // A group moves each of its members by the same amount (ADR-0126).
  assertEquals(
    registry.edit("board.block.move")?.plan({ id: "g1", x: 10, y: 520 }, board, UNKNOWN_PLACE),
    [
      { action: "move", id: "n1", x: 10, y: 520 },
      { action: "move", id: "n2", x: 210, y: 520 },
    ],
  );
  // A frame's preset comes back with its size (ADR-0090).
  assertEquals(inverseOf(board, { action: "resize", id: "f1", w: 500, h: 500 }), [
    { action: "resize", id: "f1", w: 794, h: 1123 },
    { action: "format", id: "f1", preset: "a4" },
  ]);
  // A block that is not there plans one edit, which the board refuses, and undoes nothing.
  assertEquals(
    registry.edit("board.block.move")?.plan({ id: "gone", x: 1, y: 2 }, board, UNKNOWN_PLACE),
    [
      { action: "move", id: "gone", x: 1, y: 2 },
    ],
  );
  assertEquals(inverseOf(board, { action: "move", id: "gone", x: 1, y: 2 }), []);
  assertEquals(inverseOf(board, { action: "resize", id: "gone", w: 1, h: 2 }), []);
});

Deno.test("hostile: prototype words and look-alike ids plan an edit the board refuses, and undo nothing", async () => {
  const board = boardOf(1);
  const registry = createRegistry();
  const lookAlike = `${String.fromCodePoint(0x455)}0`;
  await expectPrototypeUntouched(() => {
    for (const id of [...PROTOTYPE_WORDS, lookAlike, "s0​"]) {
      assertEquals(
        registry.edit("board.block.move")?.plan({ id, x: 1, y: 2 }, board, UNKNOWN_PLACE),
        [
          { action: "move", id, x: 1, y: 2 },
        ],
      );
      assertEquals(inverseOf(board, { action: "move", id, x: 1, y: 2 }), [], id);
      assertEquals(inverseOf(board, { action: "resize", id, w: 1, h: 2 }), [], id);
    }
  });
});
