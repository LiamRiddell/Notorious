/**
 * @module
 * A note's expression lines colored by the kit's own tokenizer (`kitColors.ts`), whether Solve is
 * on or off: the pieces a line is cut into spell it back exactly, and the colors an editor keeps by
 * line text are worked out once. Boundary: an empty line, no spans, a full book. Hostile: spans out
 * of order, empty or past the line, markup, look-alike and prototype words as text.
 */
import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { KitColors, kitSpans, linePieces, MAX_KIT_LINES } from "../src/blocks/note/kitColors.ts";

Deno.test("line pieces: a line spelled back exactly, colored where its spans lie", () => {
  const text = "3 km to miles // far";
  const spans = [
    { from: 0, to: 1, color: "number" },
    { from: 2, to: 4, color: "unit" },
    { from: 5, to: 7, color: "keyword" },
    { from: 8, to: 13, color: "unit" },
    { from: 14, to: 20, color: "comment" },
  ];
  const pieces = linePieces(text, spans);
  assertEquals(pieces.map((piece) => piece.text).join(""), text);
  assertEquals(pieces.filter((piece) => piece.color !== null).map((piece) => piece.color), [
    "number",
    "unit",
    "keyword",
    "unit",
    "comment",
  ]);
  assertEquals(linePieces("", []), []);
  assertEquals(linePieces("plain", []), [{ text: "plain", color: null }]);
});

Deno.test("line pieces: hostile: spans out of order, empty or past the line are dropped", () => {
  const spans = [
    { from: 2, to: 4, color: "unit" },
    { from: 0, to: 1, color: "number" },
    { from: 5, to: 5, color: "unit" },
    { from: 6, to: 99, color: "unit" },
  ];
  assertEquals(linePieces("3 km x", spans), [
    { text: "3 ", color: null },
    { text: "km", color: "unit" },
    { text: " x", color: null },
  ]);
  for (const text of [...TEXT_EDGES, "<script>alert(1)</script> + 1", "1​2 km", "‮3 km"]) {
    const pieces = linePieces(text, kitSpans(text));
    assertEquals(pieces.map((piece) => piece.text).join(""), text, JSON.stringify(text));
  }
});

Deno.test("kit colors: a line's colors are worked out once and are the kit tokenizer's", () => {
  const colors = new KitColors();
  const text = "flights = 2 * 640 GBP // return";
  const first = colors.colorsOf(text);
  assertEquals(first, kitSpans(text));
  assertStrictEquals(colors.colorsOf(text), first, "the same spans, not worked out again");
  assertEquals(colors.colorsOf(""), []);
  assertEquals(colors.size, 2);
});

Deno.test("kit colors: boundary: past the most lines kept, the oldest goes", () => {
  const colors = new KitColors();
  const first = colors.colorsOf("0 km");
  for (let line = 1; line <= MAX_KIT_LINES; line++) colors.colorsOf(`${line} km`);
  assertEquals(colors.size, MAX_KIT_LINES);
  assert(colors.colorsOf("0 km") !== first, "the oldest was let go and is worked out again");
});

Deno.test("kit colors: hostile: prototype words and odd text are colored as text", async () => {
  await expectPrototypeUntouched(() => {
    const colors = new KitColors();
    for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
      for (const span of colors.colorsOf(word)) {
        assert(span.from >= 0 && span.to <= word.length && span.from < span.to, word);
      }
    }
  });
});
