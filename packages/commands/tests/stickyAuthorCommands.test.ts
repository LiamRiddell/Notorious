/**
 * @module
 * A sticky's author through the commands (#206, ADR-0185): `board.block.style` takes `showAuthor`
 * as true, false or null and plans one `style` edit per sticky with the same frozen patch; no
 * command's input carries an `author` (each refuses it by name, so the registry holds no command
 * that sets one and no MCP tool); and hostile values, oversized id lists and prototype names are
 * refused or inert.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { createRegistry, InputError } from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * The plan of a command `name` for `input` on `board`.
 */
function plan(name: string, input: unknown, board: Board) {
  const command = createRegistry().edit(name);
  assert(command !== undefined, name);
  return command.plan(command.input.read(input, "input"), board, { board: BOARD });
}

/**
 * A board with stickies a and b and a note n.
 */
function stickies(): Board {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.addBlock({ id: "b", kind: "sticky", x: 300, y: 0, w: 200, h: 200 });
  board.addBlock({ id: "n", kind: "note", x: 600, y: 0, w: 300, h: 200 });
  board.commit();
  return board;
}

Deno.test("sticky author commands: showAuthor is one style edit per sticky, true, false or null", () => {
  const board = stickies();
  for (const value of [true, false, null]) {
    assertEquals(
      plan("board.block.style", { ids: ["a", "b"], patch: { showAuthor: value } }, board),
      [
        { action: "style", id: "a", style: { showAuthor: value } },
        { action: "style", id: "b", style: { showAuthor: value } },
      ],
    );
  }
});

Deno.test("sticky author commands: a showAuthor that is not true or false is refused", () => {
  const board = stickies();
  for (const bad of ["true", "false", "yes", 1, 0, [], {}, ""]) {
    assertThrows(
      () => plan("board.block.style", { ids: ["a"], patch: { showAuthor: bad } }, board),
      InputError,
    );
  }
});

Deno.test("sticky author commands: no edit command takes an author", () => {
  const registry = createRegistry();
  const board = stickies();
  const claim = { kind: "person", name: "Ana" };
  const inputs: [string, Record<string, unknown>][] = [
    ["board.block.add", {
      block: { id: "x", kind: "sticky", x: 0, y: 0, w: 200, h: 200, author: claim },
    }],
    ["board.block.style", { ids: ["a"], patch: { author: claim } }],
    ["board.block.style", { ids: ["a"], patch: { showAuthor: true }, author: claim }],
    ["board.text.insert", { id: "a", at: 0, text: "x", author: claim }],
    ["board.text.delete", { id: "a", at: 0, length: 1, author: claim }],
    ["board.block.rename", { id: "a", title: "T", author: claim }],
    ["board.block.move", { id: "a", x: 1, y: 1, author: claim }],
  ];
  for (const [name, input] of inputs) {
    assertThrows(() => plan(name, input, board), InputError, undefined, name);
  }
  // No command is named for setting one.
  for (const command of registry.list()) {
    assert(!/author/i.test(command.name), `${command.name} names an author`);
  }
});

Deno.test("sticky author commands: showAuthor on a note is left for the board to refuse by name", async () => {
  const board = stickies();
  const edits = plan("board.block.style", { ids: ["a", "n"], patch: { showAuthor: true } }, board);
  assertEquals(edits.length, 2);
  assertThrows(() => board.setStyle("n", { showAuthor: true }), Error, "showAuthor");
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertThrows(
        () => plan("board.block.style", { ids: ["a"], patch: { [word]: true } }, board),
        InputError,
        undefined,
        word,
      );
    }
  });
});

Deno.test("sticky author commands: 10,000 stickies toggle in one plan, 10,001 are refused", () => {
  const ids = Array.from({ length: 10_000 }, (_, index) => `s${index}`);
  const board = Board.create();
  const edits = plan("board.block.style", { ids, patch: { showAuthor: true } }, board);
  assertEquals(edits.length, 10_000);
  assertThrows(
    () => plan("board.block.style", { ids: [...ids, "extra"], patch: { showAuthor: true } }, board),
    InputError,
  );
});
