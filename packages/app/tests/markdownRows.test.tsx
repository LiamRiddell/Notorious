/**
 * @module
 * A note's rendered Markdown on its card (#1742): headings with no `#`, marks as elements, a blank
 * line kept, a list item with its bullet, a quote, a divider, a checklist box that takes a press,
 * a link that is only a link when it is safe, and script-shaped text that stays text.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Nui } from "@notorious/ui/kit";
import { noteRows } from "../src/blocks/note/noteRows.ts";
import { headingRow, proseRow } from "../src/blocks/note/markdownRows.tsx";

/**
 * The card markup of `text`'s rows, every row drawn as the card draws it.
 */
function markupOf(text: string, onCheck: (line: number) => void = () => {}): string {
  const rows = noteRows(text, []).rows.map((row, index) => {
    if (row.kind === "heading" && row.parsed !== undefined) {
      return createElement("div", { key: index }, headingRow(row.parsed, {}));
    }
    if (row.kind === "text" && row.parsed !== undefined) {
      return createElement("div", { key: index }, proseRow(row.parsed, row.line, {}, onCheck));
    }
    return createElement("div", { key: index }, row.text);
  });
  return renderToStaticMarkup(createElement(Nui.Note, { title: "n" }, ...rows));
}

Deno.test("note card: a heading has its level and no # mark", () => {
  const markup = markupOf("# One\n## Two\n### Three");
  assertEquals(markup.match(/data-level="[123]"/g)?.length, 3);
  assert(!markup.includes("nui-note-heading__mark"), "no # mark");
  assert(markup.includes("text-title") && markup.includes("text-heading"));
});

Deno.test("note card: marks become elements, text stays text", () => {
  const markup = markupOf("a **b** *c* ~~d~~ `e` [f](https://example.com/x)");
  for (const part of ["<strong>b</strong>", "<em>c</em>", "<s>d</s>", "<code>e</code>"]) {
    assertStringIncludes(markup, part);
  }
  assertStringIncludes(markup, 'href="https://example.com/x"');
  assertStringIncludes(markup, 'rel="noopener noreferrer"');
});

Deno.test("note card: a link with another scheme is its label alone, script-shaped text is escaped", () => {
  const markup = markupOf("[x](javascript:alert(1)) <script>alert(1)</script> **<b>y</b>**");
  assert(!markup.includes("javascript:"), "no script address");
  assert(!markup.includes("<script>"), "the tag is escaped");
  assertStringIncludes(markup, "&lt;script&gt;");
  assertStringIncludes(markup, "<strong>&lt;b&gt;y&lt;/b&gt;</strong>");
});

Deno.test("note card: blank lines keep their rows, and a quote and a divider have theirs", () => {
  const markup = markupOf("a\n\nb\n> quoted\n---");
  assertEquals(markup.match(/data-row="blank"/g)?.length, 1);
  assertStringIncludes(markup, 'data-row="quote"');
  assertStringIncludes(markup, 'data-row="divider"');
  assertStringIncludes(markup, 'role="separator"');
});

Deno.test("note card: a list item has its marker, a checklist item its box and its state", () => {
  const markup = markupOf("- milk\n3. eggs\n- [ ] open\n- [x] done");
  assertStringIncludes(markup, "\u2022\u00A0");
  assertStringIncludes(markup, "3.\u00A0");
  assertEquals(markup.match(/role="checkbox"/g)?.length, 2);
  assertStringIncludes(markup, 'aria-checked="false"');
  assertStringIncludes(markup, 'aria-checked="true"');
  assertStringIncludes(markup, 'data-checked="true"');
});

Deno.test("note card: a line with digits and a mark is prose, a sum is a line only with its result", () => {
  const markup = markupOf("land at **10:40**\nflights = 2 * 340");
  assertStringIncludes(markup, "<strong>10:40</strong>");
  const text = "land at **10:40**\nflights = 2 * 340";
  // With no result the sum is as much prose as anything with digits in it (#3938).
  assertEquals(noteRows(text, []).rows.map((row) => row.kind), ["text", "text"]);
  assertEquals(
    noteRows(text, [{ line: 1, text: "680", error: false }]).rows.map((row) => row.kind),
    ["text", "line"],
  );
});

Deno.test("note card: hostile lines draw without a crash", () => {
  for (const word of PROTOTYPE_WORDS) assert(markupOf(`**${word}** [${word}](${word})`).length > 0);
  assert(markupOf("*".repeat(50_000)).length > 0);
  assert(markupOf("- [ ] ".repeat(2_000)).length > 0);
});
