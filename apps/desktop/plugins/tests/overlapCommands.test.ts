/**
 * @module
 * Overlapping blocks through the commands (#505, #554): `board.block.separate` on a real board
 * moving blocks apart as units (a frame with what it holds), refusing a missing block and fewer
 * than two, planning nothing when nothing overlaps; `board.block.overlaps` and the answer it makes
 * from a read of the whole board, leaving out a block and the frame or group that holds it,
 * narrowed to `ids`, and refusing a missing block. Hostile: oversized and repeated id lists and
 * blocks named like inherited properties.
 */
import "../modelJoin.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { vaultBoardsOf } from "@notorious/model/blocks";
import type { BlocksMessage } from "@notorious/protocol";
import { CommandError, createRegistry, InputError } from "@notorious/commands";
import { ARRANGING_COMMANDS, overlapsAnswer } from "@notorious/plugin-arranging/commands";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * The plan of `board.block.separate` for `ids` on `board`.
 */
function separate(ids: readonly string[], board: Board) {
  const command = createRegistry([ARRANGING_COMMANDS]).edit("board.block.separate");
  assert(command !== undefined);
  return command.plan(command.input.read({ ids }, "input"), board, { board: BOARD });
}

/**
 * A board with stickies a and b overlapping, c apart, and frame f holding sticky k, with f lying
 * over b.
 */
function crowdedBoard(): Board {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.addBlock({ id: "b", kind: "sticky", x: 150, y: 0, w: 200, h: 200 });
  board.addBlock({ id: "c", kind: "sticky", x: 2000, y: 0, w: 200, h: 200 });
  board.addBlock({ id: "f", kind: "frame", x: 300, y: 100, w: 600, h: 400 });
  board.addBlock({ id: "k", kind: "sticky", x: 400, y: 200, w: 200, h: 200, parent: "f" });
  board.commit();
  return board;
}

Deno.test("separate: the overlapping block moves clear, the one nearest the middle stays", () => {
  const board = crowdedBoard();
  // a and b, each 200 wide, overlap by 50: b moves right of a, 24 from it.
  assertEquals(separate(["a", "b", "c"], board), [{ action: "move", id: "b", x: 224, y: 0 }]);
});

Deno.test("separate: a frame moves with what it holds, as one unit", () => {
  const board = crowdedBoard();
  const plan = separate(["b", "f"], board);
  // b and f overlap; f, further from their middle, moves, and k inside it moves the same way.
  const moved = plan.flatMap((each) => each.action === "move" ? [each.id] : []);
  assertEquals(moved.sort(), ["f", "k"]);
  const [frame, held] = plan;
  assert(frame?.action === "move" && held?.action === "move");
  assertEquals([held.x - frame.x, held.y - frame.y], [100, 100]);
});

Deno.test("separate: nothing overlapping plans nothing; refusals by name", () => {
  const board = crowdedBoard();
  assertEquals(separate(["a", "c"], board), []);
  const missing = assertThrows(() => separate(["a", "zz"], board), CommandError);
  assertEquals(missing.reason, "missing");
  // A block named with its frame moves with it, leaving one unit.
  const one = assertThrows(() => separate(["f", "k"], board), CommandError);
  assertEquals(one.reason, "invalid");
});

Deno.test("separate: hostile: the id list is two to 10,000 blocks, none twice", () => {
  const command = createRegistry([ARRANGING_COMMANDS]).edit("board.block.separate");
  assert(command !== undefined);
  for (const ids of [[], ["a"], ["a", "a"], Array.from({ length: 10_001 }, (_, at) => `b${at}`)]) {
    assertThrows(() => command.input.read({ ids }, "input"), InputError);
  }
});

/**
 * A block as a read answers it.
 */
function read(id: string, x: number, y: number, parent: string | null = null) {
  return {
    id,
    kind: "sticky" as const,
    x,
    y,
    w: 100,
    h: 100,
    title: "",
    text: "",
    parent,
    collapsed: false,
    style: {},
    z: "",
    locked: false,
    lockedBy: null,
  };
}

/**
 * A reply to a read of the whole board holding `blocks`.
 */
function replyOf(blocks: BlocksMessage["blocks"]): BlocksMessage {
  return { type: "blocks", id: 1, board: BOARD, seq: 2, blocks, connectors: [] };
}

Deno.test("overlaps: the command reads the whole board and answers through overlapsAnswer", () => {
  const command = createRegistry([ARRANGING_COMMANDS]).get("board.block.overlaps");
  assert(command?.kind === "request" && command.answer !== undefined);
  assertEquals(command.effect, "read");
  const input = command.input.read({}, "input");
  assertEquals(command.request(input), { type: "read", blocks: null });
  const reply = replyOf([read("a", 0, 0), read("b", 50, 50)]);
  assertEquals(command.answer(input, reply, vaultBoardsOf([])), {
    ok: true,
    value: { pairs: [["a", "b"]], more: false },
  });
});

Deno.test("overlaps: a block and what holds it are no pair; ids narrow; missing refused", () => {
  // f holds k (through g), and k overlaps x, which f does not hold.
  const reply = replyOf([
    { ...read("f", 0, 0), w: 1000, h: 1000 },
    read("g", 10, 10, "f"),
    read("k", 20, 20, "g"),
    read("x", 60, 60),
  ]);
  assertEquals(overlapsAnswer({}, reply), {
    ok: true,
    value: { pairs: [["f", "x"], ["g", "x"], ["k", "x"]], more: false },
  });
  assertEquals(overlapsAnswer({ ids: ["k"] }, reply), {
    ok: true,
    value: { pairs: [["k", "x"]], more: false },
  });
  assertEquals(overlapsAnswer({ ids: ["zz"] }, reply), {
    ok: false,
    code: "missing",
    message: "ids: no block zz",
  });
});

Deno.test("overlaps: hostile: blocks named like inherited properties", async () => {
  await expectPrototypeUntouched(() => {
    const words = PROTOTYPE_WORDS;
    const reply = replyOf(words.map((word, at) => read(word, at * 50, 0, null)));
    const answer = overlapsAnswer({ ids: [words[0] ?? ""] }, reply);
    assert(answer.ok);
    assertEquals(answer.value, { pairs: [[words[0], words[1]]], more: false });
    // A parent named like an inherited property still reads as a parent.
    const held = replyOf([read("__proto__", 0, 0), read("k", 10, 10, "__proto__")]);
    assertEquals(overlapsAnswer({}, held), { ok: true, value: { pairs: [], more: false } });
  });
});
