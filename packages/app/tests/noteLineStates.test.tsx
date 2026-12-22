/**
 * @module
 * A note's own line states on its card (#1875): the lines a find matched, the match shown now, and
 * the lines that changed while the card was at rest (`findMarks.ts`, `noteLineStates.tsx`,
 * `card.tsx`), and the faces of its lines while it is edited (`lineLook`). Boundary: no find, a
 * find of only spaces, a block that did not match, a line written twice. Hostile: script-shaped
 * and prototype words as the query, an oversized query, look-alike characters.
 */
import { NO_STYLE } from "@notorious/model/blocks";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NoteCard } from "../src/blocks/note/card.tsx";
import { lineLook } from "../src/blocks/note/noteDecorations.ts";
import { changedRows } from "../src/blocks/note/noteLineStates.tsx";
import { type NoteRow, noteRows } from "../src/blocks/note/noteRows.ts";
import {
  type FindMarks,
  FindMarksContext,
  findMarksOf,
  lineMatches,
  MAX_FIND_QUERY,
} from "../src/blocks/shared/findMarks.ts";
import { motion } from "@notorious/ui/motion";

/**
 * A note reading `text`.
 */
function note(text: string, id = "n1"): SceneBlock {
  return {
    id,
    kind: "note",
    x: 0,
    y: 0,
    w: 320,
    h: 120,
    title: "Trip",
    text,
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * The card of `block` drawn under the find `marks`.
 */
function drawn(block: SceneBlock, marks: FindMarks | null): string {
  return renderToStaticMarkup(
    <FindMarksContext.Provider value={marks}>
      <NoteCard block={block} results={[]} />
    </FindMarksContext.Provider>,
  );
}

/**
 * Prose rows reading `texts`.
 */
function prose(...texts: string[]): NoteRow[] {
  return texts.map((text) => ({ kind: "text", text }));
}

Deno.test("find marks: null while closed, for only spaces, the current match by its place", () => {
  assertEquals(findMarksOf(null), null);
  assertEquals(findMarksOf({ query: "   ", matches: [{ id: "a" }], current: 0 }), null);
  const marks = findMarksOf({ query: " Hotel ", matches: [{ id: "a" }, { id: "b" }], current: 1 });
  assertEquals(marks?.query, "hotel");
  assertEquals(marks?.current, "b");
  assertEquals([...(marks?.matched ?? [])], ["a", "b"]);
  // Before the first step, and a place past the list, there is no match shown.
  assertEquals(findMarksOf({ query: "x", matches: [], current: null })?.current, null);
  assertEquals(findMarksOf({ query: "x", matches: [{ id: "a" }], current: 5 })?.current, null);
});

Deno.test("find marks: an oversized query is cut as the bar cuts it", () => {
  const marks = findMarksOf({ query: "a".repeat(10_000), matches: [{ id: "a" }], current: 0 });
  assertEquals(marks?.query.length, MAX_FIND_QUERY);
});

Deno.test("line matches: every line holding the words, the first in the match shown current", () => {
  const marks = findMarksOf({ query: "hotel", matches: [{ id: "n1" }], current: 0 });
  const lines = ["Flights", "Hotel 5 nights", "Ask the hotel", "Food"];
  assertEquals(lineMatches(lines, "n1", marks), [undefined, "current", "match", undefined]);
  const other = findMarksOf({ query: "hotel", matches: [{ id: "n1" }, { id: "n2" }], current: 1 });
  assertEquals(lineMatches(lines, "n1", other), [undefined, "match", "match", undefined]);
});

Deno.test("line matches: a block the find did not match marks nothing", () => {
  const marks = findMarksOf({ query: "hotel", matches: [{ id: "n2" }], current: 0 });
  assertEquals(lineMatches(["hotel"], "n1", marks), [undefined]);
  assertEquals(lineMatches(["hotel"], "n1", null), [undefined]);
  assertEquals(lineMatches([], "n1", marks), []);
});

Deno.test("line matches: hostile queries are plain text, never a pattern or a key", () => {
  const script = findMarksOf({ query: "<script>", matches: [{ id: "n1" }], current: null });
  assertEquals(lineMatches(["a <script> b", "script"], "n1", script), ["match", undefined]);
  const pattern = findMarksOf({ query: ".*", matches: [{ id: "n1" }], current: null });
  assertEquals(lineMatches(["anything", "x .* y"], "n1", pattern), [undefined, "match"]);
  // A Cyrillic а is not a Latin a.
  const lookAlike = findMarksOf({ query: "аpple", matches: [{ id: "n1" }], current: null });
  assertEquals(lineMatches(["apple"], "n1", lookAlike), [undefined]);
  expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const marks = findMarksOf({ query: word, matches: [{ id: word }], current: 0 });
      assertEquals(lineMatches([word], word, marks), ["current"]);
    }
  });
});

Deno.test("changed rows: new and edited lines, not moved ones, nothing on the first draw", () => {
  assertEquals([...changedRows([], prose("a", "b"))], []);
  assertEquals([...changedRows(prose("a", "b"), prose("a", "b"))], []);
  assertEquals([...changedRows(prose("a", "b"), prose("new", "a", "b"))], [0]);
  assertEquals([...changedRows(prose("a", "b"), prose("a", "c"))], [1]);
  // A line written twice counts twice.
  assertEquals([...changedRows(prose("a"), prose("a", "a"))], [1]);
  // A line taken away changes no row that is left.
  assertEquals([...changedRows(prose("a", "b", "c"), prose("a", "c"))], []);
});

Deno.test("changed rows: an answer that only came is no change", () => {
  const before = noteRows("hotel 5 * 80", []).rows;
  const after = noteRows("hotel 5 * 80", [{ line: 0, text: "400", error: false }]).rows;
  assertEquals([...changedRows(before, after)], []);
  expectPrototypeUntouched(() => {
    assertEquals([...changedRows(prose(...PROTOTYPE_WORDS), prose(...PROTOTYPE_WORDS))], []);
  });
});

Deno.test("the card marks the lines a find matched, prose, headings and sums alike", () => {
  const block = note("# Hotel\nhotel = 5 * 80\nBook the hotel\nFlights");
  const marks = findMarksOf({ query: "hotel", matches: [{ id: "n1" }], current: 0 });
  const html = drawn(block, marks);
  assertEquals(html.split('data-matched="current"').length - 1, 1);
  assertEquals(html.split('data-matched="match"').length - 1, 2);
  assert(!drawn(block, null).includes("data-matched="), "no find marks nothing");
});

Deno.test("the card draws a result in its swapping slot, and headings in the body face", () => {
  const html = renderToStaticMarkup(
    <NoteCard
      block={note("# Plan\nhotel = 5 * 80")}
      results={[{ line: 1, text: "400", error: false }]}
    />,
  );
  assertStringIncludes(html, 'data-slot="swapped-result">400<');
  // A level 1 heading is the sans face at the title size, never the mono face (#1875, #1742).
  assert(/nui-note-heading[^"]*text-title/.test(html), "the heading is set in the sans face");
  assert(!/nui-note-heading[^"]*text-mono/.test(html), "and not in the mono face");
});

Deno.test("line look in the editor: the same rule as the card and the canvas", () => {
  assertEquals(lineLook("Pay $ later", false), "expression", "a currency sign reads as a sum");
  assertEquals(lineLook("- Pack the passport", false), "prose", "a list marker is no operator");
  assertEquals(lineLook("1. Pack", false), "prose", "a list number is no sum");
  assertEquals(lineLook("1. 2 + 2", false), "expression");
});

Deno.test("the peek grows from its header, and only fades when motion is reduced", () => {
  const peek = motion("peek.enter");
  assertEquals(peek.keyframes[0], { opacity: 0, transform: "scale(0.96)" });
  assertEquals(peek.reduced.keyframes, [{ opacity: 0 }, { opacity: 1 }]);
  assert(motion("content.swap").reduced.duration === 0, "a result swaps at once when reduced");
});
