/**
 * @module
 * The direction of a block's paragraphs (ADR-0311, #1057): the first strong character decides,
 * isolates are skipped, overrides and embeddings decide nothing, and hostile or huge text is
 * read in bounded time.
 */
import { assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { directionAt, directionFrom, paragraphStart } from "../blocks.ts";

/**
 * The direction of each line of a text, as the canvas finds them.
 */
function paragraphDirections(text: string): string[] {
  let at = 0;
  return text.split("\n").map((line) => {
    const found = directionAt(text, at);
    at += line.length + 1;
    return found;
  });
}

const HEBREW = "שלום";
const ARABIC = "مرحبا";

Deno.test("paragraph direction: the first strong letter decides", () => {
  assertEquals(directionFrom("hello"), "ltr");
  assertEquals(directionFrom(HEBREW), "rtl");
  assertEquals(directionFrom(ARABIC), "rtl");
  assertEquals(directionFrom(`123 ${HEBREW} hello`), "rtl", "digits and spaces are neutral");
  assertEquals(directionFrom(`hello ${HEBREW}`), "ltr");
  assertEquals(directionFrom("日本語"), "ltr");
});

Deno.test("paragraph direction: no letter yet reads left to right", () => {
  for (const text of ["", "   ", "123", "!?", "\u{1F600}", "\n"]) {
    assertEquals(directionFrom(text), "ltr");
  }
});

Deno.test("paragraph direction: each paragraph has its own", () => {
  const text = `hello\n${HEBREW}\n\n${ARABIC} hello\r\nworld ${HEBREW}`;
  assertEquals(paragraphDirections(text), ["ltr", "rtl", "ltr", "rtl", "ltr"]);
  assertEquals(paragraphDirections(""), ["ltr"]);
  assertEquals(paragraphDirections("a\n"), ["ltr", "ltr"]);
});

Deno.test("paragraph direction: a position takes its whole paragraph's direction", () => {
  const text = `${HEBREW} then some latin words\nlatin first ${HEBREW}`;
  assertEquals(directionAt(text, 12), "rtl", "a wrapped line of a right to left paragraph");
  assertEquals(directionAt(text, text.length), "ltr");
  assertEquals(paragraphStart(text, 0), 0);
  assertEquals(paragraphStart(text, text.indexOf("latin first") + 3), text.indexOf("latin first"));
  assertEquals(directionAt(text, -5), "rtl", "a negative offset is the start");
  assertEquals(directionAt(text, Number.NaN), "rtl", "NaN is the start");
  assertEquals(directionAt(text, 1e9), "ltr", "past the end is the end");
});

Deno.test("paragraph direction: marks give their direction, isolates are skipped", () => {
  assertEquals(directionFrom(`‏123 abc`), "rtl", "a right-to-left mark is strong");
  assertEquals(directionFrom(`‎${HEBREW}`), "ltr", "a left-to-right mark is strong");
  assertEquals(directionFrom(`؜1`), "rtl", "an Arabic letter mark is strong");
  assertEquals(directionFrom(`⁧${HEBREW}⁩ abc`), "ltr", "the isolate is skipped");
  assertEquals(directionFrom(`⁦abc⁩${HEBREW}`), "rtl");
  assertEquals(directionFrom(`⁨abc ${HEBREW}`), "ltr", "an unclosed isolate hides the rest");
  assertEquals(directionFrom(`⁩⁩${HEBREW}`), "rtl", "stray ends of isolates are ignored");
});

Deno.test("paragraph direction: overrides and embeddings decide nothing", () => {
  assertEquals(directionFrom(`‮${HEBREW}`), "rtl", "the letter decides, not the override");
  assertEquals(directionFrom(`‮abc ${HEBREW}`), "ltr", "an override does not turn a paragraph");
  assertEquals(directionFrom(`‫‭123`), "ltr");
  assertEquals(directionFrom(`‪abc‬`), "ltr");
});

Deno.test("paragraph direction: huge and hostile text is read in bounded time", () => {
  const neutral = " ".repeat(5_000_000) + HEBREW;
  const started = performance.now();
  assertEquals(directionFrom(neutral), "ltr", "past the scan limit it gives up");
  assertEquals(directionAt(neutral, 4_000_000), "ltr");
  assertEquals(paragraphDirections("a\n".repeat(100_000)).length, 100_001);
  assertEquals(directionFrom("⁧".repeat(100_000) + HEBREW), "ltr");
  assertFasterThan(performance.now() - started, 1_000, "the time limit");
  assertEquals(directionFrom("\uD800 broken pair"), "ltr", "a lone surrogate is no letter");
});

Deno.test("paragraph direction: prototype names are only text", () => {
  expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) assertEquals(directionFrom(word), "ltr");
  });
});
