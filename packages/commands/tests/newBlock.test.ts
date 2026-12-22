/**
 * @module
 * `NEW_BLOCK`, the shared model of a block `board.block.add` takes: what a caller building or
 * reading the command's input describes it with, the same schema the command reads.
 */
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { check, is } from "@notorious/validation";
import { createRegistry, NEW_BLOCK, type NewBlock } from "../module.ts";

const NOTE: NewBlock = { id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 180, title: "" };

Deno.test("new block: the shared model is the one board.block.add reads", () => {
  assertEquals(check(NEW_BLOCK, NOTE), { ok: true, value: NOTE });
  const add = createRegistry().edit("board.block.add");
  assertEquals(add?.input.read({ block: NOTE }, "input"), { block: NOTE });
  const full = { ...NOTE, text: "Pack", parent: "f1", collapsed: true };
  assertEquals(is(NEW_BLOCK, full), true);
});

Deno.test("new block: hostile: what the board refuses is refused by its field", async () => {
  await expectPrototypeUntouched(() => {
    for (const kind of [...VALUE_EDGES, ...PROTOTYPE_WORDS, "Note", "video"]) {
      assertEquals(is(NEW_BLOCK, { ...NOTE, kind }), false, String(typeof kind));
    }
    for (const value of NUMERIC_EDGES) {
      const fits = Number.isFinite(value) && Math.abs(value) <= 1e9;
      assertEquals(is(NEW_BLOCK, { ...NOTE, x: value }), fits, String(value));
    }
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(
        is(NEW_BLOCK, JSON.parse(`{"${word}": 1, ${JSON.stringify(NOTE).slice(1)}`)),
        false,
        word,
      );
    }
    const missing = check(NEW_BLOCK, { ...NOTE, w: undefined });
    assertEquals(missing.ok ? "" : missing.problem.path, "value.w");
  });
});
