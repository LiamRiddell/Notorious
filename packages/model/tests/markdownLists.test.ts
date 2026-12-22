/**
 * @module
 * A note's Markdown lists (#170, ADR-0121): which lines are list items, at which level, and the
 * text Solve reads with each marker as spaces, every line as long as it was.
 */
import { assertEquals } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { markdownItem, withoutListMarkers } from "../blocks.ts";

Deno.test("markdown lists: bullets, numbers and their levels", () => {
  assertEquals(markdownItem("- milk"), {
    indent: 0,
    list: "bullet",
    marker: 0,
    text: 2,
    number: null,
  });
  assertEquals(markdownItem("  * eggs"), {
    indent: 1,
    list: "bullet",
    marker: 2,
    text: 4,
    number: null,
  });
  assertEquals(markdownItem("12. step"), {
    indent: 0,
    list: "ordered",
    marker: 0,
    text: 4,
    number: 12,
  });
  assertEquals(markdownItem("    3) x")?.indent, 2);
  // Deeper than four levels reads as the fourth.
  assertEquals(markdownItem(`${" ".repeat(20)}- deep`)?.indent, 4);
});

Deno.test("markdown lists: other lines are no items", () => {
  for (
    const line of [
      "-2 + 3",
      "-",
      "- ",
      "1.5 + 2",
      "#- x",
      "\t- tab",
      "a - b",
      "1234567890. ten digits",
    ]
  ) {
    assertEquals(markdownItem(line), line === "- " ? markdownItem(line) : null, line);
  }
  assertEquals(markdownItem("- ")?.text, 2);
});

Deno.test("markdown lists: Solve's text keeps every line's length and number", () => {
  const text = "- 2 + 3\n  1. 4\nplain - 1\n-1";
  const read = withoutListMarkers(text);
  assertEquals(read, "  2 + 3\n     4\nplain - 1\n-1");
  assertEquals(read.length, text.length);
  assertEquals(read.split("\n").length, text.split("\n").length);
});

Deno.test("markdown lists: hostile: edge and prototype-shaped text is read as text", () => {
  for (const text of [...TEXT_EDGES, ...PROTOTYPE_WORDS]) {
    assertEquals(withoutListMarkers(text).length, text.length);
  }
  const started = performance.now();
  const huge = "- 1\n".repeat(250_000);
  assertEquals(withoutListMarkers(huge).length, huge.length);
  assertFasterThan(performance.now() - started, 200, "the time limit");
});
