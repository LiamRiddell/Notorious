/**
 * @module
 * A note colored by Solve's own token categories while it is edited (ADR-0162, `solveTokens.ts`
 * and the asking in `noteEditing.ts`): the kit's color for each of Solve's categories, Solve's
 * parts winning over the kit's tokenizer with the kit's comments and labels kept, the book of
 * parts by line text, the lines on screen still to ask about, and an answer kept. Boundary: no
 * parts, an empty line, the most lines asked at once, the longest line, a full book. Hostile:
 * prototype words as categories and texts, parts out of order, past the line or overlapping,
 * look-alike and markup text, the longest line in its most parts inside a keystroke's budget.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { type ColorSpan, kitSpans } from "@notorious/app/plugin";
import type { ScreenLine } from "@notorious/app/noteEditor";
import {
  keepParts,
  kitColor,
  lineColors,
  MAX_BOOK_LINES,
  solveSpans,
  TokenBook,
  type TokenSpan,
} from "../src/solveTokens.ts";
import { solveLines, unasked } from "../src/noteEditing.ts";

/**
 * The parts of `text` named by their text and color, as `km:unit`.
 */
function named(text: string, spans: readonly ColorSpan[]): string[] {
  return spans.map((span) => `${text.slice(span.from, span.to)}:${span.color}`);
}

/**
 * The lines of `text` as an editor holds them on screen.
 */
function screen(text: string): ScreenLine[] {
  let from = 0;
  return text.split("\n").map((line, index) => {
    const screenLine = { from, text: line, number: index + 1 };
    from += line.length + 1;
    return screenLine;
  });
}

/**
 * Solve's parts of `3 km to miles`, as the worker answers them.
 */
const MILES: readonly TokenSpan[] = [
  { from: 0, to: 1, category: "number" },
  { from: 2, to: 4, category: "unit" },
  { from: 5, to: 7, category: "keyword" },
  { from: 8, to: 13, category: "unit" },
];

Deno.test("solve colors: each of Solve's categories has the kit's color, or none", () => {
  assertEquals(kitColor("unit"), "unit");
  assertEquals(kitColor("function"), "function");
  assertEquals(kitColor("comparison"), "operator");
  assertEquals(kitColor("bitwise"), "operator");
  assertEquals(kitColor("punctuation"), "operator");
  assertEquals(kitColor("datetime"), "number");
  assertEquals(kitColor("color"), "number");
  assertEquals(kitColor("colors"), null);
  // A category a package adds that the kit has no color for is left uncolored.
  assertEquals(kitColor("currency-symbol"), null);
  assertEquals(kitColor(""), null);
  assertEquals(kitColor("UNIT"), null);
});

Deno.test("solve colors: the kit's tokenizer's parts spell the line back where they lie", () => {
  const text = "x = 5 // the count";
  const spans = kitSpans(text);
  assertEquals(named(text, spans), [
    "x:variable",
    "=:operator",
    "5:number",
    "// the count:comment",
  ]);
  assertEquals(kitSpans(""), []);
  assertEquals(kitSpans("   "), []);
});

Deno.test("solve colors: Solve's parts win over the kit's, which keeps comments and labels", () => {
  const text = "3 km to miles";
  // The kit reads `miles` as a name; Solve reads it as a unit.
  assert(named(text, kitSpans(text)).includes("miles:variable"));
  assertEquals(named(text, lineColors(text, MILES)), [
    "3:number",
    "km:unit",
    "to:keyword",
    "miles:unit",
  ]);
  // Solve leaves a label and a comment out of its parts; they keep the kit's colors, in order.
  const labeled = "Total: 5 kg // in all";
  const parts = [{ from: 7, to: 8, category: "number" }, { from: 9, to: 11, category: "unit" }];
  assertEquals(named(labeled, lineColors(labeled, parts)), [
    "Total::label",
    "5:number",
    "kg:unit",
    "// in all:comment",
  ]);
});

Deno.test("solve colors: boundary: no parts yet, or none, keep the kit's colors", () => {
  const text = "1 +";
  assertEquals(lineColors(text, undefined), kitSpans(text));
  assertEquals(lineColors(text, []), kitSpans(text), "a line half typed keeps its colors");
  assertEquals(lineColors("", undefined), []);
  // A part of a category the kit cannot color leaves the line to the kit.
  assertEquals(lineColors(text, [{ from: 0, to: 1, category: "quaternion" }]), kitSpans(text));
});

Deno.test("solve colors: hostile: parts out of order, empty, overlapping or past the line are dropped", () => {
  const spans = solveSpans([
    { from: 0, to: 1, category: "number" },
    { from: 0, to: 2, category: "unit" },
    { from: 3, to: 3, category: "unit" },
    { from: 5, to: 4, category: "unit" },
    { from: 2, to: 4, category: "unit" },
    { from: 8, to: 99, category: "unit" },
    { from: -2, to: 0, category: "number" },
  ], 13);
  assertEquals(spans, [{ from: 0, to: 1, color: "number" }, { from: 2, to: 4, color: "unit" }]);
  // A comment overlapping a part of Solve's is not drawn over it.
  const text = "5 // x";
  const overlapping = [{ from: 0, to: 4, category: "number" }];
  assertEquals(named(text, lineColors(text, overlapping)), ["5 //:number"]);
});

Deno.test("solve colors: hostile: prototype words as categories color nothing and leave the prototype", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(kitColor(word), null, word);
      assertEquals(solveSpans([{ from: 0, to: 1, category: word }], 1), []);
      const book = new TokenBook();
      book.set(word, MILES);
      assertEquals(book.get(word), MILES);
      assertEquals(new TokenBook().get(word), undefined, `${word} not read from the prototype`);
    }
  });
});

Deno.test("solve colors: hostile: odd text is colored inside its line and as text", () => {
  for (const text of [...TEXT_EDGES, "<img src=x onerror=alert(1)> + 1", "1​2 km", "٣ km"]) {
    for (const span of lineColors(text, MILES)) {
      assert(span.from >= 0 && span.to <= text.length && span.from < span.to, JSON.stringify(text));
    }
  }
});

Deno.test("solve colors: hostile: the longest line asked about, in its most parts, inside a keystroke", () => {
  // The core answers at most 1,000 parts for a line of at most 2,000 characters.
  const text = "1+".repeat(1_000);
  const parts = Array.from({ length: 1_000 }, (_, index) => ({
    from: index * 2,
    to: index * 2 + 1,
    category: "number",
  }));
  const started = performance.now();
  const spans = lineColors(text, parts);
  const took = performance.now() - started;
  assertEquals(spans.length, 1_000);
  assertFasterThan(took, 16, `coloring took ${took} ms`);
});

Deno.test("token book: keeps parts by text, refreshes a text set again, and lets the oldest go", () => {
  const book = new TokenBook();
  assertEquals(book.get("3 km to miles"), undefined);
  book.set("3 km to miles", MILES);
  assertEquals(book.get("3 km to miles"), MILES);
  for (let line = 0; line < MAX_BOOK_LINES; line++) {
    book.set(`${line}`, []);
    // The first text is kept: set again, it is the newest.
    if (line === 10) book.set("3 km to miles", MILES);
  }
  assertEquals(book.size, MAX_BOOK_LINES);
  assertEquals(book.get("3 km to miles"), MILES, "set again, it was kept");
  assertEquals(book.get("0"), undefined, "boundary: past the limit the oldest goes");
});

Deno.test("token book: a new answer lets go of the lines that hang on the note's names", () => {
  const book = new TokenBook();
  book.set("flights", [{ from: 0, to: 7, category: "variable" }]);
  book.set("hello there", []);
  book.set("km", [{ from: 0, to: 2, category: "unit" }]);
  book.set("3 km to miles", MILES);
  book.forgetNamed();
  assertEquals(book.get("flights"), undefined, "a lone name, colored only while it is defined");
  assertEquals(book.get("hello there"), undefined, "no parts, asked about again");
  assertEquals(book.get("km"), [{ from: 0, to: 2, category: "unit" }]);
  assertEquals(book.get("3 km to miles"), MILES);
});

Deno.test("solve colors: the lines on screen asked about are the expressions not yet asked", () => {
  const text = "# Trip\n3 km to miles\nhotel and flights\n2 * 3\n3 km to miles\nx = 5";
  const book = new TokenBook();
  book.set("x = 5", []);
  const asking = new Set(["2 * 3"]);
  // The note was last worked out with other text, so every line was typed since (#3938).
  const lines = solveLines("", []);
  // The heading and prose are not asked about, nor a text known or being asked about.
  assertEquals(unasked(screen(text), lines, book, asking), [
    { line: 1, text: "3 km to miles" },
    { line: 4, text: "3 km to miles" },
  ]);
  // A line Solve answered is an expression though it holds no digit.
  const answered = solveLines("flights", [{ line: 0, text: "2", error: false }]);
  assertEquals(unasked(screen("flights"), answered, book, new Set()), [{
    line: 0,
    text: "flights",
  }]);
});

Deno.test("solve colors: boundary: at most 200 lines asked at once, none past 2,000 characters", () => {
  const many = Array.from({ length: 500 }, (_, line) => `${line} km`).join("\n");
  const asked = unasked(screen(many), solveLines("", []), new TokenBook(), new Set());
  assertEquals(asked.length, 200);
  assertEquals(asked[199], { line: 199, text: "199 km" });
  const longest = `1+${"1".repeat(1_998)}`;
  const tooLong = `${longest}1`;
  const text = `${longest}\n${tooLong}`;
  const lines = unasked(screen(text), solveLines("", []), new TokenBook(), new Set());
  assertEquals(lines.map((line) => line.line), [0]);
  assertEquals(unasked(screen(""), solveLines("", []), new TokenBook(), new Set()), []);
});

Deno.test("solve colors: an answer is kept by text, and a line it left out keeps the kit's colors", () => {
  const book = new TokenBook();
  const wanted = [{ line: 2, text: "3 km to miles" }, { line: 5, text: "1 +" }];
  keepParts(book, wanted, {
    lines: [{ line: 2, tokens: MILES }, { line: 9, tokens: MILES }],
  });
  assertEquals(book.get("3 km to miles"), MILES);
  assertEquals(book.get("1 +"), [], "left out: no parts, so the kit's colors");
  assertEquals(book.size, 2, "a line not asked about is not kept");
  // A failed question keeps every line it asked about with no parts.
  keepParts(book, [{ line: 0, text: "2 * 3" }], { lines: [] });
  assertEquals(book.get("2 * 3"), []);
});

Deno.test("solve tokens: a line's colors are worked out once while its parts are the same ones (#1502)", () => {
  const book = new TokenBook();
  const text = "flights = 2 * 640 GBP";
  const first = book.colorsOf(text);
  assertEquals(first, lineColors(text, undefined), "the kit's colors until Solve's parts arrive");
  // The same list comes back, not one worked out again: the kit's tokenizer is the cost.
  assert(book.colorsOf(text) === first);
  // Solve's parts arriving change the colors, which are worked out again once.
  const parts: TokenSpan[] = [
    { from: 0, to: 7, category: "variable" },
    { from: 10, to: 11, category: "number" },
  ];
  book.set(text, parts);
  const solved = book.colorsOf(text);
  assertEquals(solved, lineColors(text, parts));
  assert(solved !== first);
  assert(book.colorsOf(text) === solved);
  // Parts forgotten (a name the note defines may have changed) give the kit's colors again.
  book.set("x", [{ from: 0, to: 1, category: "variable" }]);
  book.forgetNamed();
  assertEquals(book.colorsOf("x"), lineColors("x", undefined));
});

Deno.test("solve tokens: the colors kept are bounded, and hostile texts are colored as they always were", async () => {
  const book = new TokenBook();
  for (let line = 0; line < MAX_BOOK_LINES + 50; line++) book.colorsOf(`${line} + 1`);
  // Past the bound the oldest is let go and worked out again, to the same colors.
  assertEquals(book.colorsOf("0 + 1"), lineColors("0 + 1", undefined));
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
      assertEquals(book.colorsOf(word), lineColors(word, undefined), word);
    }
  });
});

Deno.test("solve colors: a line Solve worked out with no result is prose, so it is never asked about (#3938)", () => {
  const text = 'Public alpha, version 0.35.3\n12 * 4\n"quoted" 5\n12 *';
  const book = new TokenBook();
  // Worked out as it reads now, and only the first line has a result: the rest is prose, except
  // the line that stops short, which is a sum being typed.
  const settled = solveLines(text, [{ line: 1, text: "48", error: false }]);
  assertEquals(unasked(screen(text), settled, book, new Set()), [
    { line: 1, text: "12 * 4" },
    { line: 3, text: "12 *" },
  ]);
  // Typed since the last answer: every line that holds a digit or an operator may be a sum.
  const typed = solveLines("", []);
  assertEquals(unasked(screen(text), typed, book, new Set()).map((line) => line.line), [
    0,
    1,
    2,
    3,
  ]);
});
