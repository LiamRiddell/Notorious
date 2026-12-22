/**
 * @module
 * A note's Markdown line read (#1742): kinds, inline marks, and the hostile lines a note may hold.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  cardMarkdown,
  checkMarkAt,
  markdownPlainText,
  markdownRuns,
  MAX_MARKDOWN_LINE,
  parseMarkdownLine,
  readsAsExpression,
} from "../blocks.ts";

/**
 * The text of each run of `line`, with the marks it carries as letters: b, i, s, c, l.
 */
function shapeOf(line: string): string[] {
  return markdownRuns(line).map((run) =>
    `${run.text}|${run.bold ? "b" : ""}${run.italic ? "i" : ""}${run.strike ? "s" : ""}${
      run.code ? "c" : ""
    }${run.href === null ? "" : "l"}`
  );
}

Deno.test("markdown line: each kind of line", () => {
  assertEquals(parseMarkdownLine("").kind, "blank");
  assertEquals(parseMarkdownLine("   ").kind, "blank");
  assertEquals(parseMarkdownLine("# One").level, 1);
  assertEquals(parseMarkdownLine("## Two").level, 2);
  assertEquals(parseMarkdownLine("### Three").level, 3);
  assertEquals(parseMarkdownLine("###### Six").level, 3);
  assertEquals(markdownPlainText(parseMarkdownLine("## Two *words*")), "Two words");
  assertEquals(parseMarkdownLine("---").kind, "divider");
  assertEquals(parseMarkdownLine("***").kind, "divider");
  assertEquals(parseMarkdownLine("> a quote").kind, "quote");
  assertEquals(markdownPlainText(parseMarkdownLine("> a quote")), "a quote");
  assertEquals(parseMarkdownLine("- item").kind, "bullet");
  assertEquals(parseMarkdownLine("3. item").number, 3);
  assertEquals(parseMarkdownLine("  - nested").indent, 1);
  assertEquals(parseMarkdownLine("plain words").kind, "prose");
});

Deno.test("markdown line: a task item, open and checked, and where its mark is", () => {
  const open = parseMarkdownLine("- [ ] Book seats");
  assertEquals([open.kind, open.checked, markdownPlainText(open)], ["check", false, "Book seats"]);
  const done = parseMarkdownLine("  * [x] Pay");
  assertEquals([done.kind, done.checked, done.indent], ["check", true, 1]);
  assertEquals(parseMarkdownLine("- [X] Caps").checked, true);
  assertEquals(checkMarkAt("- [ ] a"), 3);
  assertEquals(checkMarkAt("  - [x] a"), 5);
  assertEquals(checkMarkAt("- item"), -1);
  // No space after the box is no task item.
  assertEquals(parseMarkdownLine("- [x]nope").kind, "bullet");
});

Deno.test("markdown line: bold, italic, strike, code and a link", () => {
  assertEquals(shapeOf("a **b** c"), ["a |", "b|b", " c|"]);
  assertEquals(shapeOf("a __b__ c"), ["a |", "b|b", " c|"]);
  assertEquals(shapeOf("a *b* c"), ["a |", "b|i", " c|"]);
  assertEquals(shapeOf("a _b_ c"), ["a |", "b|i", " c|"]);
  assertEquals(shapeOf("a ~~b~~ c"), ["a |", "b|s", " c|"]);
  assertEquals(shapeOf("a `b *c*` d"), ["a |", "b *c*|c", " d|"]);
  assertEquals(shapeOf("see [docs](https://example.com/a) now"), [
    "see |",
    "docs|l",
    " now|",
  ]);
  assertEquals(shapeOf("**bold and *both***"), ["bold and |b", "both|bi"]);
});

Deno.test("markdown line: marks that do not close, touch or stand alone are the characters typed", () => {
  assertEquals(shapeOf("**open"), ["**open|"]);
  assertEquals(shapeOf("a * b * c"), ["a * b * c|"]);
  assertEquals(shapeOf("2*3*4"), ["2*3*4|"]);
  assertEquals(shapeOf("snake_case_name"), ["snake_case_name|"]);
  assertEquals(shapeOf("``"), ["``|"]);
  assertEquals(shapeOf("[label](no close"), ["[label](no close|"]);
  assertEquals(shapeOf("\\*not italic\\*"), ["*not italic*|"]);
});

Deno.test("markdown line: only http, https and mailto links are links", () => {
  for (
    const address of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "//evil"]
  ) {
    assertEquals(shapeOf(`[label](${address})`), ["label|"], address);
  }
  assertEquals(shapeOf("[mail](mailto:a@b.co)"), ["mail|l"]);
  assertEquals(markdownRuns("[x](HTTPS://EXAMPLE.COM)")[0]?.href, "HTTPS://EXAMPLE.COM");
  // An address with a space is no address.
  assertEquals(shapeOf("[x](https://a b)"), ["x|"]);
});

Deno.test("markdown line: a line with a mark is prose, whatever digits it holds", () => {
  assertEquals(readsAsExpression("We land at **10:40** and take the train"), false);
  assertEquals(readsAsExpression("flights = 2 * 340 GBP"), true);
  assertEquals(readsAsExpression("- [ ] Book 2 seats"), false);
  assertEquals(readsAsExpression("# Q4 2026"), false);
  assertEquals(readsAsExpression("> 5 + 5"), false);
  assertEquals(readsAsExpression("- 2 + 3"), true);
});

Deno.test("markdown line: a line is read once and the same line answers the same", () => {
  const first = parseMarkdownLine("a **b**");
  assert(parseMarkdownLine("a **b**") === first, "the cached reading");
});

Deno.test("markdown line: hostile lines are read, never run, and never take long", () => {
  const started = performance.now();
  for (const line of [...TEXT_EDGES, ...PROTOTYPE_WORDS, ...NUMERIC_EDGES.map(String)]) {
    const read = parseMarkdownLine(line);
    assert(read.runs.every((run) => typeof run.text === "string"));
  }
  assertEquals(shapeOf("<script>alert(1)</script> **x**")[0], "<script>alert(1)</script> |");
  // Past the limit the line is one plain run, so a million characters cost one scan.
  const long = "*a* ".repeat(MAX_MARKDOWN_LINE);
  assertEquals(markdownRuns(long).length, 1);
  assertEquals(markdownRuns("**".repeat(100_000)).length, 1);
  // Many openers that never close, and marks nested past the depth, stay quick.
  markdownRuns("*a ".repeat(600));
  assertEquals(markdownPlainText(parseMarkdownLine("**__~~*x*~~__**")).length > 0, true);
  assertFasterThan(performance.now() - started, 2_000, "hostile lines are quick");
});

Deno.test("markdown line: right to left text and look-alike characters keep their characters", () => {
  assertEquals(shapeOf("שלום **עולם**"), ["שלום |", "עולם|b"]);
  // Full width asterisks are not marks.
  assertEquals(shapeOf("＊a＊"), ["＊a＊|"]);
});

Deno.test("markdown line: the Markdown export writes a note's task lines and marks as typed", () => {
  const text = "# Plan\n- [ ] Book **seats**\n- [x] Pay\n> quoted\n---";
  const written = cardMarkdown({ title: "Trip", text, marks: [], lines: [] }, []);
  assertEquals(written, `# Trip\n\n${text}\n`);
  // Reading the export back reads the same lines.
  const reread = written.split("\n").map((line) => parseMarkdownLine(line).kind);
  assertEquals(reread.slice(2), ["heading", "check", "check", "quote", "divider", "blank"]);
});
