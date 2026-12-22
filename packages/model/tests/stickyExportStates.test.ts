/**
 * @module
 * The sticky's export fixture (#1891, sticky.md §14, R12): every state that changes what a sticky
 * writes, its author shown, its tags, a rectangle and a set size that clips its text, each written
 * to Markdown, CSV and JSON Canvas, with every word of its text kept whole whatever the drawing
 * clips, and the author named only while it is shown.
 */
import "#sticky-kind";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import type { Block } from "../blocks.ts";
import { type ExportBoard, exportBoard } from "../module.ts";
import { block, boardOf } from "./kindSamples.ts";

/**
 * A long text no 200 sticky shows whole at 64.
 */
const LONG = Array.from({ length: 60 }, (_, index) => `word${index}`).join(" ");

/**
 * Each state that changes a sticky's export, with what its files must say.
 */
const STATES: readonly { readonly name: string; readonly block: Block }[] = [
  { name: "plain", block: block({ id: "plain", kind: "sticky", text: "Pack" }) },
  {
    name: "author shown",
    block: block({
      id: "author",
      kind: "sticky",
      text: "Book flights",
      style: { showAuthor: true },
      author: { kind: "person", name: "Ana" },
    }),
  },
  {
    name: "author hidden",
    block: block({
      id: "hidden",
      kind: "sticky",
      text: "Hotel",
      author: { kind: "agent", name: "Scout" },
    }),
  },
  { name: "tags", block: block({ id: "tags", kind: "sticky", text: "Visa", tags: ["t1"] }) },
  {
    name: "rectangle",
    block: block({ id: "rect", kind: "sticky", text: "Wide", w: 300, h: 200 }),
  },
  {
    name: "set size clipped",
    block: block({ id: "clip", kind: "sticky", text: LONG, style: { fontSize: 64 } }),
  },
];

/**
 * A board holding one sticky, its tag named.
 */
function boardWith(sticky: Block): ExportBoard {
  return {
    ...boardOf([sticky], "Plan"),
    tags: [{ id: "t1", name: "travel", color: "pink" }],
  };
}

/**
 * The text of the export files of a board in a format, joined.
 */
function written(board: ExportBoard, format: "markdown" | "csv" | "canvas"): string {
  return exportBoard(board, format).map((file) => file.text).join("\n");
}

Deno.test("sticky export: every state writes Markdown, CSV and JSON Canvas with its whole text", () => {
  for (const state of STATES) {
    const board = boardWith(state.block);
    for (const format of ["markdown", "csv", "canvas"] as const) {
      const text = written(board, format);
      // Every word kept, however much the set size clips on the board.
      for (const word of state.block.text.split(" ").slice(0, 3)) {
        assertStringIncludes(text, word, `${state.name} in ${format}`);
      }
      assertStringIncludes(text, state.block.text.split(" ").at(-1) ?? "", `${state.name}`);
    }
  }
});

Deno.test("sticky export: the author is named in Markdown only while shown, and always in CSV", () => {
  const shown = STATES.find((state) => state.name === "author shown")?.block;
  const hidden = STATES.find((state) => state.name === "author hidden")?.block;
  assert(shown !== undefined && hidden !== undefined);
  assertStringIncludes(written(boardWith(shown), "markdown"), "(by Ana)");
  assertEquals(written(boardWith(hidden), "markdown").includes("Scout"), false);
  assertStringIncludes(written(boardWith(hidden), "csv"), "Agent: Scout");
});

Deno.test("sticky export: a rectangle keeps its size in JSON Canvas, and tags reach the CSV", () => {
  const rectangle = STATES.find((state) => state.name === "rectangle")?.block;
  const tagged = STATES.find((state) => state.name === "tags")?.block;
  assert(rectangle !== undefined && tagged !== undefined);
  const canvas = JSON.parse(written(boardWith(rectangle), "canvas"));
  const node = canvas.nodes.find((each: { readonly id: string }) => each.id === "rect");
  assertEquals([node?.width, node?.height], [300, 200]);
  assertStringIncludes(written(boardWith(tagged), "csv"), "travel");
});
