/**
 * @module
 * Reacting through the commands (#232, ADR-0184): `board.block.react` plans one `react` edit that
 * carries the emoji and whether it is on, and no author; an emoji that is not exactly one
 * grapheme, a field that is not true or false and an author the call names are refused by the
 * input schema; and `inverseOf` turns a reaction into the writer's own opposite, empty when
 * nothing changes, when the block is missing, and when the writer is unknown. Hostile: emoji
 * shaped like markup, controls and zero-width characters, and a block named like an inherited
 * property.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import type { Reactor } from "@notorious/protocol";
import { createRegistry, InputError } from "../module.ts";
import { inverseOf } from "../src/inverse.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const THUMBS_UP = "\u{1F44D}";
const FAMILY = "\u{1F468}‍\u{1F469}‍\u{1F467}";
const ANA: Reactor = { kind: "person", name: "Ana" };

/**
 * The plan of `board.block.react` for `input` on `board`.
 */
function plan(input: unknown, board: Board) {
  const command = createRegistry().edit("board.block.react");
  assert(command !== undefined);
  return command.plan(command.input.read(input, "input"), board, { board: BOARD });
}

/**
 * A board with one sticky s1.
 */
function oneSticky(): Board {
  const board = Board.create();
  board.addBlock({ id: "s1", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.commit();
  return board;
}

Deno.test("react command: one edit carrying the emoji and whether it is on, and no author", () => {
  const board = oneSticky();
  assertEquals(plan({ id: "s1", emoji: THUMBS_UP, on: true }, board), [
    { action: "react", id: "s1", emoji: THUMBS_UP, on: true },
  ]);
  assertEquals(plan({ id: "s1", emoji: FAMILY, on: false }, board), [
    { action: "react", id: "s1", emoji: FAMILY, on: false },
  ]);
});

Deno.test("react command: a bad emoji, a bad flag and a named author are refused", () => {
  const board = oneSticky();
  const refused: unknown[] = [
    { id: "s1", emoji: "", on: true },
    { id: "s1", emoji: "ab", on: true },
    { id: "s1", emoji: `${THUMBS_UP}${THUMBS_UP}`, on: true },
    { id: "s1", emoji: THUMBS_UP, on: "true" },
    { id: "s1", emoji: THUMBS_UP },
    { id: "s1", emoji: 1, on: true },
    { emoji: THUMBS_UP, on: true },
    { id: "s1", emoji: THUMBS_UP, on: true, by: "Bo" },
    { id: "s1", emoji: THUMBS_UP, on: true, reactor: ANA },
    null,
    [],
  ];
  for (const input of refused) {
    assertThrows(() => plan(input, board), InputError, undefined, JSON.stringify(input));
  }
});

Deno.test("react inverse: the writer's own opposite, and nothing when nothing changes", () => {
  const board = oneSticky();
  const add = { action: "react", id: "s1", emoji: THUMBS_UP, on: true } as const;
  const take = { ...add, on: false } as const;
  assertEquals(inverseOf(board, add, ANA), [take]);
  assertEquals(inverseOf(board, take, ANA), [], "nothing of theirs to take back");
  board.setReaction("s1", THUMBS_UP, ANA, true);
  board.commit();
  assertEquals(inverseOf(board, add, ANA), [], "already reacted");
  assertEquals(inverseOf(board, take, ANA), [add]);
  assertEquals(inverseOf(board, take, { kind: "agent", name: "Ana" }), [], "another's is theirs");
  assertEquals(inverseOf(board, add), [], "no writer, no inverse");
  assertEquals(inverseOf(board, { ...add, id: "nowhere" }, ANA), []);
});

Deno.test("react command: hostile: markup and invisible characters are no emoji", async () => {
  await expectPrototypeUntouched(() => {
    const board = oneSticky();
    for (const emoji of ["<b>", "\u0000", "​", "‮", "１", "١", "'; DROP", " "]) {
      assertThrows(() => plan({ id: "s1", emoji, on: true }, board), InputError);
    }
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(plan({ id: word, emoji: THUMBS_UP, on: true }, board).length, 1);
    }
  });
});
