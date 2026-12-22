/**
 * @module
 * Restacking through the commands (ADR-0671): `board.block.restack` plans one `z` per block or
 * connector not at its key and one `frameOrder` per frame not at its place, leaves an item already
 * there alone, takes a key away with null, and refuses a missing item and more than 1,000 items.
 * Hostile: a key that is not a stacking key, ids named like inherited properties, and the same item
 * named twice (the last key wins).
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { CommandError, createRegistry, InputError } from "../module.ts";
import { MAX_RESTACKED, planRestack } from "../src/restackPlans.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A board with two stacked stickies, one unstacked sticky and a connector with a key.
 */
function stackedBoard(): Board {
  const board = Board.create();
  for (const id of ["a", "b", "c"]) {
    board.addBlock({ id, kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  }
  board.addConnector("k1", "a", "b");
  board.setZ("block", "a", "V1");
  board.setZ("block", "b", "V2");
  board.setZ("connector", "k1", "V3");
  board.setZ("block", "c", null);
  board.commit();
  return board;
}

/**
 * The plan of `board.block.restack` for `input` on `board`, read through the command's schema.
 */
function restack(input: unknown, board: Board) {
  const command = createRegistry().edit("board.block.restack");
  assert(command !== undefined);
  return command.plan(command.input.read(input, "input"), board, { board: BOARD });
}

Deno.test("restack: one z edit per item that is not at its key", () => {
  const board = stackedBoard();
  assertEquals(
    restack({
      blocks: [{ id: "a", z: "V5" }, { id: "c", z: "V6" }],
      connectors: [{ id: "k1", z: "V7" }],
    }, board),
    [
      { action: "z", item: "block", id: "a", z: "V5" },
      { action: "z", item: "block", id: "c", z: "V6" },
      { action: "z", item: "connector", id: "k1", z: "V7" },
    ],
  );
});

Deno.test("restack: an item already at its key plans nothing, and so does an empty input", () => {
  const board = stackedBoard();
  assertEquals(restack({ blocks: [{ id: "a", z: "V1" }, { id: "c", z: null }] }, board), []);
  assertEquals(restack({ connectors: [{ id: "k1", z: "V3" }] }, board), []);
  assertEquals(restack({}, board), []);
});

Deno.test("restack: null takes the key away, and a block left out of z keeps its key", () => {
  const board = stackedBoard();
  assertEquals(restack({ blocks: [{ id: "b", z: null }, { id: "a" }] }, board), [
    { action: "z", item: "block", id: "b", z: null },
  ]);
});

Deno.test("restack: a frame goes back to its place in the order of frames", () => {
  const board = Board.create();
  board.addBlock({ id: "f", kind: "frame", x: 0, y: 0, w: 400, h: 400 });
  board.commit();
  assertEquals(restack({ blocks: [{ id: "f", frameOrder: "V4" }] }, board), [
    { action: "frameOrder", id: "f", frameOrder: "V4" },
  ]);
  assertEquals(restack({ blocks: [{ id: "f", frameOrder: null }] }, board), []);
});

Deno.test("restack: after the plan's edit is applied the same input plans nothing", () => {
  const board = stackedBoard();
  board.setZ("block", "a", "V9");
  assertEquals(restack({ blocks: [{ id: "a", z: "V1" }] }, board), [
    { action: "z", item: "block", id: "a", z: "V1" },
  ]);
  board.setZ("block", "a", "V1");
  assertEquals(restack({ blocks: [{ id: "a", z: "V1" }] }, board), []);
});

Deno.test("restack: a missing block or connector is refused", () => {
  const board = stackedBoard();
  const block = assertThrows(
    () => restack({ blocks: [{ id: "nope", z: "V1" }] }, board),
    CommandError,
  );
  assertEquals(block.reason, "missing");
  const connector = assertThrows(
    () => restack({ connectors: [{ id: "nope", z: "V1" }] }, board),
    CommandError,
  );
  assertEquals(connector.reason, "missing");
});

Deno.test("restack: 1,000 items plan, 1,001 are refused", () => {
  const board = stackedBoard();
  const items = (count: number) => Array.from({ length: count }, () => ({ id: "c", z: null }));
  assertEquals(restack({ blocks: items(MAX_RESTACKED) }, board), []);
  assertThrows(
    () => planRestack({ blocks: items(MAX_RESTACKED), connectors: [{ id: "k1", z: "V3" }] }, board),
    CommandError,
  );
  assertThrows(() => restack({ blocks: items(MAX_RESTACKED + 1) }, board), InputError);
});

Deno.test("restack: hostile keys are refused by the schema", () => {
  const board = stackedBoard();
  for (const z of ["", "has space", "a".repeat(65), "<script>", "V1\n", 7, {}]) {
    assertThrows(() => restack({ blocks: [{ id: "a", z }] }, board), InputError);
  }
  assertThrows(() => restack({ blocks: [{ id: "a", frameOrder: "no good" }] }, board), InputError);
  assertThrows(() => restack({ blocks: "a" }, board), InputError);
});

Deno.test("restack: ids named like inherited properties are missing, not found on the prototype", async () => {
  const board = stackedBoard();
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const block = assertThrows(() => restack({ blocks: [{ id: word, z: "V1" }] }, board), Error);
      assert(block instanceof CommandError || block instanceof InputError);
      assertThrows(() => restack({ connectors: [{ id: word, z: "V1" }] }, board), Error);
    }
  });
});
