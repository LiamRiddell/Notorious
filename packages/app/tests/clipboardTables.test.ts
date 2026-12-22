/**
 * @module
 * Spreadsheet cells on the clipboard (#194): tab-separated plain text with Excel's and Google
 * Sheets' quoting, an HTML table read a cell at a time as text, which wins when both are there,
 * and what is no table. Hostile markup and huge input are read as text, quickly.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  clipboardTable,
  htmlTable,
  looksTabSeparated,
  tabSeparated,
} from "../src/clipboardTables.ts";

Deno.test("clipboard tables: tab-separated rows and cells, quoted cells and CRLF", () => {
  assertEquals(tabSeparated("a\tb\r\nc\td\r\ne\tf\r\n"), [["a", "b"], ["c", "d"], ["e", "f"]]);
  // A quoted cell holds a tab, a line break and a doubled quote; empty cells stay.
  assertEquals(tabSeparated('"one\ttwo"\t"line\nbreak"\n"say ""hi"""\t\tlast'), [
    ["one\ttwo", "line\nbreak"],
    ['say "hi"', "", "last"],
  ]);
  // A quote inside a cell, not opening it, is text; an unclosed quote runs to the end.
  assertEquals(tabSeparated('5" pipe\tx\ny\t"open'), [['5" pipe', "x"], ["y", "open"]]);
  assertEquals(tabSeparated(""), []);
  // Ragged rows stay ragged.
  assertEquals(tabSeparated("a\tb\tc\nd\te"), [["a", "b", "c"], ["d", "e"]]);
});

Deno.test("clipboard tables: two tabbed lines make cells; one, or none, do not", () => {
  assert(looksTabSeparated("a\tb\nc\td"));
  assert(!looksTabSeparated("a\tb\nc d"));
  assert(!looksTabSeparated("one\ntwo\nthree"));
  assert(!looksTabSeparated(""));
});

Deno.test("clipboard tables: an HTML table's rows and cells, read as text", () => {
  const sheets = "<meta charset='utf-8'><google-sheets-html-origin><table><tbody>" +
    "<tr><td>Item</td><th style='x'>Cost</th></tr>" +
    "<tr><td><b>Flights</b></td><td>£300<br>return</td></tr>" +
    "<tr><td></td><td>  </td></tr></tbody></table>";
  assertEquals(htmlTable(sheets), [["Item", "Cost"], ["**Flights**", "£300 return"], ["", ""]]);
  assertEquals(htmlTable("<p>no table</p>"), null);
  assertEquals(htmlTable("<table></table>"), []);
  // A single cell from Excel is a table of one.
  assertEquals(htmlTable("<table><tr><td>42</td></tr></table>"), [["42"]]);
});

Deno.test("clipboard tables: tabbed text wins over the HTML; neither is no table", () => {
  assertEquals(clipboardTable("a\tb\nc\td", "<table><tr><td>x</td></tr></table>"), [
    ["a", "b"],
    ["c", "d"],
  ]);
  assertEquals(clipboardTable("x", "<table><tr><td>x</td></tr></table>"), [["x"]]);
  assertEquals(clipboardTable("one\ntwo", "<p>one</p><p>two</p>"), null);
});

Deno.test("clipboard tables: hostile cells are text, nothing runs, huge input reads quickly", async () => {
  await expectPrototypeUntouched(() => {
    const html = "<table><tr>" +
      PROTOTYPE_WORDS.map((word) => `<td>${word}</td>`).join("") +
      "<td><script>globalThis.ran = 1</script>safe</td><td><img src=x onerror='x()'></td></tr>" +
      "</table>";
    assertEquals(htmlTable(html), [[...PROTOTYPE_WORDS, "safe", ""]]);
    assertEquals(tabSeparated(PROTOTYPE_WORDS.join("\t")), [[...PROTOTYPE_WORDS]]);
  });
  assertEquals(Reflect.get(globalThis, "ran"), undefined);
  const started = performance.now();
  tabSeparated("cell\t".repeat(200_000));
  htmlTable(`<table>${"<tr><td>x</td></tr>".repeat(20_000)}</table>`);
  tabSeparated(`"${"x".repeat(500_000)}`);
  assertFasterThan(performance.now() - started, 1_000, "huge clipboards read quickly");
});
