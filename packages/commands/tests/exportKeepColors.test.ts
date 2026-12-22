/**
 * @module
 * The Keep colors option of a board's Markdown export (#1743): `app.board.export` takes it as an
 * optional boolean and refuses anything else, so a color is never kept by a stray value.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { createRegistry } from "../module.ts";

const BASE = { board: "b1", format: "markdown", folder: "C:/Exports" };

/**
 * What `app.board.export` makes of `input`: the input read, or null when it is refused.
 */
function read(input: unknown): unknown {
  const command = createRegistry().get("app.board.export");
  assert(command !== undefined, "the export command is registered");
  try {
    return command.input.read(input, "input");
  } catch (error) {
    assert(error instanceof Error, "a refusal is an error");
    return null;
  }
}

Deno.test("export keep colors: an optional boolean, true or false or left out", () => {
  assertEquals(read({ ...BASE, keepColors: true }), { ...BASE, keepColors: true });
  assertEquals(read({ ...BASE, keepColors: false }), { ...BASE, keepColors: false });
  assertEquals(read(BASE), BASE);
});

Deno.test("export keep colors: a value that is no boolean is refused", () => {
  for (const value of ["true", 1, 0, null, {}, [], ...PROTOTYPE_WORDS]) {
    assertEquals(read({ ...BASE, keepColors: value }), null, JSON.stringify(value));
  }
});
