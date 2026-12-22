/**
 * @module
 * A table that folds (#1507, ADR-0189): collapsed, its card is the kit's folded header with its
 * title (its own, else its first cell with text in it), the count of its rows, the chevron and
 * the activity dot, and none of its rows; its toolbar offers Collapse or Expand and none of the
 * tools that read rows it does not show; and its menu offers the same row as a note's. Hostile
 * text (markup, zero-width and direction marks, a table of 100,000 cells, no rows, no columns)
 * reads as text, quickly.
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { NO_STYLE, type TableData } from "@notorious/model/blocks";
import type { SelectionView } from "@notorious/app/plugin";
import { TableView } from "../src/tableCard.tsx";
import { heldIn, tableIn } from "../src/tableMenus.ts";
import { TABLE_VIEW } from "../src/tableView.ts";
import { composePage } from "@notorious/app/page";
import { TABLES_PAGE } from "../module.ts";
import { assertFasterThan } from "#test-kit";

// The menus read whether a block holds a table from its kind's definition, which the plugin
// hands in here (ADR-0368).
composePage([TABLES_PAGE]);

const ZERO_WIDTH = String.fromCodePoint(0x200b);
const RIGHT_TO_LEFT_OVERRIDE = String.fromCodePoint(0x202e);

const KIT: TableData = {
  columns: [
    { id: "name", name: "Name", type: "text", order: "V1" },
    { id: "kg", name: "Weight", type: "number", order: "V2" },
  ],
  rows: [
    { id: "r1", order: "V1", cells: { name: "<script>alert(1)</script>", kg: "2.4" } },
    { id: "r2", order: "V2", cells: { name: "Stove", kg: "1.1" } },
    { id: "r3", order: "V3", cells: {} },
  ],
};

/**
 * A table block holding `table`, with `fields` over it.
 */
function tableBlock(table: TableData, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "kit",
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

/**
 * A table of one text column whose rows hold `names`.
 */
function named(...names: string[]): TableData {
  return {
    columns: [{ id: "name", name: "Name", type: "text", order: "V1" }],
    rows: names.map((name, at) => ({
      id: `r${at}`,
      order: `V${String(at).padStart(4, "0")}`,
      cells: { name },
    })),
  };
}

/**
 * The folded header drawn for `table`, collapsed with `title`.
 */
function folded(table: TableData, title = "", activity = false): string {
  return renderToStaticMarkup(
    <TableView block={tableBlock(table, { collapsed: true, title })} activity={activity} />,
  );
}

/**
 * The heading the kit draws, or null while it draws its "Untitled table" placeholder.
 */
function headingOn(html: string): string | null {
  if (/nui-item__title[^>]*data-empty="true"/.test(html)) return null;
  return /class="nui-inline-text__text"[^>]*>([^<]*)</.exec(html)?.[1] ?? null;
}

/**
 * The summary the kit draws on the right of the folded header.
 */
function summaryOn(html: string): string | null {
  return /class="nui-item__summary[^"]*"[^>]*>([^<]*)</.exec(html)?.[1] ?? null;
}

Deno.test("table fold: collapsed, the card is the kit's folded header with its title and row count", () => {
  const html = folded(KIT, "Kit");
  assertStringIncludes(html, 'data-slot="table-block"');
  assertStringIncludes(html, 'data-state="closed"');
  assertEquals(headingOn(html), "Kit");
  assertEquals(summaryOn(html), "3 rows");
  // None of its rows, names, cells or the cell layer is drawn.
  for (
    const gone of ["data-table-row", "data-table-header", "data-table-card", "data-table-cells"]
  ) {
    assertFalse(html.includes(gone), gone);
  }
  assertFalse(html.includes("<script"), "markup in a cell is never markup");
  // Open, it is the grid as before.
  const open = renderToStaticMarkup(<TableView block={tableBlock(KIT)} />);
  assertStringIncludes(open, "data-table-card");
  assertFalse(open.includes('data-slot="table-block"'));
});

Deno.test("table fold: the activity dot shows on a folded table only", () => {
  assertFalse(folded(KIT).includes("nui-item__activity"));
  const dotted = folded(KIT, "Kit", true);
  assertStringIncludes(dotted, "nui-item__activity");
  assertStringIncludes(dotted, "Changed since you looked");
  const open = renderToStaticMarkup(<TableView block={tableBlock(KIT)} activity />);
  assertFalse(open.includes("nui-item__activity"), "an open table has its content on show");
  // The view's body hands the dot on, as the scene hands it to the card layer.
  const Body = TABLE_VIEW.card.Body;
  const body = renderToStaticMarkup(
    <Body block={tableBlock(KIT, { collapsed: true })} results={[]} activity />,
  );
  assertStringIncludes(body, "nui-item__activity");
});

Deno.test("table fold: with no title it is named from its first cell, and its own title wins", () => {
  assertEquals(headingOn(folded(named("Tent"))), "Tent");
  assertEquals(headingOn(folded(named("Tent"), "Kit")), "Kit");
  assertEquals(headingOn(folded(named("", "  ", "Stove"))), "Stove");
  assertEquals(headingOn(folded(named("a".repeat(500)))), "a".repeat(80));
  assertEquals(
    headingOn(folded(named(`${RIGHT_TO_LEFT_OVERRIDE}Tent${ZERO_WIDTH}pole`))),
    "Tentpole",
  );
});

Deno.test("table fold: a table with no rows, no columns or only unreadable cells says it is untitled", () => {
  for (
    const table of [
      { columns: [], rows: [] },
      named(),
      named("", ZERO_WIDTH, `${RIGHT_TO_LEFT_OVERRIDE}${ZERO_WIDTH}`),
    ]
  ) {
    const html = folded(table);
    assertEquals(headingOn(html), null);
    assertStringIncludes(html, "Untitled table");
  }
  assertEquals(summaryOn(folded({ columns: [], rows: [] })), "0 rows");
  // A title of only zero-width marks counts as none.
  assertEquals(headingOn(folded(named("Tent"), `${ZERO_WIDTH}${RIGHT_TO_LEFT_OVERRIDE}`)), "Tent");
});

Deno.test("table fold: markup in a title or a cell is drawn as text", () => {
  const markup = "<img src=x onerror=alert(1)>";
  const fromCell = folded(named(markup));
  assertStringIncludes(fromCell, "&lt;img src=x onerror=alert(1)&gt;");
  assertFalse(fromCell.includes("<img"));
  const fromTitle = folded(named("x"), markup);
  assertStringIncludes(fromTitle, "&lt;img src=x onerror=alert(1)&gt;");
  assertFalse(fromTitle.includes("<img"));
});

Deno.test("table fold: the row count reads one row, and counts the rows a filter hides", () => {
  assertEquals(summaryOn(folded(named("a"))), "1 row");
  assertEquals(summaryOn(folded(named(...Array.from({ length: 1_000 }, () => "a")))), "1,000 rows");
  const filtered: TableData = {
    ...named("a", "b", "c", "d", "e"),
    view: { filters: [{ column: "name", test: "is", value: "nothing" }] },
  };
  assertEquals(summaryOn(folded(filtered)), "5 rows");
});

Deno.test("table fold: a folded table of 100,000 cells draws one small header and no row", () => {
  const columns = Array.from({ length: 50 }, (_, at) => ({
    id: `c${at}`,
    name: `C${at}`,
    type: "text" as const,
    order: `V${String(at).padStart(3, "0")}`,
  }));
  const cells = Object.fromEntries(columns.map((column) => [column.id, "x"]));
  const big: TableData = {
    columns,
    rows: Array.from({ length: 2_000 }, (_, at) => ({ id: `r${at}`, order: `V${at}`, cells })),
  };
  const started = performance.now();
  const html = folded(big);
  assertEquals(headingOn(html), "x");
  assertFalse(html.includes("data-table-row"));
  assert(html.length < 20_000, "the header is small whatever the table holds");
  assertFasterThan(performance.now() - started, 500, "the time limit");
});

Deno.test("table fold: a collapsed table is no table to the toolbar's menus, and holds no cell", () => {
  const closed: SelectionView = {
    blocks: [tableBlock(KIT, { collapsed: true })],
    cell: { table: "kit", row: "r1", column: "name" },
  };
  assertEquals(tableIn(closed), null);
  assertEquals(heldIn(closed), null);
  assert(tableIn({ blocks: [tableBlock(KIT)] }) !== null);
});
