/**
 * @module
 * The table's card and view (#1250, ADR-0331): its rows as its view shows them, each cell as its
 * type shows it (a choice as a pill in its color, a number to the right, a cell that does not fit
 * its type marked), its groups under their headings, how many rows its filters hide, and its
 * cards layout; every text as text, never markup. A row is drawn again only when its cells or the
 * columns change. The cells drawn as the board's cell editor holds them, and the add tool's
 * command, are proved with the app's composition (`apps/desktop/plugins/tests/tableCardCells.test.tsx`).
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import type { SceneBlock } from "@notorious/canvas/plugin";
import {
  NO_STYLE,
  TABLE_BORDER_WIDTH,
  TABLE_CARD_GAP,
  type TableData,
} from "@notorious/model/blocks";
import {
  FIRST_RUNS,
  groupRunStarts,
  ROW_RUN,
  rowRuns,
  sameColumns,
  sameRowCells,
  TableView,
} from "../src/tableCard.tsx";
import { choiceKey, choiceOptions, fieldLines, MAX_FIELD_LINES } from "../src/tableCellLayer.tsx";

/**
 * A table holding `table`, with `fields` over it.
 */
function tableBlock(table: TableData, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "t",
    kind: "table",
    x: 0,
    y: 0,
    w: 480,
    h: 220,
    title: "Kit",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    style: NO_STYLE,
    locked: false,
    lockedBy: null,
    table,
    ...fields,
  };
}

const TABLE: TableData = {
  columns: [
    { id: "name", name: "Name", type: "text", order: "V1" },
    { id: "kg", name: "Weight", type: "number", order: "V2" },
    {
      id: "status",
      name: "Status",
      type: "choice",
      order: "V3",
      choices: [{ id: "done", name: "Done", color: "green" }, { id: "todo", name: "To do" }],
    },
  ],
  rows: [
    {
      id: "r1",
      order: "V1",
      cells: { name: "<script>alert(1)</script>", kg: "2.4", status: "done" },
    },
    { id: "r2", order: "V2", cells: { name: "Stove", kg: "heavy", status: "todo" } },
    { id: "r3", order: "V3", cells: { name: "" } },
  ],
};

Deno.test("table card: a grid of names and rows, each cell as its type shows it", () => {
  const html = renderToStaticMarkup(<TableView block={tableBlock(TABLE)} />);
  assertStringIncludes(html, 'data-table-layout="grid"');
  for (const name of ["Name", "Weight", "Status"]) assertStringIncludes(html, name);
  assertStringIncludes(html, 'data-table-choice="green"');
  assertStringIncludes(html, ">Done<");
  // A cell that does not fit its column's type is shown as it is, and marked.
  assertStringIncludes(html, "data-table-misfit");
  assertStringIncludes(html, ">heavy<");
  // Script-shaped text is text.
  assertFalse(html.includes("<script>"));
  assertStringIncludes(html, "&lt;script&gt;");
  assertEquals(html.match(/data-table-row=/g)?.length, 3);
  // The card takes no pointer, so a press reaches the board.
  assertStringIncludes(html, "inert");
});

Deno.test("table card: grouped and filtered rows, and the count its filters hide", () => {
  const html = renderToStaticMarkup(
    <TableView
      block={tableBlock({
        ...TABLE,
        view: { group: "status", filters: [{ column: "name", test: "notEmpty" }] },
      })}
    />,
  );
  assertEquals(html.match(/data-table-group=/g)?.length, 2);
  assertStringIncludes(html, 'data-table-hidden="1"');
  assertEquals(html.match(/data-table-row=/g)?.length, 2);
});

Deno.test("table card: the cards layout shows a card per row, its cover's place on top", () => {
  const covered: TableData = {
    ...TABLE,
    rows: TABLE.rows.map((row, at) =>
      at === 0
        ? {
          ...row,
          files: [{ asset: `${"a".repeat(64)}.png`, name: "tent.png", bytes: 1, cover: true }],
        }
        : row
    ),
    view: { layout: "cards" },
  };
  const html = renderToStaticMarkup(<TableView block={tableBlock(covered)} />);
  assertStringIncludes(html, 'data-table-layout="cards"');
  assertEquals(html.match(/data-table-row-card=/g)?.length, 3);
  assertEquals(html.match(/data-table-cover=/g)?.length, 3);
});

Deno.test("table card: no columns says so, and no title shows Table", () => {
  const html = renderToStaticMarkup(
    <TableView block={tableBlock({ columns: [], rows: [] }, { title: "" })} />,
  );
  assertStringIncludes(html, "This table has no columns yet");
  assertStringIncludes(html, 'aria-label="Table"');
});

Deno.test("table card: a row is drawn again only when its cells or the columns change", () => {
  const [first] = TABLE.rows;
  assert(first !== undefined);
  assert(sameRowCells(first, { ...first, cells: { ...first.cells } }));
  assertFalse(sameRowCells(first, { ...first, cells: { ...first.cells, kg: "3" } }));
  assertFalse(sameRowCells(first, { ...first, cells: { name: first.cells["name"] ?? "" } }));
  assertFalse(sameRowCells(first, { ...first, id: "other" }));
  assert(sameColumns(TABLE.columns, TABLE.columns.map((column) => ({ ...column }))));
  assertFalse(
    sameColumns(TABLE.columns, TABLE.columns.map((column) => ({ ...column, width: 200 }))),
  );
  assertFalse(sameColumns(TABLE.columns, TABLE.columns.slice(1)));
  const renamed = TABLE.columns.map((column) =>
    column.type === "choice"
      ? { ...column, choices: [{ id: "done", name: "Finished" }, { id: "todo", name: "To do" }] }
      : column
  );
  assertFalse(sameColumns(TABLE.columns, renamed));
});

Deno.test("table card: a choice's list narrows as it is typed, and its keys move and pick", () => {
  const column = TABLE.columns[2];
  assert(column !== undefined);
  assertEquals(choiceOptions(column, "Done", false).map((option) => option.id), [
    "",
    "done",
    "todo",
  ]);
  assertEquals(choiceOptions(column, "do", true).map((option) => option.id), ["done", "todo"]);
  assertEquals(choiceOptions(column, " TO ", true).map((option) => option.id), ["todo"]);
  // A look-alike letter matches nothing, and script-shaped text is only text to match.
  assertEquals(choiceOptions(column, "Dоne", true), []);
  assertEquals(choiceOptions(column, "<img onerror=x>", true), []);
  assertEquals(choiceKey("ArrowDown", false, 0, 3), { kind: "highlight", index: 1 });
  assertEquals(choiceKey("ArrowDown", false, 2, 3), { kind: "highlight", index: 2 });
  assertEquals(choiceKey("ArrowUp", false, 0, 3), { kind: "highlight", index: 0 });
  assertEquals(choiceKey("ArrowDown", false, 0, 0), { kind: "highlight", index: 0 });
  assertEquals(choiceKey("Enter", false, 1, 3), { kind: "pick", step: "down" });
  assertEquals(choiceKey("Enter", true, 1, 3), { kind: "pick", step: "up" });
  assertEquals(choiceKey("Tab", true, 1, 3), { kind: "pick", step: "previous" });
  assertEquals(choiceKey("a", false, 1, 3), null);
});

Deno.test("table card: rows are drawn in runs, the first runs at once, the rest as they near the screen", () => {
  assertEquals(rowRuns([]).length, 0);
  const many = Array.from({ length: ROW_RUN * 4 + 3 }, (_, at) => at);
  const runs = rowRuns(many);
  assertEquals(runs.map((run) => run.length), [ROW_RUN, ROW_RUN, ROW_RUN, ROW_RUN, 3]);
  assertEquals(runs.flat(), many);
  const rows = Array.from({ length: 100 }, (_, at) => ({
    id: `r${at}`,
    order: `V${String(at).padStart(3, "0")}`,
    cells: { name: `Row ${at}` },
  }));
  const html = renderToStaticMarkup(<TableView block={tableBlock({ ...TABLE, rows })} />);
  // Before the page says what is near the screen, the first runs are drawn and the rest held.
  assertEquals(html.match(/data-table-row=/g)?.length, ROW_RUN * FIRST_RUNS);
  assertEquals(html.match(/data-table-run="held"/g)?.length, 5 - FIRST_RUNS);
  assertStringIncludes(html, `height:${ROW_RUN * 36}px`);
});

Deno.test("table card: a text cell's field takes a line for each line break and each width of text", () => {
  assertEquals(fieldLines("", 160), 1);
  assertEquals(fieldLines("Tent", 160), 1);
  assertEquals(fieldLines("Tent\npoles\npegs", 160), 3);
  assertEquals(fieldLines("x".repeat(40), 160), 3);
  assertEquals(fieldLines("x".repeat(1_000), 160), MAX_FIELD_LINES);
  assertEquals(fieldLines("\n".repeat(50), 160), MAX_FIELD_LINES);
  // A column too narrow for a character still gives a line a character.
  assertEquals(fieldLines("abc", 0), 3);
  assertEquals(fieldLines("abc", Number.NaN), 1);
});

Deno.test("table card: a grouped grid counts its runs across its groups, drawing few at once", () => {
  const rows = (count: number) => Array.from({ length: count }, (_, at) => at);
  // Ten groups of 50 rows: three runs each, started where the last group's runs end.
  const groups = Array.from({ length: 10 }, () => ({ rows: rows(50) }));
  const starts = groupRunStarts(groups);
  assertEquals(starts.slice(0, 3), [0, 3, 6]);
  // Only the first FIRST_RUNS runs of the whole grid are drawn first: one group's worth here.
  assertEquals(starts.filter((start) => start < FIRST_RUNS).length, 1);
  assertEquals(groupRunStarts([]), []);
  assertEquals(groupRunStarts([{ rows: [] }, { rows: rows(ROW_RUN + 1) }]), [0, 0]);
});

/**
 * The sample table with two columns past a card's four fields, shown as cards.
 */
const CARDS: TableData = {
  ...TABLE,
  columns: [
    ...TABLE.columns,
    { id: "due", name: "Due", type: "date", order: "V4" },
    { id: "notes", name: "Notes", type: "text", order: "V5" },
  ],
  view: { layout: "cards" },
};

Deno.test("table card: a card is drawn again only when its cells, cover or the columns change", () => {
  const [first] = CARDS.rows;
  assert(first !== undefined);
  // The memo's comparison is the grid's: the same cells in the same columns draw the same.
  assert(sameRowCells(first, { ...first, cells: { ...first.cells } }));
  assertFalse(sameRowCells(first, { ...first, cells: { ...first.cells, name: "Tent" } }));
  const html = renderToStaticMarkup(<TableView block={tableBlock(CARDS)} />);
  // A card is laid out and painted only while it is on screen.
  assertStringIncludes(html, "content-visibility:auto");
  // The first card starts a gap inside the table's outer edge, its border counted.
  assertStringIncludes(html, `padding:${TABLE_CARD_GAP - TABLE_BORDER_WIDTH}px`);
});
