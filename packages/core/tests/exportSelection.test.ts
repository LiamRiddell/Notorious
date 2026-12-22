/**
 * @module
 * What a board export reads of the command's input (#2612): the blocks to write and whether
 * Markdown keeps colors. A value of another shape reads as the default, never as a crash.
 */
import { assertEquals } from "@std/assert";
import { boardExportOptions } from "../src/exportThread.ts";

Deno.test("export options: blocks and colors are read as the command gave them", () => {
  assertEquals(boardExportOptions({ blocks: ["a", "b"], keepColors: true }), {
    keepColors: true,
    selection: ["a", "b"],
  });
  assertEquals(boardExportOptions({}), { keepColors: false, selection: null });
  assertEquals(boardExportOptions({ blocks: [] }), { keepColors: false, selection: null });
});

Deno.test("export options: hostile: input of another shape reads as the default", () => {
  for (const input of [null, undefined, 7, "blocks", [], { blocks: "a" }, { blocks: { 0: "a" } }]) {
    assertEquals(boardExportOptions(input), { keepColors: false, selection: null });
  }
  assertEquals(boardExportOptions({ blocks: ["a", 3, null, "__proto__"], keepColors: "yes" }), {
    keepColors: false,
    selection: ["a", "__proto__"],
  });
  // A prototype's own field is never read from an inheriting object.
  assertEquals(boardExportOptions(Object.create({ blocks: ["a"], keepColors: true })), {
    keepColors: false,
    selection: null,
  });
});
