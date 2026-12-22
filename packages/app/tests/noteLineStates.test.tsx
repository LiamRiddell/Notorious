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
import {
  CHANGED_LINE_MS,
  ChangedLines,
  changedRows,
  OWN_TEXT_MS,
} from "../src/blocks/note/noteLineStates.tsx";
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

/**
 * A card's changed lines on a clock the test moves: what was shown, and the time.
 */
function watched(): { lines: ChangedLines; shown: number[][]; pass: (ms: number) => void } {
  let time = 0;
  let timers: { at: number; run: () => void }[] = [];
  const shown: number[][] = [];
  const lines = new ChangedLines((changed) => shown.push([...changed]), {
    now: () => time,
    schedule: (run, delayMs) => {
      const timer = { at: time + delayMs, run };
      timers.push(timer);
      return () => void (timers = timers.filter((each) => each !== timer));
    },
  });
  const pass = (ms: number) => {
    time += ms;
    const due = timers.filter((each) => each.at <= time);
    timers = timers.filter((each) => each.at > time);
    for (const each of due) each.run();
  };
  return { lines, shown, pass };
}

Deno.test("changed lines: an answer that comes never leaves the fill on for good", () => {
  const { lines, shown, pass } = watched();
  lines.read(prose("rent"));
  pass(OWN_TEXT_MS);
  lines.read(noteRows("rent\nrent * 12", []).rows);
  assertEquals(shown, [[1]]);
  pass(100);
  // The same lines with the answer in: the rows are new objects, the time runs on.
  lines.read(noteRows("rent\nrent * 12", [{ line: 1, text: "9,600", error: false }]).rows);
  assertEquals(shown, [[1]]);
  pass(CHANGED_LINE_MS);
  assertEquals(shown, [[1], []]);
});

Deno.test("changed lines: the last words typed reach the card as the editor closes, and are no change", () => {
  const { lines, shown, pass } = watched();
  lines.read(prose("First"));
  pass(200);
  lines.read(prose("First", "rent = 800", "rent * 12"));
  pass(CHANGED_LINE_MS * 2);
  assertEquals(shown, []);
  // Someone else's line after that is one.
  lines.read(prose("First", "rent = 800", "rent * 12", "from an agent"));
  assertEquals(shown, [[3]]);
});

Deno.test("changed lines: a change within the time starts it again, one that moves lines takes it off", () => {
  const { lines, shown, pass } = watched();
  lines.read(prose("a", "b"));
  pass(OWN_TEXT_MS);
  lines.read(prose("a", "b", "c"));
  pass(CHANGED_LINE_MS - 1);
  lines.read(prose("a", "b", "c", "d"));
  pass(CHANGED_LINE_MS - 1);
  assertEquals(shown, [[2], [], [3]]);
  // A line taken away moves the others, so no mark may stay on a line that did not change.
  lines.read(prose("b", "c", "d"));
  assertEquals(shown.at(-1), []);
  lines.read(prose("b", "c", "d", "e"));
  lines.stop();
  pass(CHANGED_LINE_MS * 2);
  assertEquals(shown.at(-1), [3], "a card that went tells nothing more");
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

Deno.test("line look in the editor: the same rule as the card and the canvas (#3938)", () => {
  // A line Solve has worked out is a sum only with a result, as the card and the canvas draw it.
  assertEquals(lineLook("Pay $ later", false), "prose", "a currency sign alone is no sum");
  assertEquals(lineLook("Public alpha, version 0.35.3", false), "prose");
  assertEquals(lineLook('Say "hello" 3 times', false), "prose");
  assertEquals(lineLook("1. 2 + 2", true), "expression", "a line Solve answered");
  assertEquals(lineLook("# 2 + 2", true), "heading");
});

Deno.test("line look in the editor: a line typed since Solve answered keeps the look of a sum", () => {
  // Not settled: most likely a sum being typed, so its face does not change as it is typed.
  assertEquals(
    lineLook("Pay $ later", false, false),
    "expression",
    "a currency sign reads as a sum",
  );
  assertEquals(lineLook("12 * 4", false, false), "expression");
  assertEquals(
    lineLook("- Pack the passport", false, false),
    "prose",
    "a list marker is no operator",
  );
  assertEquals(lineLook("1. Pack", false, false), "prose", "a list number is no sum");
  assertEquals(lineLook("1. 2 + 2", false, false), "expression");
  assertEquals(lineLook("We land early", false, false), "prose");
  // Settled with no result: prose, unless it stops short as a sum being typed does.
  assertEquals(lineLook("12 *", false, true), "expression");
  assertEquals(lineLook("price =", false, true), "expression");
  assertEquals(lineLook("sqrt(2", false, true), "expression");
  assertEquals(lineLook("It was 100%", false, true), "prose", "a percent sign ends a sum");
  assertEquals(lineLook("Pros: fast, small, 3 of them", false, true), "prose");
});

Deno.test("the peek grows from its header, and only fades when motion is reduced", () => {
  const peek = motion("peek.enter");
  assertEquals(peek.keyframes[0], { opacity: 0, transform: "scale(0.96)" });
  assertEquals(peek.reduced.keyframes, [{ opacity: 0 }, { opacity: 1 }]);
  assert(motion("content.swap").reduced.duration === 0, "a result swaps at once when reduced");
});
