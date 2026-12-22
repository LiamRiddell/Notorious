/**
 * @module
 * Tests for a text block's layout (#171, ADR-0079): auto width grows with the longest line and
 * wraps only at a line break, fixed width wraps between words and inside a word too long for a
 * line without splitting a character, and the box is the lines'. Hostile input lays out nothing
 * or is cut, never thrown: a type size of 0, a fixed width that is no number, a million
 * characters, right-to-left text and look-alike characters.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, NUMERIC_EDGES, TEXT_EDGES } from "#test-kit";
import {
  averageMeasure,
  layoutText,
  TEXT_INSET,
  TEXT_LEADING,
  textDirection,
  TextLines,
} from "../src/textLayout.ts";

/**
 * A measure where every code unit is 10 board units wide, so widths are easy to read.
 */
const TEN = (_text: string, start: number, end: number) => (end - start) * 10;

/**
 * The lines of a layout as text, each cut from the text it laid out.
 */
function linesOf(text: string, width: number): string[] {
  const layout = layoutText(text, { fontSize: 20, widthMode: "fixed", width, measure: TEN });
  assert(layout !== null);
  return layout.lines.map((line) => text.slice(line.start, line.end));
}

Deno.test("text layout: auto width is the longest line, wrapping only at a line break", () => {
  const layout = layoutText("one\nthree\n", {
    fontSize: 20,
    widthMode: "auto",
    width: 0,
    measure: TEN,
  });
  assert(layout !== null);
  assertEquals(layout.lines.length, 3, "a trailing line break is an empty last line");
  assertEquals(layout.w, 50 + TEXT_INSET.x * 2);
  assertEquals(layout.h, 3 * 20 * TEXT_LEADING + TEXT_INSET.y * 2);
  assertEquals(layout.cut, false);
  // Thirty characters on one line widen the box and never wrap.
  const long = layoutText("x".repeat(30), { fontSize: 20, widthMode: "auto", width: 40 });
  assertEquals(long?.lines.length, 1);
  assert((long?.w ?? 0) > 40, "the box grows past the width it had");
});

Deno.test("text layout: empty text is one empty line, at either width mode", () => {
  for (const widthMode of ["auto", "fixed"] as const) {
    const layout = layoutText("", { fontSize: 24, widthMode, width: 120, measure: TEN });
    assertEquals(layout?.lines, [{ start: 0, end: 0 }], widthMode);
    assertEquals(layout?.h, 24 * TEXT_LEADING + TEXT_INSET.y * 2);
  }
  assertEquals(layoutText("", { fontSize: 24, widthMode: "auto", width: 0 })?.w, TEXT_INSET.x * 2);
});

Deno.test("text layout: fixed width wraps between words, keeping trailing spaces on the line", () => {
  // 100 wide less 16 of inset leaves 84: eight characters a line.
  assertEquals(linesOf("aaa bbb ccc ddd", 100), ["aaa bbb ", "ccc ddd"]);
  assertEquals(linesOf("one\n\ntwo", 100), ["one", "", "two"], "a blank line is kept");
  assertEquals(linesOf("a\r\nb", 100), ["a", "b"], "a Windows line break is one break");
});

Deno.test("text layout: one very long word breaks across lines and never overflows", () => {
  const lines = linesOf("x".repeat(30), 100);
  assertEquals(lines, ["xxxxxxxx", "xxxxxxxx", "xxxxxxxx", "xxxxxx"]);
  // A room narrower than one character still takes one a line, rather than looping.
  assertEquals(linesOf("abc", 10), ["a", "b", "c"]);
});

Deno.test("text layout: a character outside the basic plane is never split", () => {
  // Each emoji is two code units; a line of 8 units would end inside the fourth.
  const text = "\u{1F600}".repeat(6);
  for (const line of linesOf(text, 86)) {
    assertEquals([...line].join(""), line);
    assert(!/[\uD800-\uDBFF]$/.test(line), JSON.stringify(line));
  }
});

Deno.test("text layout: a type size or fixed width that is no number lays out nothing", () => {
  for (const fontSize of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(layoutText("a", { fontSize, widthMode: "auto", width: 100 }), null, `${fontSize}`);
  }
  for (const width of [Number.NaN, 0, -5, Number.NEGATIVE_INFINITY]) {
    assertEquals(layoutText("a", { fontSize: 24, widthMode: "fixed", width }), null, `${width}`);
  }
  // Auto width does not read the width at all.
  assert(layoutText("a", { fontSize: 24, widthMode: "auto", width: Number.NaN }) !== null);
});

Deno.test("text layout: a million characters lay out within the keystroke budget", () => {
  const text = "word ".repeat(200_000);
  const started = performance.now();
  const layout = layoutText(text, { fontSize: 24, widthMode: "fixed", width: 400 });
  const elapsed = performance.now() - started;
  assert(layout !== null);
  assert(layout.lines.length > 1_000);
  assertFasterThan(elapsed, 1_000, `${elapsed} ms`);
  // Asking for the lines that fit stops there, and says the text was cut.
  const fitting = layoutText(text, { fontSize: 24, widthMode: "fixed", width: 400, maxLines: 5 });
  assertEquals(fitting?.lines.length, 5);
  assertEquals(fitting?.cut, true);
  const lines = layoutText("a\nb\nc", { fontSize: 24, widthMode: "auto", width: 0, maxLines: 2 });
  assertEquals([lines?.lines.length, lines?.cut], [2, true]);
});

Deno.test("text layout: right-to-left text lays out as any other and says its direction", () => {
  const hebrew = "שלום עולם";
  const layout = layoutText(hebrew, { fontSize: 20, widthMode: "fixed", width: 70, measure: TEN });
  assertEquals(layout?.lines.length, 2);
  assertEquals(textDirection(hebrew), "rtl");
  assertEquals(textDirection("مرحبا"), "rtl");
  assertEquals(textDirection("123 hello שלום"), "ltr", "the first letter decides");
  assertEquals(textDirection(""), "ltr");
  assertEquals(textDirection("‮evil"), "ltr", "a direction mark is no letter");
});

Deno.test("text layout: hostile text lays out without throwing", () => {
  for (const text of TEXT_EDGES) {
    for (const widthMode of ["auto", "fixed"] as const) {
      const layout = layoutText(text, { fontSize: 24, widthMode, width: 200 });
      assert(layout !== null && layout.lines.length >= 1, JSON.stringify(text));
      assert(Number.isFinite(layout.w) && Number.isFinite(layout.h));
    }
  }
  for (const value of NUMERIC_EDGES) {
    const layout = layoutText("a b", { fontSize: 24, widthMode: "fixed", width: value });
    assertEquals(layout === null, !(Number.isFinite(value) && value > 0), String(value));
  }
});

Deno.test("text layout: the lines the sprite builds are cut from the text one at a time", () => {
  const text = "first line   \nsecond";
  const layout = layoutText(text, { fontSize: 24, widthMode: "auto", width: 0 });
  assert(layout !== null);
  const lines = new TextLines(text, layout);
  assertEquals(lines.count, 2);
  // Each line says where it starts in the text, which its marks and list are read from (#170).
  assertEquals(lines.line(0), {
    text: "first line",
    result: undefined,
    from: 0,
    direction: "ltr",
  });
  assertEquals(lines.line(1)?.text, "second");
  assertEquals(lines.line(1)?.from, 14);
  assertEquals(lines.line(2), undefined);
  assertEquals(lines.line(-1), undefined);
  // The average measure grows with the type size.
  assertEquals(averageMeasure(10)("abcd", 0, 4) * 2, averageMeasure(20)("abcd", 0, 4));
  assertEquals(averageMeasure(10)("abcd", 3, 1), 0, "a range backwards is empty");
});

Deno.test("text layout: Chinese, Japanese and Korean break between any two characters", () => {
  // Five characters of 10 in a room of 30 (46 less the inset): three, then two, none broken.
  const layout = layoutText("今天开会了", {
    fontSize: 20,
    widthMode: "fixed",
    width: 46,
    measure: TEN,
  });
  assert(layout !== null);
  assertEquals(layout.lines.map((line) => line.end - line.start), [3, 2]);
  assertEquals(layout.broken, false, "a break between ideographs is no broken word");
});

Deno.test("text layout: a word broken inside it is said so; an inset and leading of its own", () => {
  const broken = layoutText("abcdefgh", {
    fontSize: 20,
    widthMode: "fixed",
    width: 46,
    measure: TEN,
  });
  assertEquals(broken?.broken, true);
  const whole = layoutText("abc de", { fontSize: 20, widthMode: "fixed", width: 46, measure: TEN });
  assertEquals(whole?.broken, false);
  const own = layoutText("abc", {
    fontSize: 20,
    widthMode: "fixed",
    width: 30,
    measure: TEN,
    inset: { x: 0, y: 0 },
    leading: 2,
  });
  assertEquals([own?.lines.length, own?.lineHeight, own?.h], [1, 40, 40]);
  for (const leading of [0, -1, NaN, Infinity]) {
    const fallback = layoutText("abc", { fontSize: 20, widthMode: "fixed", width: 30, leading });
    assertEquals(fallback?.lineHeight, 20 * TEXT_LEADING, `a leading of ${leading} reads as 1.4`);
  }
});
