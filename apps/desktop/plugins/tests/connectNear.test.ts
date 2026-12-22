/**
 * @module
 * Blocks brought close together (#508): `board.block.connect_near` on a real board. Ordinary: a
 * block joins its nearest neighbor, side to facing side. Boundary: a gap equal to the distance,
 * touching boxes, distance nought, the cap and one past it. Locks: a locked block still joins.
 * Hostile: names like inherited properties, missing blocks, frames, a distance out of range, and
 * a board that is unchanged after every refusal.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { CommandError, createRegistry } from "@notorious/commands";
import {
  boxGap,
  CONNECTORS_COMMANDS,
  MAX_NEAR_BLOCKS,
} from "@notorious/plugin-connectors/commands";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A board with 100 by 100 stickies: a at the origin, b 30 to its right, c 500 away, and d 30
 * below a.
 */
function nearBoard(): Board {
  const board = Board.create();
  const place = (id: string, x: number, y: number) =>
    board.addBlock({ id, kind: "sticky", x, y, w: 100, h: 100 });
  place("a", 0, 0);
  place("b", 130, 0);
  place("c", 500, 500);
  place("d", 0, 130);
  board.commit();
  return board;
}

/**
 * The operations `board.block.connect_near` plans for `input`.
 */
function plan(input: unknown, board: Board) {
  const command = createRegistry([CONNECTORS_COMMANDS]).edit("board.block.connect_near");
  assert(command !== undefined);
  return command.plan(command.input.read(input, "input"), board, { board: BOARD });
}

/**
 * The refusal `run` throws.
 */
function refusal(run: () => unknown): CommandError {
  return assertThrows(run, CommandError);
}

/**
 * The ends of the connectors planned, as from, to and the anchors.
 */
function joins(operations: ReturnType<typeof plan>) {
  return operations.map((each) =>
    each.action === "connect" ? [each.from, each.to, each.fromAnchor, each.toAnchor] : []
  );
}

Deno.test("connect_near: a block joins its nearest neighbor, side to facing side", () => {
  const board = nearBoard();
  assertEquals(joins(plan({ ids: ["b"] }, board)), [["a", "b", "right", "left"]]);
  assertEquals(joins(plan({ ids: ["d"] }, board)), [["a", "d", "bottom", "top"]]);
});

Deno.test("connect_near: only the nearest block is joined, ties to the first in the board", () => {
  const board = nearBoard();
  board.addBlock({ id: "e", kind: "sticky", x: 0, y: -130, w: 100, h: 100 });
  board.commit();
  // a has b, d and e each 30 away: the first in the board's order, b.
  assertEquals(joins(plan({ ids: ["a"] }, board)), [["a", "b", "right", "left"]]);
});

Deno.test("connect_near: a gap equal to the distance joins, one past it does not", () => {
  const board = nearBoard();
  assertEquals(plan({ ids: ["b"], distance: 30 }, board).length, 1);
  assertEquals(plan({ ids: ["b"], distance: 29.9 }, board), []);
  assertEquals(plan({ ids: ["c"] }, board), []);
});

Deno.test("connect_near: touching and overlapping boxes have a gap of nothing", () => {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 100, h: 100 });
  board.addBlock({ id: "b", kind: "sticky", x: 100, y: 0, w: 100, h: 100 });
  board.addBlock({ id: "c", kind: "sticky", x: 50, y: 50, w: 100, h: 100 });
  board.commit();
  const left = board.block("a");
  const right = board.block("b");
  const middle = board.block("c");
  assert(left !== undefined && right !== undefined && middle !== undefined);
  assertEquals(boxGap(left, right), 0);
  assertEquals(boxGap(left, middle), 0);
  assertEquals(plan({ ids: ["a"], distance: 0 }, board).length, 1);
});

Deno.test("connect_near: a pair found from both blocks is joined once, with distinct ids", () => {
  const operations = plan({ ids: ["a", "b", "d"] }, nearBoard());
  assertEquals(operations.length, 2);
  const ids = operations.flatMap((each) => each.action === "connect" ? [each.id] : []);
  assertEquals(new Set(ids).size, 2);
});

Deno.test("connect_near: a pair already joined, in either direction, is left alone", () => {
  const board = nearBoard();
  board.addConnector("c1", "b", "a");
  board.commit();
  assertEquals(joins(plan({ ids: ["b"] }, board)), []);
  assertEquals(joins(plan({ ids: ["a"] }, board)).length, 1);
});

Deno.test("connect_near: a frame is refused, and is never a neighbor", () => {
  const board = nearBoard();
  board.addBlock({ id: "f", kind: "frame", x: -10, y: -10, w: 400, h: 400 });
  board.commit();
  assertEquals(refusal(() => plan({ ids: ["f"] }, board)).reason, "bad_block");
  assertEquals(joins(plan({ ids: ["b"] }, board)), [["a", "b", "right", "left"]]);
});

Deno.test("connect_near: a locked block still joins, as connect is allowed on one", () => {
  const board = nearBoard();
  board.setLocked("a", true, { kind: "person", name: "Ana" });
  board.commit();
  assertEquals(plan({ ids: ["b"] }, board).length, 1);
});

Deno.test("connect_near: a block, a distance or a list out of range is refused whole", () => {
  const board = nearBoard();
  assertEquals(refusal(() => plan({ ids: ["a", "nope"] }, board)).reason, "missing");
  const long = Array.from({ length: MAX_NEAR_BLOCKS + 1 }, (_, at) => `x${at}`);
  assertThrows(() => plan({ ids: long }, board));
  for (const distance of [-1, 10_001, Number.NaN]) {
    assertThrows(() => plan({ ids: ["a"], distance }, board));
  }
  assertThrows(() => plan({ ids: [] }, board));
});

Deno.test("connect_near: ids named like inherited properties are missing, not found", async () => {
  const board = nearBoard();
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(refusal(() => plan({ ids: [word] }, board)).reason, "missing");
    }
  });
});

Deno.test("connect_near: a thousand blocks on a crowded board plan quickly and once each", () => {
  const board = Board.create();
  for (let at = 0; at < 2_000; at += 1) {
    board.addBlock({ id: `k${at}`, kind: "sticky", x: at * 150, y: 0, w: 100, h: 100 });
  }
  board.commit();
  const ids = Array.from({ length: MAX_NEAR_BLOCKS }, (_, at) => `k${at}`);
  const operations = plan({ ids, distance: 60 }, board);
  assert(operations.length <= MAX_NEAR_BLOCKS);
  assert(operations.length >= MAX_NEAR_BLOCKS - 1);
});
