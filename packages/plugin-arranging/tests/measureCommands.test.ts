/**
 * @module
 * `board.block.measure` (#164): the gaps between the box round some blocks and another block,
 * read from the whole board. Hostile: blocks the board does not hold, a block measured to itself,
 * prototype names and too many ids.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { BlocksMessage } from "@notorious/protocol";
import { createRegistry, InputError } from "@notorious/commands";
import { ARRANGING_COMMANDS } from "../commands.ts";
import { measureAnswer } from "../src/measurePlans.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A block read from the board at `x`, `y`, `w` wide and 100 high.
 */
function read(id: string, x: number, y: number, w = 100) {
  return {
    id,
    kind: "sticky" as const,
    x,
    y,
    w,
    h: 100,
    title: "",
    text: "",
    parent: null,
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

Deno.test("measure: the command reads the whole board and answers dx and dy", () => {
  const command = createRegistry([ARRANGING_COMMANDS]).get("board.block.measure");
  assert(command?.kind === "request" && command.answer !== undefined);
  assertEquals(command.effect, "read");
  const reply = replyOf([read("a", 0, 0), read("b", 140, 0), read("c", 0, 300)]);
  assertEquals(measureAnswer({ ids: ["a"], to: "b" }, reply), {
    ok: true,
    value: { dx: 40, dy: 0 },
  });
  assertEquals(measureAnswer({ ids: ["a"], to: "c" }, reply), {
    ok: true,
    value: { dx: 0, dy: 200 },
  });
  // Several blocks measure as one box round them.
  assertEquals(measureAnswer({ ids: ["a", "c"], to: "b" }, reply), {
    ok: true,
    value: { dx: 40, dy: 0 },
  });
});

Deno.test("measure: missing blocks, a block to itself and hostile input are refused", () => {
  const reply = replyOf([read("a", 0, 0), read("b", 140, 0)]);
  assertEquals(measureAnswer({ ids: ["a"], to: "zz" }, reply).ok, false);
  assertEquals(measureAnswer({ ids: ["zz"], to: "a" }, reply).ok, false);
  assertEquals(measureAnswer({ ids: ["a"], to: "a" }, reply), {
    ok: false,
    code: "invalid",
    message: "to: a block cannot be measured to itself",
  });
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(measureAnswer({ ids: [word], to: "a" }, reply).ok, false, word);
  }
  const command = createRegistry([ARRANGING_COMMANDS]).get("board.block.measure");
  assert(command?.kind === "request");
  assertThrows(() => command.input.read({ ids: [], to: "a" }, "input"), InputError);
  assertThrows(() => command.input.read({ ids: ["a"] }, "input"), InputError);
  assertThrows(() => command.input.read({ ids: ["a", "a"], to: "b" }, "input"), InputError);
  assertEquals(Object.hasOwn(Object.prototype, "polluted"), false);
});
