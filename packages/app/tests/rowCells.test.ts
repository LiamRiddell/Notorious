import { assertEquals } from "@std/assert";
import { alongRow, cellStep, landingCell, landingFor } from "../src/rowCells.ts";

Deno.test("cellStep: Left and Right step a cell and go on to the next row at an edge", () => {
  assertEquals(cellStep("ArrowRight", 0, 3), { row: 0, cell: 1 });
  assertEquals(cellStep("ArrowRight", 2, 3), { row: 1, cell: 0 });
  assertEquals(cellStep("ArrowLeft", 2, 3), { row: 0, cell: 1 });
  assertEquals(cellStep("ArrowLeft", 0, 3), { row: -1, cell: "last" });
});

Deno.test("cellStep: Up and Down keep the column, Home and End go to the ends", () => {
  assertEquals(cellStep("ArrowDown", 1, 3), { row: 1, cell: 1 });
  assertEquals(cellStep("ArrowUp", 2, 3), { row: -1, cell: 2 });
  assertEquals(cellStep("Home", 2, 3), { row: "first", cell: 0 });
  assertEquals(cellStep("End", 0, 3), { row: "last", cell: "last" });
});

Deno.test("cellStep: other keys, empty rows and odd numbers move nothing or read as the first cell", () => {
  assertEquals(cellStep("a", 0, 3), null);
  assertEquals(cellStep("Enter", 0, 3), null);
  assertEquals(cellStep("ArrowRight", 0, 0), null);
  assertEquals(cellStep("ArrowRight", 0, Number.NaN), null);
  assertEquals(cellStep("ArrowRight", Number.NaN, 3), { row: 0, cell: 1 });
  assertEquals(cellStep("ArrowRight", 99, 3), { row: 1, cell: 0 });
  assertEquals(cellStep("ArrowLeft", -4, 3), { row: -1, cell: "last" });
});

Deno.test("cellStep: prototype names are not keys", () => {
  assertEquals(cellStep("constructor", 0, 3), null);
  assertEquals(cellStep("__proto__", 0, 3), null);
});

Deno.test("landingCell: a column past a short row lands on its last cell", () => {
  assertEquals(landingCell(2, 3), 2);
  assertEquals(landingCell(3, 2), 1);
  assertEquals(landingCell("last", 4), 3);
  assertEquals(landingCell(0, 0), null);
  assertEquals(landingCell(-1, 3), 0);
  assertEquals(landingCell(Number.NaN, 3), 0);
});

Deno.test("landingFor: the row a key lands in, and none past the first or last row", () => {
  const cells = { at: 1, count: 3 };
  assertEquals(landingFor("ArrowDown", 0, 4, cells), { row: 1, cell: 1 });
  assertEquals(landingFor("ArrowUp", 0, 4, cells), null);
  assertEquals(landingFor("ArrowDown", 3, 4, cells), null);
  assertEquals(landingFor("Home", 2, 4, cells), { row: 0, cell: 0 });
  assertEquals(landingFor("End", 0, 4, cells), { row: 3, cell: "last" });
  assertEquals(landingFor("ArrowRight", 0, 4, { at: 2, count: 3 }), { row: 1, cell: 0 });
  assertEquals(landingFor("ArrowRight", 3, 4, { at: 2, count: 3 }), null);
  assertEquals(landingFor("ArrowLeft", 0, 4, { at: 0, count: 3 }), null);
  assertEquals(landingFor("ArrowLeft", 1, 4, { at: 0, count: 3 }), { row: 0, cell: "last" });
});

Deno.test("landingFor: an empty list or a row place that is not a number lands nowhere", () => {
  assertEquals(landingFor("ArrowDown", 0, 0, { at: 0, count: 3 }), null);
  assertEquals(landingFor("ArrowDown", Number.NaN, 4, { at: 0, count: 3 }), null);
  assertEquals(landingFor("ArrowDown", 0, Number.NaN, { at: 0, count: 3 }), null);
});

Deno.test("alongRow: Left and Right step, Home and End go to the ends, and nothing runs past them", () => {
  assertEquals(alongRow("ArrowRight", 0, 5), 1);
  assertEquals(alongRow("ArrowRight", 4, 5), 4);
  assertEquals(alongRow("ArrowLeft", 0, 5), 0);
  assertEquals(alongRow("ArrowLeft", 3, 5), 2);
  assertEquals(alongRow("Home", 3, 5), 0);
  assertEquals(alongRow("End", 0, 5), 4);
  assertEquals(alongRow("ArrowDown", 0, 5), null);
  assertEquals(alongRow("ArrowRight", 0, 0), null);
  assertEquals(alongRow("ArrowRight", Number.NaN, 5), 1);
  assertEquals(alongRow("ArrowRight", 0, Number.POSITIVE_INFINITY), null);
});

Deno.test("cellStep: under right-to-left writing Left goes on and Right goes back", () => {
  assertEquals(cellStep("ArrowLeft", 0, 3, true), { row: 0, cell: 1 });
  assertEquals(cellStep("ArrowLeft", 2, 3, true), { row: 1, cell: 0 });
  assertEquals(cellStep("ArrowRight", 2, 3, true), { row: 0, cell: 1 });
  assertEquals(cellStep("ArrowRight", 0, 3, true), { row: -1, cell: "last" });
  // The vertical keys and the ends do not turn with the writing.
  assertEquals(cellStep("ArrowDown", 1, 3, true), { row: 1, cell: 1 });
  assertEquals(cellStep("Home", 1, 3, true), { row: "first", cell: 0 });
  // Left to right is the default and the same as saying so.
  assertEquals(cellStep("ArrowRight", 0, 3, false), cellStep("ArrowRight", 0, 3));
});

Deno.test("alongRow: under right-to-left writing Left goes on, Right goes back, and the ends hold", () => {
  assertEquals(alongRow("ArrowLeft", 0, 5, true), 1);
  assertEquals(alongRow("ArrowRight", 3, 5, true), 2);
  assertEquals(alongRow("ArrowRight", 0, 5, true), 0);
  assertEquals(alongRow("ArrowLeft", 4, 5, true), 4);
  assertEquals(alongRow("Home", 3, 5, true), 0);
  assertEquals(alongRow("End", 3, 5, true), 4);
  assertEquals(alongRow("ArrowLeft", 0, 0, true), null);
  assertEquals(alongRow("ArrowLeft", Number.NaN, 5, true), 1);
  assertEquals(alongRow("Tab", 1, 5, true), null);
});

Deno.test("landingFor: Left and Right turn with right-to-left writing", () => {
  assertEquals(landingFor("ArrowLeft", 0, 4, { at: 2, count: 3 }, true), { row: 1, cell: 0 });
  assertEquals(landingFor("ArrowRight", 1, 4, { at: 0, count: 3 }, true), { row: 0, cell: "last" });
  assertEquals(landingFor("ArrowRight", 0, 4, { at: 0, count: 3 }, true), null);
});
