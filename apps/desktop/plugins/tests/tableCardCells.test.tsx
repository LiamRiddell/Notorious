/**
 * @module
 * The tables plugin's card as the board's cell editor holds it (#1409, #1428, ADR-0331), with the
 * app's composition: the selected cell is outlined where it sits and only on its own table, each
 * column type opens its own editor, a held card is outlined whole with its field marked, an open
 * card's field has its column's editor, and held far out the grid's lines and the cards' outlines
 * are drawn alone. The table's add tool sends `board.table.add` at the click. The card is the one
 * the plugin hands the page (`TABLE_KIND`), and the cells are the plugin's board editor (`TableCells`).
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { cardPlaces, NO_STYLE, type TableData } from "@notorious/model/blocks";
import { addBlock } from "@notorious/app";
import { TableCellsContext } from "@notorious/app/plugin";
import { TABLE_KIND, TableCells } from "@notorious/plugin-tables";
import { PAGE_PLUGIN_PACKAGES } from "../page.ts";
import { composePage } from "@notorious/app/page";

// The add tool and the card read the table's view through the page's composition.
composePage(PAGE_PLUGIN_PACKAGES);

/**
 * The table's view, as the plugin hands it to the page.
 */
const TABLE_VIEW = TABLE_KIND.view;

/**
 * The table's card, drawn as the card layer draws it.
 */
function TableView(props: { readonly block: SceneBlock }) {
  const Body = TABLE_VIEW.card.Body;
  return <Body block={props.block} results={[]} />;
}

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

Deno.test("table view: its add tool sends board.table.add at the click", () => {
  assert(TABLE_VIEW.tool !== null);
  assertEquals(TABLE_VIEW.tool.key, "Y");
  const added = addBlock("table", { x: 240, y: 110 }, [], "t9");
  assertEquals(added.calls, [
    { command: "board.table.add", input: { id: "t9", x: 0, y: 0, dataset: true } },
  ]);
});

/**
 * The board's cells over one table block, with cell `cell` selected, for a card to draw.
 */
function cellsOn(block: SceneBlock, cell: { row: string; column: string }): TableCells {
  const cells = new TableCells({
    block: (id) => id === block.id ? block : undefined,
    refusesWrite: () => false,
    sayLocked: () => {},
    pin: () => {},
    selection: () => [block.id],
    select: () => {},
    leaveOtherEdits: () => {},
    run: () => Promise.resolve({ ok: true, seq: 1 }),
    seq: () => 0,
    say: () => {},
    copy: () => {},
    refusal: (outcome) => outcome.message,
    focusBoard: () => {},
    later: () => () => {},
  });
  cells.select(block.id, cell);
  return cells;
}

/**
 * The card of `block` drawn with `cells`.
 */
function drawnWith(block: SceneBlock, cells: TableCells | null): string {
  return renderToStaticMarkup(
    <TableCellsContext.Provider value={cells}>
      <TableView block={block} />
    </TableCellsContext.Provider>,
  );
}

Deno.test("table card: the selected cell is outlined where it sits, and only on its own table", () => {
  const block = tableBlock(TABLE);
  assertFalse(drawnWith(block, null).includes("data-table-cells"));
  const cells = cellsOn(block, { row: "r2", column: "kg" });
  const html = drawnWith(block, cells);
  assertStringIncludes(html, 'data-table-cell-row="r2"');
  assertStringIncludes(html, 'data-table-cell-column="kg"');
  assertStringIncludes(html, "data-table-cell-outline");
  // Inside the border, under the title, the names and the first row; after the 160 of Name.
  assertStringIncludes(html, "left:161px");
  assertStringIncludes(html, `top:${1 + 44 + 36 + 36}px`);
  assertStringIncludes(html, "Selected cell: Weight, row 2");
  assertFalse(drawnWith({ ...block, id: "other" }, cells).includes("data-table-cells"));
});

Deno.test("table card: each column type opens the editor that fits it", () => {
  const block = tableBlock({
    ...TABLE,
    columns: [
      ...TABLE.columns,
      { id: "due", name: "Due", type: "date", order: "V4" },
      { id: "who", name: "Owner", type: "person", order: "V5" },
      { id: "url", name: "Link", type: "link", order: "V6" },
    ],
  });
  const editorOf = (column: string) => {
    const cells = cellsOn(block, { row: "r1", column });
    assert(cells.edit("end"));
    return drawnWith(block, cells);
  };
  assertStringIncludes(editorOf("name"), "<textarea");
  assertStringIncludes(editorOf("name"), "&lt;script&gt;");
  assertStringIncludes(editorOf("kg"), 'inputMode="decimal"');
  assertStringIncludes(editorOf("due"), 'placeholder="YYYY-MM-DD"');
  assertStringIncludes(editorOf("url"), 'inputMode="url"');
  const choice = editorOf("status");
  assertStringIncludes(choice, 'role="combobox"');
  assertStringIncludes(choice, 'role="listbox"');
  assertStringIncludes(choice, 'value="Done"');
  assertEquals(choice.match(/role="option"/g)?.length, 3);
  assertStringIncludes(editorOf("who"), 'data-table-cell-editor="person"');
});

Deno.test("table card: held far out, the grid's lines are drawn alone, in a handful of elements", () => {
  const rows = Array.from({ length: 1_000 }, (_, at) => ({
    id: `r${at}`,
    order: `V${String(at).padStart(4, "0")}`,
    cells: { name: `<b>${at}</b>` },
  }));
  const block = tableBlock({ ...TABLE, rows });
  const cells = cellsOn(block, { row: "r0", column: "name" });
  assertFalse(cells.drawsFar(block.id));
  cells.zoomed(0.1);
  assert(cells.drawsFar(block.id));
  assertFalse(cells.drawsFar("other"));
  const html = drawnWith(block, cells);
  assertStringIncludes(html, 'data-table-far-rows="1000"');
  assertFalse(html.includes("data-table-row="));
  assertFalse(html.includes("&lt;b&gt;"));
  // Each column's line, and the selected cell still outlined where it sits.
  assertEquals(html.match(/background:var\(--border\)/g)?.length, TABLE.columns.length);
  assertStringIncludes(html, "data-table-cell-outline");
  cells.zoomed(1);
  assertFalse(cells.drawsFar(block.id));
  cells.zoomed(Number.NaN);
  assertFalse(cells.drawsFar(block.id));
});

Deno.test("table card: a held card is outlined whole with its field marked, in the toolbar's words (#1428)", () => {
  const block = tableBlock(CARDS);
  const cells = cellsOn(block, { row: "r2", column: "kg" });
  const html = drawnWith(block, cells);
  assertStringIncludes(html, 'data-table-cell-layout="cards"');
  assertStringIncludes(html, 'data-table-cell-row="r2"');
  assertStringIncludes(html, "data-table-cell-outline");
  assertStringIncludes(html, "data-table-card-field-mark");
  assertStringIncludes(html, "Selected cell: Weight, row 2");
  // The second card sits a card and a gap from the first, a gap in from the table's edge.
  const [place] = cardPlaces(CARDS, block.w).filter((each) => each.row.id === "r2");
  assert(place !== undefined);
  assertStringIncludes(html, `left:${place.x}px;top:${place.y}px;width:${place.w}px`);
  assertFalse(html.includes("data-table-card-caption"));
  assertFalse(drawnWith({ ...block, id: "other" }, cells).includes("data-table-cells"));
});

Deno.test("table card: an open card's field has the editor of its column, a far column named above it", () => {
  const block = tableBlock(CARDS);
  const near = cellsOn(block, { row: "r1", column: "kg" });
  assert(near.edit("end"));
  const nearby = drawnWith(block, near);
  assertStringIncludes(nearby, 'data-table-cell-editor="number"');
  assertStringIncludes(nearby, 'inputMode="decimal"');
  assertFalse(nearby.includes("data-table-card-caption"));
  const far = cellsOn(block, { row: "r1", column: "notes" });
  assert(far.edit("end"));
  const under = drawnWith(block, far);
  assertStringIncludes(under, 'data-table-cell-editor="text"');
  assertStringIncludes(under, "data-table-card-caption");
  assertStringIncludes(under, ">Notes<");
  // The editor sits just under the card, where its line is.
  const place = cardPlaces(CARDS, block.w)[0];
  assert(place !== undefined);
  assertStringIncludes(under, `top:${place.h}px`);
});

Deno.test("table card: held far out, the cards are outlines alone with their covers' places", () => {
  const rows = Array.from({ length: 300 }, (_, at) => ({
    id: `r${at}`,
    order: `V${String(at).padStart(4, "0")}`,
    cells: { name: `<b>${at}</b>` },
    ...(at === 0
      ? {
        files: [{ asset: `${"b".repeat(64)}.png`, name: "b.png", bytes: 1, cover: true as const }],
      }
      : {}),
  }));
  const block = tableBlock({ ...CARDS, rows });
  const cells = cellsOn(block, { row: "r0", column: "name" });
  const near = drawnWith(block, cells);
  assertStringIncludes(near, "&lt;b&gt;0&lt;/b&gt;");
  assertEquals(near.match(/data-table-row-card=/g)?.length, 300);
  cells.zoomed(0.1);
  const far = drawnWith(block, cells);
  assertEquals(far.match(/data-table-row-card=/g)?.length, 300);
  assertFalse(far.includes("&lt;b&gt;"));
  assertStringIncludes(far, "data-table-cell-outline");
});
