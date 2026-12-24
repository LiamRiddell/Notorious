import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { type BoardMoment, contentsOf, difference } from "../boardContents.ts";

/**
 * A block as a snapshot holds it, a sticky unless `fields` say otherwise.
 */
function block(
  id: string,
  fields: Partial<BoardMoment["blocks"][number]> = {},
): BoardMoment["blocks"][number] {
  const place = { x: 0, y: 0, w: 170, h: 170, z: "a0", parent: null, collapsed: false };
  const words = { title: "", text: id, style: {} };
  return { id, kind: "sticky", ...place, ...words, locked: false, lockedBy: null, ...fields };
}

/**
 * A line between two blocks.
 */
function line(id: string, from: string, to: string): BoardMoment["connectors"][number] {
  return { id, from, to, label: "", z: "a0", fromAnchor: "auto", toAnchor: "auto", style: {} };
}

/**
 * A text's bold, a link on one of its words and a tick on its line.
 */
const FORMAT: Pick<BoardMoment["blocks"][number], "marks" | "lines"> = {
  marks: [
    { from: 0, to: 9, mark: "bold" },
    { from: 6, to: 9, mark: "link", value: "https://example.com/kit" },
  ],
  lines: [{ line: 0, list: "checked" }],
};

/**
 * A board of a frame that holds a formatted sticky, and a second sticky the first leads to.
 */
const BOARD: BoardMoment = {
  blocks: [
    block("frame", { kind: "frame", title: "Week", text: "", w: 700, h: 500 }),
    block("one", { x: 70, y: 120, parent: "frame", text: "Press kit", ...FORMAT }),
    block("two", { x: 900.1, y: 40, text: "Draft the FAQ" }),
  ],
  connectors: [line("l", "one", "two")],
};

/**
 * `BOARD` pasted: other ids, another order and the whole of it moved by a fraction.
 */
const PASTED: BoardMoment = {
  blocks: [
    block("c", { x: 1000.3, y: 340.2, text: "Draft the FAQ" }),
    block("b", { x: 170.2, y: 420.2, parent: "a", text: "Press kit", ...FORMAT }),
    block("a", { x: 100.2, y: 300.2, kind: "frame", title: "Week", text: "", w: 700, h: 500 }),
  ],
  connectors: [line("m", "b", "c")],
};

Deno.test("board contents: a pasted copy holds the same, whatever its ids, order and place", () => {
  assertEquals(difference(contentsOf(BOARD), contentsOf(PASTED)), null);
  assertEquals(contentsOf({ blocks: [], connectors: [] }), [], "an empty board holds nothing");
});

Deno.test("board contents: a lost word, bold, link, tick, line, frame or place is named", () => {
  const [week, press, draft] = PASTED.blocks.toReversed();
  assert(week !== undefined && press !== undefined && draft !== undefined);
  const [bold, link] = FORMAT.marks ?? [];
  assert(bold !== undefined && link !== undefined);
  const { marks: _marks, ...unmarked } = press;
  const { lines: _lines, ...unticked } = press;
  const wrong: readonly (readonly [string, BoardMoment, string])[] = [
    ["a word", { ...PASTED, blocks: [week, { ...press, text: "Press" }, draft] }, "Press kit"],
    ["the bold", { ...PASTED, blocks: [week, { ...press, marks: [link] }, draft] }, '"bold"'],
    ["the link", { ...PASTED, blocks: [week, { ...press, marks: [bold] }, draft] }, "/kit"],
    ["every mark", { ...PASTED, blocks: [week, unmarked, draft] }, '"marks":[]'],
    ["the tick", { ...PASTED, blocks: [week, unticked, draft] }, '"lists":[]'],
    ["a line", { ...PASTED, connectors: [] }, 'missing: line from sticky "Press kit"'],
    ["a frame", { ...PASTED, blocks: [week, { ...press, parent: null }, draft] }, '"inside":null'],
    ["a place", { ...PASTED, blocks: [week, press, { ...draft, x: draft.x + 1 }] }, "Draft"],
    ["a block too many", { ...PASTED, blocks: [...PASTED.blocks, draft] }, "extra: sticky"],
  ];
  for (const [what, seen, said] of wrong) {
    assertStringIncludes(difference(contentsOf(BOARD), contentsOf(seen)) ?? "", said, what);
  }
});

Deno.test("board contents: a place among the others counts only when it is asked for", () => {
  const moved = { ...BOARD, blocks: BOARD.blocks.map((each) => ({ ...each, x: each.x * 2 })) };
  assert(difference(contentsOf(BOARD), contentsOf(moved)) !== null);
  assertEquals(difference(contentsOf(BOARD, "anywhere"), contentsOf(moved, "anywhere")), null);
});

Deno.test("board contents: a line to a block that is gone or to no block is said, never thrown on", () => {
  const loose = { ...line("l", "one", "nobody"), to: { x: 5, y: 5 } };
  const [gone] = contentsOf({ blocks: [], connectors: [line("l", "one", "__proto__")] });
  const [free] = contentsOf({ blocks: [block("one")], connectors: [loose] }).slice(-1);
  assertStringIncludes(gone ?? "", "line from gone to gone");
  assertStringIncludes(free ?? "", "to free");
});
