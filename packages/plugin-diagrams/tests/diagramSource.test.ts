/**
 * @module
 * How a Mermaid source reads in its editor (#1412): the parts each line is colored by
 * (sourceTokens.ts), where a problem Mermaid named is marked in the source as it is now
 * (problemPlace.ts), the words that say it (problemWords.ts) and the editor's room
 * (editorLayout.ts, #1540). Hostile: script-shaped and prototype-shaped text is only text, a line
 * far too long is left plain, a place past the source's end or a column inside a character of two
 * units is held to the source, and a size that is no size takes the least room.
 */
import "#plugin-words";
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { Text } from "@notorious/app/fieldEditor";
import { PROTOTYPE_WORDS } from "#test-kit";
import { MAX_COLORED_LINE, sourceTokens } from "../src/sourceTokens.ts";
import { problemSpan } from "../src/problemPlace.ts";
import { problemWords } from "../src/problemWords.ts";
import { editorLayout, MIN_EDITOR, SOURCE_SIZE, sourceSizeOnBoard } from "../src/editorLayout.ts";

/**
 * The parts of `line` as `[text, kind]` pairs.
 */
function parts(line: string): [string, string][] {
  return sourceTokens(line).map((token) => [line.slice(token.from, token.to), token.kind]);
}

Deno.test("mermaid source: keywords, arrows, labels, comments and directives are colored", () => {
  assertEquals(parts("flowchart LR"), [["flowchart", "keyword"]]);
  assertEquals(parts('  a["Start here"] --> b{Ready?}'), [
    ['"Start here"', "string"],
    ["-->", "arrow"],
  ]);
  assertEquals(parts("  subgraph one"), [["subgraph", "keyword"]]);
  assertEquals(parts("  Alice->>Bob: Hello"), [["->>", "arrow"]]);
  assertEquals(parts("  a -.-> b ==> c --- d"), [["-.->", "arrow"], ["==>", "arrow"], [
    "---",
    "arrow",
  ]]);
  assertEquals(parts("  %% a note to self"), [["%% a note to self", "comment"]]);
  assertEquals(parts("%%{init: {'theme': 'dark'}}%%"), [[
    "%%{init: {'theme': 'dark'}}%%",
    "directive",
  ]]);
  // An arrow inside a label is part of the label.
  assertEquals(parts('  a["x --> y"]'), [['"x --> y"', "string"]]);
  // A word that only starts like a keyword is not one.
  assertEquals(parts("  ending --> b"), [["-->", "arrow"]]);
});

Deno.test("hostile: script, prototype words and enormous lines are only text", () => {
  assertEquals(parts("  a[<script>alert(1)</script>] --> b"), [["-->", "arrow"]]);
  for (const word of PROTOTYPE_WORDS) assertEquals(parts(word), []);
  assertEquals(sourceTokens(`a${"-->".repeat(MAX_COLORED_LINE)}`), []);
  assertEquals(sourceTokens(""), []);
  // Parts never overlap, whatever the line.
  const tokens = sourceTokens('graph "-->" --> "a"-->"b" -- x --x y');
  for (let at = 1; at < tokens.length; at++) {
    assertEquals((tokens[at]?.from ?? 0) >= (tokens[at - 1]?.to ?? 0), true);
  }
});

Deno.test("problem place: the line and the character at the column, in the source now", () => {
  const document = Text.of(["flowchart LR", "  a --> b", "  b -->"]);
  assertEquals(problemSpan(document, { line: 2, column: 5 }), {
    line: 2,
    lineStart: 13,
    mark: { from: 17, to: 18 },
  });
  // No column: the line alone. Past the line's end: the place after it, empty.
  assertEquals(problemSpan(document, { line: 3, column: null }), {
    line: 3,
    lineStart: 23,
    mark: null,
  });
  assertEquals(problemSpan(document, { line: 3, column: 40 })?.mark, { from: 30, to: 30 });
  assertEquals(problemSpan(document, { line: null, column: 3 }), null);
  // A column on the blank before a token marks the token; blanks to the line's end stay marked.
  assertEquals(problemSpan(document, { line: 3, column: 4 })?.mark, { from: 27, to: 28 });
  const trailing = Text.of(["graph TD", "  a   "]);
  assertEquals(problemSpan(trailing, { line: 2, column: 5 })?.mark, { from: 13, to: 14 });
});

Deno.test("hostile: places past the source, below 1, or inside a character of two units", () => {
  const document = Text.of(["graph TD", "  a[\u{1F600}] --> b"]);
  // A line past the end marks the last line.
  assertEquals(problemSpan(document, { line: 90, column: 1 })?.line, 2);
  for (const line of [0, -2, 1.5, Number.NaN]) {
    assertEquals(problemSpan(document, { line, column: 1 }), null);
  }
  assertEquals(problemSpan(document, { line: 1, column: 0 })?.mark, null);
  // The emoji is two units: marked whole.
  const emoji = problemSpan(document, { line: 2, column: 5 })?.mark;
  assertEquals(document.sliceString(emoji?.from ?? 0, emoji?.to ?? 0), "\u{1F600}");
  assertEquals(problemSpan(Text.of([""]), { line: 1, column: 3 })?.mark, { from: 0, to: 0 });
});

Deno.test("problem words: the line and column, the line alone, or Mermaid's words", () => {
  assertEquals(
    problemWords({ message: "Expecting 'NODE'", line: 3, column: 7 }),
    "Line 3, column 7: Expecting 'NODE'",
  );
  assertEquals(
    problemWords({ message: "Lexical error", line: 4, column: null }),
    "Line 4: Lexical error",
  );
  assertEquals(problemWords({ message: "Lexical error", line: 4 }), "Line 4: Lexical error");
  assertEquals(problemWords({ message: "No diagram", line: null, column: 2 }), "No diagram");
  assertEquals(
    problemWords({ message: "x", line: 12_345, column: 1_000 }),
    "Line 12,345, column 1,000: x",
  );
});

Deno.test("mermaid editor: laid out at least MIN_EDITOR, scaled into the diagram's bounds", () => {
  // A diagram in MIN_EDITOR's proportions, smaller: laid out at MIN_EDITOR, drawn at its size.
  assertEquals(editorLayout({ w: 320, h: 200 }), { ...MIN_EDITOR, scale: 0.5, sideBySide: true });
  // The new diagram's own size: its shorter side against MIN_EDITOR sets the scale.
  const fresh = editorLayout({ w: 480, h: 320 });
  assertEquals(fresh.scale, 0.75);
  assertEquals([fresh.w, fresh.w * fresh.scale], [640, 480]);
  assertAlmostEquals(fresh.h * fresh.scale, 320);
  // Tall: stacked, the drawing under the source.
  const tall = editorLayout({ w: 480, h: 900 });
  assertEquals([tall.w, tall.scale, tall.sideBySide], [640, 0.75, false]);
  assertAlmostEquals(tall.h * tall.scale, 900);
  // Large enough: its own size, at scale 1.
  assertEquals(editorLayout({ w: 2_000, h: 1_000 }), {
    w: 2_000,
    h: 1_000,
    scale: 1,
    sideBySide: true,
  });
  assertEquals(sourceSizeOnBoard({ w: 2_000, h: 1_000 }), SOURCE_SIZE);
  assertEquals(sourceSizeOnBoard({ w: 480, h: 320 }), SOURCE_SIZE * 0.75);
});

Deno.test("hostile: the least diagram, a sliver and sizes that are no size", () => {
  // The least diagram: laid out at least MIN_EDITOR both ways, drawn at 40 by 40.
  const least = editorLayout({ w: 40, h: 40 });
  assertEquals([least.w * least.scale, least.h * least.scale], [40, 40]);
  assert(least.w >= MIN_EDITOR.w && least.h >= MIN_EDITOR.h);
  // A sliver: still at least MIN_EDITOR both ways, never stretched out of its proportions.
  const sliver = editorLayout({ w: 4_000, h: 40 });
  assert(sliver.w >= MIN_EDITOR.w && sliver.h >= MIN_EDITOR.h);
  assertAlmostEquals(sliver.w / sliver.h, 100);
  // A size that is no size is the least room, at scale 1, never a division by zero.
  for (const side of [Number.NaN, -5, 0, Number.POSITIVE_INFINITY]) {
    assertEquals(editorLayout({ w: side, h: side }), { ...MIN_EDITOR, scale: 1, sideBySide: true });
    assertEquals(editorLayout({ w: 480, h: side }).scale, 1);
    assertEquals(sourceSizeOnBoard({ w: side, h: 320 }), SOURCE_SIZE);
  }
});
