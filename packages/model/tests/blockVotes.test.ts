/**
 * @module
 * Vote counts in the model (#1010, ADR-0243): the collaboration server writes the dots a block
 * received with `setVotes` and nothing else sets them; a block with none has none; a stored count
 * that is not a whole number in range reads as none; a hostile id or count is refused by name and
 * changes nothing; a copy never carries a count; and the step to schema 34 changes nothing.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import {
  Board,
  BoardError,
  boardToJsonCanvas,
  CrdtDocument,
  fragmentOf,
  importJsonCanvas,
  plainFragmentSource,
  readFragment,
} from "../module.ts";
import { LoroMap } from "loro-crdt";
import { loroOf } from "../src/crdt.ts";
import { block as sampleBlock, boardOf } from "./kindSamples.ts";

/**
 * A board with a sticky `s` and a note `n`, neither with a count.
 */
function setup(): Board {
  const board = Board.create();
  board.addBlock({ id: "s", kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: "Rail pass" });
  board.addBlock({ id: "n", kind: "note", x: 400, y: 0, w: 320, h: 180 });
  board.commit();
  return board;
}

/**
 * The map a block is stored in.
 */
function storedOf(board: Board, id: string): LoroMap {
  const stored = loroOf(board.document).getMap("blocks").get(id);
  assert(stored instanceof LoroMap);
  return stored;
}

Deno.test("block votes: a block written without a count has none", () => {
  const board = setup();
  assertEquals(board.block("s")?.votes, undefined);
});

Deno.test("block votes: setVotes stores a count for any kind and null takes it away", () => {
  const board = setup();
  board.setVotes("s", 3);
  board.setVotes("n", 100_000);
  board.commit();
  assertEquals(board.block("s")?.votes, 3);
  assertEquals(board.block("n")?.votes, 100_000);
  board.setVotes("s", null);
  board.commit();
  assertEquals(board.block("s")?.votes, undefined);
  // Taking away a count that is not there changes nothing, and a missing block is left alone.
  board.setVotes("s", null);
  board.setVotes("gone", 2);
  board.setVotes("gone", null);
  assertEquals(board.block("gone"), undefined);
});

Deno.test("block votes: a count that is not a whole number from 1 to 100,000 is refused", () => {
  const board = setup();
  const bad = [
    0,
    -1,
    1.5,
    100_001,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    -0,
    2 ** 53,
    ...NUMERIC_EDGES,
  ];
  for (const value of bad) {
    if (Number.isInteger(value) && value >= 1 && value <= 100_000) continue;
    const error = assertThrows(() => board.setVotes("s", value), BoardError, "", String(value));
    assertEquals(error.problem, "bad_number");
  }
  for (const value of ["3", true, [], {}, undefined]) {
    assertThrows(() => Reflect.apply(board.setVotes, board, ["s", value]), BoardError);
  }
  assertEquals(board.block("s")?.votes, undefined);
});

Deno.test("block votes: prototype names as ids are refused or left alone, never reach a property", async () => {
  const board = setup();
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      try {
        board.setVotes(word, 1);
      } catch (error) {
        assert(error instanceof BoardError, word);
      }
      assertEquals(board.block(word), undefined, word);
    }
  });
});

Deno.test("block votes: a stored count that is malformed reads as none", () => {
  const board = setup();
  const bad: unknown[] = ["3", 0, -2, 1.5, 100_001, true, [], {}, null, Number.NaN];
  for (const value of bad) {
    storedOf(board, "s").set("votes", value);
    board.commit();
    assertEquals(board.block("s")?.votes, undefined, JSON.stringify(value));
  }
});

Deno.test("block votes: a copy of a block carries no count", () => {
  const board = setup();
  board.setVotes("s", 4);
  board.commit();
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), ["s"], null);
  assert(made.ok);
  const wire = JSON.parse(JSON.stringify(made.fragment));
  assertEquals(wire.blocks[0].votes, undefined);
  assert(readFragment(wire).ok);
});

Deno.test("block votes: a count survives a replica's copy and two replicas settle on one", () => {
  const board = setup();
  board.setVotes("s", 2);
  board.commit();
  const copy = CrdtDocument.create();
  copy.import(board.document.exportSince(null));
  assertEquals(Board.open(copy).block("s")?.votes, 2);
  // Two replicas ending a vote at once write one count each; they settle on the same one.
  const left = Board.open(copy);
  const other = CrdtDocument.create();
  other.import(board.document.exportSince(null));
  const right = Board.open(other);
  left.setVotes("s", 5);
  left.commit();
  right.setVotes("s", 6);
  right.commit();
  left.document.import(right.document.exportSince(null));
  right.document.import(left.document.exportSince(null));
  assertEquals(left.block("s")?.votes, right.block("s")?.votes);
});

Deno.test("block votes: JSON Canvas writes the count and an import ignores it", () => {
  const voted = sampleBlock({ id: "s1", kind: "sticky", text: "Rail pass", votes: 7 });
  const file = boardToJsonCanvas(boardOf([voted]));
  assertEquals(JSON.parse(file).nodes[0].notoriousVotes, 7);
  const plain = JSON.parse(boardToJsonCanvas(boardOf([sampleBlock({ id: "s2", kind: "sticky" })])));
  assertEquals("notoriousVotes" in plain.nodes[0], false);
  const imported = importJsonCanvas(file);
  assert(imported.ok);
  assertEquals(Object.hasOwn(imported.blocks[0] ?? {}, "votes"), false);
});
