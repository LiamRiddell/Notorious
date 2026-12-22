/**
 * @module
 * Reading a place Mermaid names back to the source's own (#1412): Mermaid counts lines and
 * columns after taking the front matter, directives and comment lines out and trimming the blank
 * lines it opens with, in a text whose line breaks are all line feeds.
 */
import { assertEquals } from "@std/assert";
import { sourcePlace } from "../src/mermaidLines.ts";

Deno.test("mermaid lines: a plain source is its own map", () => {
  const source = "flowchart LR\n  a --> b";
  assertEquals(sourcePlace(source, 1), { line: 1, column: 1 });
  assertEquals(sourcePlace(source, 2, 5), { line: 2, column: 5 });
});

Deno.test("mermaid lines: front matter, a directive and comment lines are counted back", () => {
  const source = "---\ntitle: x\n---\n\n%%{init: {}}%%\n%% note\nsequenceDiagram\n  A->>B: hi";
  assertEquals(sourcePlace(source, 1), { line: 7, column: 1 });
  assertEquals(sourcePlace(source, 2, 3), { line: 8, column: 3 });
});

Deno.test("mermaid lines: a directive over several lines takes them with it", () => {
  const source = "%%{init: {\n  'theme': 'dark'\n}}%%\ngraph TD\n  a-->b";
  assertEquals(sourcePlace(source, 1), { line: 4, column: 1 });
  assertEquals(sourcePlace(source, 2, 3), { line: 5, column: 3 });
});

Deno.test("mermaid lines: a comment between lines and one at a line's end", () => {
  const source = "graph TD\n  %% why\n  a-->b %% kept on its line\n  b-->c";
  // The whole-line comment goes; the one after a line's text stays in it.
  assertEquals(sourcePlace(source, 2, 3), { line: 3, column: 3 });
  assertEquals(sourcePlace(source, 3, 3), { line: 4, column: 3 });
});

Deno.test("mermaid lines: Windows and old Mac line breaks end a line once", () => {
  assertEquals(sourcePlace("graph TD\r\n  a-->b\r\n  c", 3, 3), { line: 3, column: 3 });
  assertEquals(sourcePlace("graph TD\r  a-->b", 2, 2), { line: 2, column: 2 });
});

Deno.test("mermaid lines: past a line's end, the place after it; past the text, none", () => {
  assertEquals(sourcePlace("graph TD\n  a-->", 2, 40), { line: 2, column: 7 });
  assertEquals(sourcePlace("graph TD\n", 2), { line: 2, column: 1 });
  assertEquals(sourcePlace("graph TD", 3), null);
});

Deno.test("hostile: places that are not whole numbers from 1, and sources of every shape", () => {
  for (const line of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(sourcePlace("graph TD", line), null);
  }
  assertEquals(sourcePlace("graph TD", 1, -3), { line: 1, column: 1 });
  assertEquals(sourcePlace("", 1), { line: 1, column: 1 });
  // An unclosed directive or front matter, and a source of one character after another.
  assertEquals(sourcePlace("%%{init: {'a':", 1)?.line, 1);
  assertEquals(sourcePlace("---\nnever closed\ngraph TD", 3), { line: 3, column: 1 });
  const big = `graph TD\n${"  a-->b\n".repeat(6_000)}`;
  assertEquals(sourcePlace(big, 6_001, 3), { line: 6_001, column: 3 });
});
