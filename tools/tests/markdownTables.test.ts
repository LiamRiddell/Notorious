import { assertEquals, assertThrows } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import { FormatError } from "@notorious/validation/errors";
import { readTables } from "../markdownTables.ts";

/**
 * The cells of every row of every table of a page, the headers with them.
 */
function cellsOf(markdown: string): (readonly string[])[] {
  return readTables(markdown).flatMap((table) => [table.header, ...table.rows])
    .map((row) => row.cells);
}

Deno.test("a table is read with its headings, its header and each row's line", () => {
  const page =
    "# Page\n\n## One\n\n### Two\n\n| A | B |\n| --- | :-: |\n| 1 | 2 |\n| 3 | |\n\ntext\n";
  assertEquals(readTables(page), [{
    headings: ["", "Page", "One", "Two"],
    header: { line: 7, cells: ["A", "B"] },
    rows: [{ line: 9, cells: ["1", "2"] }, { line: 10, cells: ["3", ""] }],
  }]);
});

Deno.test("a heading ends those of its own level and below, and a skipped level is empty", () => {
  const table = "| A |\n| --- |\n";
  const page = `## One\n#### Deep\n${table}\n## Two  \n${table}\n#hashtag\n${table}`;
  assertEquals(readTables(page).map((one) => one.headings), [
    ["", "", "One", "", "Deep"],
    ["", "", "Two"],
    ["", "", "Two"],
  ]);
});

Deno.test("CRLF, an empty page, a table that ends the page and one with no closing bars are read", () => {
  assertEquals(cellsOf("| A | B |\r\n| --- | --- |\r\n| 1 | 2 |\r\n\r\nend"), [
    ["A", "B"],
    ["1", "2"],
  ]);
  assertEquals(cellsOf(""), []);
  assertEquals(cellsOf("| A | B\n| --- | ---\n| 1 | 2"), [["A", "B"], ["1", "2"]]);
  assertEquals(cellsOf("| A |\n| --- |"), [["A"]]);
});

Deno.test("a bar with a backslash before it is in its cell, as it is written", () => {
  assertEquals(cellsOf("| A | B |\n| --- | --- |\n| `a \\| b` | c |"), [
    ["A", "B"],
    ["`a \\| b`", "c"],
  ]);
});

Deno.test("fenced code is not read, and a fence that never closes hides the rest", () => {
  const table = "| A |\n| --- |\n| 1 |\n";
  assertEquals(cellsOf(`\`\`\`\n${table}\`\`\`\n\n~~~\n| lone |\n~~~\n`), []);
  assertEquals(cellsOf(`${table}\n\`\`\`\n${table}`), [["A"], ["1"]]);
});

Deno.test("hostile: what would lose a row or move a cell is refused by its line", () => {
  const head = "| A | B |\n| --- | --- |\n| 1 | 2 |\n";
  const refusals: [string, string][] = [
    // A blank line cuts the table, so its last rows would be read by nobody.
    [`${head}\n| 3 | 4 |\n`, "line 5: a table row with no header and divider above it"],
    ["| A | B |\n| 1 | 2 |\n", "line 1: a table row with no header"],
    ["| lone |", "line 1: a table row with no header"],
    // A bar in a cell moves every cell after it.
    [`${head}| 3 | 4 | 5 |\n`, "line 4: a row of 3 cell(s) in a table of 2"],
    [`${head}| 3 |\n`, "line 4: a row of 1 cell(s) in a table of 2"],
    ["| A | B |\n| --- |\n", "line 2: a row of 1 cell(s) in a table of 2"],
    // The markers of a merge nobody finished, and text run into the table.
    [`${head}<<<<<<< HEAD\n| 3 | 4 |\n`, "line 4: a row of 1 cell(s) in a table of 2"],
    [`${head}=======\n`, "line 4: a row of 1 cell(s) in a table of 2"],
    [`${head}and so on\n`, "line 4: a row of 1 cell(s) in a table of 2"],
  ];
  for (const [page, message] of refusals) {
    assertThrows(() => readTables(page), FormatError, message);
  }
});

Deno.test("hostile: prototype names and script are only text, and a huge page is read at once", () => {
  for (const word of [...PROTOTYPE_WORDS, "<script>alert(1)</script>"]) {
    const page = `## ${word}\n\n| ${word} |\n| --- |\n| ${word} |\n`;
    assertEquals(readTables(page)[0]?.headings, ["", "", word]);
    assertEquals(cellsOf(page), [[word], [word]]);
  }
  const started = performance.now();
  assertEquals(cellsOf(`| A |\n| --- |\n${"| 1 |\n".repeat(50_000)}`).length, 50_001);
  assertEquals(cellsOf(`| A |\n| --- |\n| ${"\\|".repeat(200_000)} |`).length, 2);
  assertFasterThan(performance.now() - started, 5_000, "the time limit");
});
