/**
 * @module
 * A note's live preview (`previewOf` in markdownPreview.ts, #1742, note.md section 18 item 3): a
 * line off the caret hides its Markdown markers and carries its marks, a heading, a quote and a
 * divider carry their row, and a sum or a line whose words cannot be matched back is left as
 * typed. Boundary: an escape, a link, nested marks, a line of only markers. Hostile: prototype
 * words, script-shaped text, look-alike characters and a line of thousands of marker characters
 * read in a keystroke's budget, never a hidden character that the rendered words keep.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { markdownRuns, parseMarkdownLine } from "@notorious/model/blocks";
import { previewOf } from "../src/blocks/note/markdownPreview.ts";

/**
 * The characters of `source` a preview leaves showing, in order.
 */
function shown(source: string): string {
  const preview = previewOf(source);
  if (preview === null) return source;
  let kept = "";
  for (let at = 0; at < source.length; at++) {
    if (!preview.hide.some((range) => at >= range.from && at < range.to)) kept += source[at];
  }
  return kept;
}

Deno.test("preview: bold, italic, strike, code and links hide their markers and carry their marks", () => {
  const source = "a **bold** and *it* and ~~gone~~ and `code` and [link](https://example.com)";
  assertEquals(shown(source), "a bold and it and gone and code and link");
  const marks = previewOf(source)?.marks.map((mark) => mark.mark);
  assertEquals(marks, ["bold", "italic", "strike", "code", "link"]);
  const bold = previewOf(source)?.marks[0];
  assertEquals(source.slice(bold?.from, bold?.to), "bold");
});

Deno.test("preview: a heading hides its hashes and carries its level", () => {
  assertEquals(previewOf("# Plan")?.line, "heading1");
  assertEquals(previewOf("## Plan")?.line, "heading2");
  assertEquals(previewOf("#### Plan")?.line, "heading3");
  assertEquals(shown("## Plan"), "Plan");
});

Deno.test("preview: a quote hides its marker and a divider hides itself, each with its rule", () => {
  assertEquals(previewOf("> said so")?.line, "quote");
  assertEquals(shown("> said so"), "said so");
  assertEquals(previewOf("---")?.line, "divider");
  assertEquals(shown("---"), "");
});

Deno.test("preview: a bullet and a task box stay, since the editor draws them itself", () => {
  assertEquals(shown("- item with **bold**"), "- item with bold");
  assertEquals(shown("- [x] done"), "- [x] done");
  assertEquals(previewOf("1. first"), null);
});

Deno.test("preview: a sum, a blank line and plain prose are left as typed", () => {
  assertEquals(previewOf("flights = 2 * 340"), null);
  assertEquals(previewOf(""), null);
  assertEquals(previewOf("   "), null);
  assertEquals(previewOf("plain words"), null);
});

Deno.test("preview: an escape hides its backslash and keeps its character", () => {
  assertEquals(shown("say \\[hi\\] now"), "say [hi] now");
  // A line with an operator in it reads as a sum and is shown as typed.
  assertEquals(previewOf("a \\*not bold\\* b"), null);
});

Deno.test("preview: nested marks give each run its marks", () => {
  const preview = previewOf("**bold *both* bold**");
  assertEquals(shown("**bold *both* bold**"), "bold both bold");
  assert((preview?.marks ?? []).some((mark) => mark.mark === "italic"));
  assertEquals((preview?.marks ?? []).filter((mark) => mark.mark === "bold").length, 3);
});

Deno.test("preview: what shows is always what the card renders, for every hostile line", () => {
  const lines = [
    ...PROTOTYPE_WORDS,
    ...TEXT_EDGES,
    "<script>alert(1)</script>",
    "**<b>x</b>**",
    "[x](javascript:alert(1))",
    "‮**reversed**",
    "**" + "*".repeat(5_000),
    "*".repeat(3_000),
    "`".repeat(2_500),
    "[".repeat(1_000) + "](" + ")".repeat(1_000),
    "# " + "#".repeat(100),
    "> > > nested",
    "__init__ and **__proto__**",
  ];
  for (const line of lines) {
    const preview = previewOf(line);
    if (preview === null) continue;
    // Every hidden stretch is inside the line, in order and apart.
    let end = 0;
    for (const range of preview.hide) {
      assert(range.from >= end && range.to > range.from && range.to <= line.length);
      end = range.to;
    }
    // A line of plain prose shows exactly the words the card renders.
    if (parseMarkdownLine(line).kind !== "prose") continue;
    const rendered = markdownRuns(line).map((run) => run.text).join("");
    assertEquals(shown(line), rendered, JSON.stringify(line.slice(0, 30)));
  }
});

Deno.test("preview: a line of nearly the longest length is read inside a keystroke's budget", () => {
  const line = "**a** ".repeat(300);
  const started = performance.now();
  for (let again = 0; again < 20; again++) previewOf(line + again);
  assertFasterThan(performance.now() - started, 400, "twenty long lines are read quickly");
});
