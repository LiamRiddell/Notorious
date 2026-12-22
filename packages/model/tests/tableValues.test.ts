/**
 * @module
 * Tests of a table's values (#1250, ADR-0331): what its cells mean by type, the rows its view
 * shows. Hostile input throughout: prototype names, look-alike letters, script-shaped text and oversized tables. How
 * the board keeps a table's parts and what each export writes are proved with the app's
 * composition, which joins the tables plugin's definition (`apps/desktop/plugins/tests/tableModel.test.ts`).
 */
import { assert, assertEquals } from "@std/assert";
import {
  cellFits,
  cellProblem,
  cellText,
  compareCells,
  filterPasses,
  isCalendarDate,
  shownRows,
  tableHeight,
  typedCell,
} from "../blocks.ts";
import type { TableColumn, TableData } from "@notorious/protocol";

const TEXT: TableColumn = { id: "name", name: "Name", type: "text", order: "V1" };
const NUMBER: TableColumn = { id: "kg", name: "Weight", type: "number", order: "V2" };
const DATE: TableColumn = { id: "due", name: "Due", type: "date", order: "V3" };
const CHOICE: TableColumn = {
  id: "status",
  name: "Status",
  type: "choice",
  order: "V4",
  choices: [{ id: "todo", name: "To do", color: "gray" }, { id: "done", name: "Done" }],
};
const PERSON: TableColumn = { id: "who", name: "Owner", type: "person", order: "V5" };
const LINK: TableColumn = { id: "url", name: "Link", type: "link", order: "V6" };

/**
 * A table of every type with three rows.
 */
function sample(): TableData {
  return {
    columns: [TEXT, NUMBER, DATE, CHOICE, PERSON, LINK],
    rows: [
      {
        id: "r1",
        order: "V1",
        cells: { name: "Tent", kg: "2.4", status: "done", due: "2026-11-02" },
      },
      { id: "r2", order: "V2", cells: { name: "Stove", kg: "10", status: "todo" } },
      { id: "r3", order: "V3", cells: { name: "Map", who: "Ana", url: "https://example.com/map" } },
    ],
  };
}

Deno.test("table values: each type takes its own text, and empty text is an empty cell", () => {
  for (const column of [TEXT, NUMBER, DATE, CHOICE, PERSON, LINK]) {
    assertEquals(cellProblem(column, ""), null, column.type);
  }
  assert(cellFits(NUMBER, "-3.5") && cellFits(NUMBER, "1e3") && cellFits(NUMBER, ".5"));
  for (const bad of ["1,200", "12px", "1e309", "NaN", "Infinity", "--1", " 1"]) {
    assert(!cellFits(NUMBER, bad), bad);
  }
  assert(isCalendarDate("2028-02-29") && !isCalendarDate("2027-02-29"));
  for (const bad of ["2026-13-01", "2026-00-10", "0000-01-01", "2026-1-1", "31/12/2026"]) {
    assert(!cellFits(DATE, bad), bad);
  }
  assert(cellFits(CHOICE, "todo"));
  // A prototype name or a look-alike letter is no choice's id.
  for (const bad of ["__proto__", "constructor", "tod\u043e", "To do"]) {
    assert(!cellFits(CHOICE, bad), bad);
  }
  assert(cellFits(PERSON, "Ana") && !cellFits(PERSON, "Ana\nBo") && !cellFits(PERSON, " Ana"));
  assert(!cellFits(PERSON, "x".repeat(81)));
  assert(cellFits(LINK, "https://example.com/map") && cellFits(LINK, "mailto:ana@example.com"));
  for (
    const bad of ["javascript:alert(1)", "file:///etc/passwd", "example.com", "data:text/html,x"]
  ) {
    assert(!cellFits(LINK, bad), bad);
  }
  // A text cell holds any text; script-shaped text is only text.
  assert(cellFits(TEXT, "<script>alert(1)</script>"));
});

Deno.test("table values: typed text is made into what a cell stores, or refused", () => {
  assertEquals(typedCell(NUMBER, " 1,200 "), "1200");
  assertEquals(typedCell(NUMBER, "+7"), "7");
  assertEquals(typedCell(NUMBER, "1 000 000.5"), "1000000.5");
  assertEquals(typedCell(NUMBER, "twelve"), undefined);
  assertEquals(typedCell(CHOICE, "done"), "done");
  assertEquals(typedCell(CHOICE, " TO DO "), "todo");
  assertEquals(typedCell(CHOICE, "Later"), undefined);
  assertEquals(typedCell(DATE, "2026-11-02"), "2026-11-02");
  assertEquals(typedCell(DATE, "tomorrow"), undefined);
  assertEquals(typedCell(LINK, " https://Example.com/x "), "https://example.com/x");
  assertEquals(typedCell(TEXT, "  kept as typed  "), "  kept as typed  ");
  assertEquals(typedCell(PERSON, "  "), "");
  assertEquals(cellText(CHOICE, "done"), "Done");
  assertEquals(cellText(CHOICE, "gone"), "");
});

Deno.test("table values: cells compare by type, empty and misfit cells last", () => {
  const sorted = ["10", "", "2", "abc", "-1"].toSorted((left, right) =>
    compareCells(NUMBER, left, right)
  );
  assertEquals(sorted, ["-1", "2", "10", "abc", ""]);
  assertEquals(
    ["done", "todo", ""].toSorted((left, right) => compareCells(CHOICE, left, right)),
    ["todo", "done", ""],
  );
  assertEquals(
    ["item 10", "Item 2", "item 1"].toSorted((left, right) => compareCells(TEXT, left, right)),
    ["item 1", "Item 2", "item 10"],
  );
  assert(filterPasses(NUMBER, "10", { column: "kg", test: "above", value: "2" }));
  assert(!filterPasses(NUMBER, "abc", { column: "kg", test: "above", value: "2" }));
  assert(!filterPasses(NUMBER, "10", { column: "kg", test: "below", value: "not a number" }));
  assert(filterPasses(CHOICE, "done", { column: "status", test: "is", value: "DONE" }));
  assert(filterPasses(TEXT, "Tent", { column: "name", test: "contains", value: "en" }));
  assert(filterPasses(TEXT, "", { column: "name", test: "empty" }));
  assert(filterPasses(DATE, "2026-11-02", { column: "due", test: "below", value: "2026-12-01" }));
});

Deno.test("table view: rows filtered, sorted and grouped, the table's own order kept for ties", () => {
  const table: TableData = {
    ...sample(),
    view: {
      sort: { column: "kg", direction: "descending" },
      filters: [{ column: "name", test: "notEmpty" }],
      group: "status",
    },
  };
  const shown = shownRows(table);
  assert(shown.grouped);
  assertEquals(shown.hidden, 0);
  assertEquals(shown.groups.map((group) => [group.label, group.rows.map((row) => row.id)]), [
    ["To do", ["r2"]],
    ["Done", ["r1"]],
    ["", ["r3"]],
  ]);
  // A view naming a column the table lacks reads as if it named none.
  const stray = shownRows({
    ...sample(),
    view: { sort: { column: "gone", direction: "ascending" } },
  });
  assertEquals(stray.groups[0]?.rows.map((row) => row.id), ["r1", "r2", "r3"]);
  const filtered = shownRows({
    ...sample(),
    view: { filters: [{ column: "kg", test: "above", value: "5" }] },
  });
  assertEquals([filtered.hidden, filtered.groups[0]?.rows.length], [2, 1]);
  // Fewer rows shown make a shorter table.
  assert(
    tableHeight(
      { ...sample(), view: { filters: [{ column: "kg", test: "above", value: "5" }] } },
      480,
    ) <
      tableHeight(sample(), 480),
  );
});
