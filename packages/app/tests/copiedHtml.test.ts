/**
 * @module
 * The HTML a copy from an editor writes (#204, ADR-0121): paragraphs, empty lines, lists nested by
 * level and changing kind, marks in a fixed order, and the hostile side: every character escaped,
 * a link whose address the link rule refuses written as text, and many lines with many marks
 * written in one pass.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import type { TextMark } from "@notorious/model/blocks";
import { copiedHtml } from "../src/editing/copiedHtml.ts";

Deno.test("copied HTML: paragraphs, empty lines and marks", () => {
  assertEquals(copiedHtml("", [], []), "<p><br></p>");
  assertEquals(copiedHtml("a\n\nb", [], []), "<p>a</p><p><br></p><p>b</p>");
  const marks: TextMark[] = [
    { from: 0, to: 3, mark: "bold" },
    { from: 1, to: 2, mark: "italic" },
    { from: 2, to: 5, mark: "underline" },
    { from: 4, to: 5, mark: "strike" },
    { from: 0, to: 5, mark: "highlight", value: "yellow" },
  ];
  assertEquals(
    copiedHtml("abcde", marks, []),
    "<p><b>a</b><b><i>b</i></b><b><u>c</u></b><u>d</u><u><s>e</s></u></p>",
  );
});

Deno.test("copied HTML: lists nest by level and change kind", () => {
  const html = copiedHtml("a\nb\nc\nd\ne", [], [
    { line: 0, list: "bullet" },
    { line: 1, list: "bullet", indent: 2 },
    { line: 2, list: "ordered", indent: 2 },
    { line: 3, list: "ordered" },
  ]);
  assertEquals(
    html,
    "<ul><li>a</li><ul><ul><li>b</li></ul><ol><li>c</li></ol></ul></ul>" +
      "<ol><li>d</li></ol><p>e</p>",
  );
});

Deno.test("copied HTML: text is escaped and only web and mail links are written", () => {
  for (
    const href of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "\\\\s\\x"]
  ) {
    const html = copiedHtml("x", [{ from: 0, to: 1, mark: "link", value: href }], []);
    assertEquals(html, "<p>x</p>", href);
  }
  const quoted = copiedHtml("x", [{
    from: 0,
    to: 1,
    mark: "link",
    value: 'https://a.example/"><script>',
  }], []);
  assert(!quoted.includes("<script>"), quoted);
  for (const edge of [...TEXT_EDGES, ...PROTOTYPE_WORDS]) {
    const html = copiedHtml(edge, [], []);
    assert(!/<(?!\/?(p|br)>)/.test(html), JSON.stringify(edge.slice(0, 20)));
  }
});

Deno.test("copied HTML: many lines and many marks are written in one pass", () => {
  const lines = 50_000;
  const text = Array.from({ length: lines }, () => "word").join("\n");
  const marks: TextMark[] = [{ from: 0, to: text.length, mark: "bold" }];
  for (let line = 0; line < lines; line += 2) {
    marks.push({ from: line * 5, to: line * 5 + 2, mark: "italic" });
  }
  const started = performance.now();
  const html = copiedHtml(text, marks, []);
  assertFasterThan(performance.now() - started, 1_000, "one pass");
  assertEquals(html.split("<p>").length - 1, lines);
});
