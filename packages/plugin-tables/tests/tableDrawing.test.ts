/**
 * @module
 * How the canvas draws a table (#1250, ADR-0331): a plain tile far out; at the middle level of
 * detail its card, its row of names, a line per column and per row it shows (or an outline per
 * row's card), capped so a thousand rows draw no more lines than MAX_DRAWN_ROWS; its title as
 * plain text, or "Table" drawn lighter; and its original size fitting its columns and rows.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { NO_STYLE, type TableData } from "@notorious/model/blocks";
import {
  FALLBACK_THEME,
  rulesOf,
  type SceneBlock,
  type ScenePicture,
  type ShapePen,
} from "@notorious/canvas/plugin";
import { composePage } from "@notorious/app/page";
import { TABLES_PAGE } from "../module.ts";
import { TABLE } from "../model.ts";
import {
  drawnCards,
  MAX_DRAWN_ROWS,
  TABLE_DRAWING,
  TABLE_RADIUS,
  tableCaption,
  tableCovers,
} from "../src/tableDrawing.ts";

// The canvas draws a table by the drawing the plugin hands in here (ADR-0364 addendum); the
// sprite's pictures are the canvas's own test (spritePictures.test.ts).
composePage([TABLES_PAGE]);

/**
 * A table of `rows` rows and two columns, with `fields` over it.
 */
function tableBlock(
  rows: number,
  fields: Partial<SceneBlock> = {},
  view?: TableData["view"],
): SceneBlock {
  // Its rows are keyed in order, each with its first cell named for it.
  const table: TableData = {
    columns: [
      { id: "a", name: "A", type: "text", order: "V1" },
      { id: "b", name: "B", type: "number", order: "V2" },
    ],
    rows: Array.from({ length: rows }, (_, at) => ({
      id: `r${at}`,
      order: `V${String(at).padStart(4, "0")}`,
      cells: { a: `Row ${at}` },
    })),
    ...(view === undefined ? {} : { view }),
  };
  return {
    id: "t",
    kind: "table",
    x: 0,
    y: 0,
    w: 320,
    h: 100_000,
    title: "",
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
 * A pen that counts what it is asked to draw.
 */
function countingPen(): { pen: ShapePen; counts: Record<string, number> } {
  const counts: Record<string, number> = {};
  const note = (name: string) => {
    counts[name] = (counts[name] ?? 0) + 1;
    return pen;
  };
  const pen: ShapePen = {
    rect: () => note("rect"),
    roundRect: () => note("roundRect"),
    circle: () => note("circle"),
    ellipse: () => note("ellipse"),
    poly: () => note("poly"),
    moveTo: () => note("moveTo"),
    lineTo: () => note("lineTo"),
    fill: () => note("fill"),
    stroke: () => note("stroke"),
  };
  return { pen, counts };
}

Deno.test("table drawing: far out a tile, closer its grid, its lines capped", () => {
  const far = countingPen();
  TABLE_DRAWING.drawShape(far.pen, tableBlock(3), 220, FALLBACK_THEME, true);
  assertEquals(far.counts["moveTo"], undefined);
  assertEquals(far.counts["rect"], 1);
  const near = countingPen();
  TABLE_DRAWING.drawShape(near.pen, tableBlock(3), 220, FALLBACK_THEME, false);
  // A line under the title, one between the two columns, and one above each row.
  assertEquals(near.counts["moveTo"], 1 + 1 + 3);
  const huge = countingPen();
  TABLE_DRAWING.drawShape(huge.pen, tableBlock(1_000), 100_000, FALLBACK_THEME, false);
  assertEquals(huge.counts["moveTo"], 1 + 1 + MAX_DRAWN_ROWS);
});

Deno.test("table drawing: the cards layout outlines a card per row, and grouping adds bands", () => {
  const cards = countingPen();
  TABLE_DRAWING.drawShape(
    cards.pen,
    tableBlock(4, { w: 720 }, { layout: "cards" }),
    4_000,
    FALLBACK_THEME,
    false,
  );
  // The card's own rounded box (its fill and its border), then one per row.
  assertEquals(cards.counts["roundRect"], 2 + 4);
  const grouped = countingPen();
  TABLE_DRAWING.drawShape(
    grouped.pen,
    tableBlock(4, {}, { group: "a" }),
    4_000,
    FALLBACK_THEME,
    false,
  );
  // The name row's shade, then a band for each of the four groups.
  assert((grouped.counts["rect"] ?? 0) >= 1 + 4);
});

Deno.test("table drawing: its title as plain text, or Table drawn lighter", () => {
  assertEquals(tableCaption({ title: "" }), { text: "Table", titled: false });
  assertEquals(tableCaption({ title: "  Budget  " }), { text: "Budget", titled: true });
  const plain = TABLE_DRAWING.textLook(tableBlock(0), FALLBACK_THEME).title;
  const titled = TABLE_DRAWING.textLook(tableBlock(0, { title: "Budget" }), FALLBACK_THEME).title;
  assert((plain?.alpha ?? 1) < (titled?.alpha ?? 0));
  // Script-shaped text stays text.
  assertEquals(
    TABLE_DRAWING.textLook(tableBlock(0, { title: "<img onerror=x>" }), FALLBACK_THEME).title?.text,
    "<img onerror=x>",
  );
  assertEquals(TABLE_DRAWING.originalSize(tableBlock(3)), { w: 320, h: 44 + 36 + 3 * 36 + 32 });
  // A click on the selected table reaches its cells (#1409).
  assert(TABLE_DRAWING.clickEdits);
});

Deno.test("table drawing: a table with no data, or a zero height, draws no grid lines past it", () => {
  const empty = countingPen();
  const { table: _table, ...block } = tableBlock(0);
  TABLE_DRAWING.drawShape(empty.pen, block, 116, FALLBACK_THEME, false);
  // Only the line under the title: no columns, so no column line, and no rows.
  assertEquals(empty.counts["moveTo"], 1);
});

/**
 * A cards table whose first `covered` rows each have a picture as their cover, the page's look of
 * each picture being `look`.
 */
function coveredTable(rows: number, covered: number, look: ScenePicture): SceneBlock {
  const base = tableBlock(rows, { w: 720 }, { layout: "cards" });
  const table = base.table;
  assert(table !== undefined);
  const covers = new Map<string, ScenePicture>();
  const withCovers = table.rows.map((row, at) => {
    if (at >= covered) return row;
    const asset = `${at.toString(16).padStart(2, "0").repeat(32)}.png`;
    covers.set(asset, look);
    return { ...row, files: [{ asset, name: `${at}.png`, bytes: 1, cover: true as const }] };
  });
  return { ...base, table: { ...table, rows: withCovers }, covers };
}

Deno.test("table covers: a band on each covered card at every level, the picture over it", async () => {
  const bitmap = await createImageBitmap(new ImageData(4, 3));
  const ready: ScenePicture = { state: "ready", bitmap, url: null, color: 0x336699 };
  const block = coveredTable(4, 2, ready);
  // Far out, each cover's band in its picture's color on the tile.
  const far = countingPen();
  TABLE_DRAWING.drawShape(far.pen, block, 4_000, FALLBACK_THEME, true);
  assertEquals(far.counts["rect"], 1 + 2);
  // At the middle level the bands and an outline per card, and the pictures drawn over them.
  const near = countingPen();
  TABLE_DRAWING.drawShape(near.pen, block, 4_000, FALLBACK_THEME, false);
  assertEquals(near.counts["rect"], 2);
  const places = TABLE_DRAWING.pictures?.(block, 4_000) ?? [];
  assertEquals(places.length, 2);
  assertEquals(places.map((place) => [place.y, place.h]), [[56, 112], [56, 112]]);
  // The same places while the table is drawn again unchanged.
  assert(TABLE_DRAWING.pictures?.(block, 4_000) === places);
  // A cover still loading has its band but no picture yet.
  const loading = coveredTable(2, 2, { state: "loading", bitmap: null, url: null, color: null });
  assertEquals(TABLE_DRAWING.pictures?.(loading, 4_000), []);
  bitmap.close();
});

Deno.test("table covers: capped with the cards, and none for a grid or a table with no covers", () => {
  const look: ScenePicture = { state: "missing", bitmap: null, url: null, color: null };
  const many = coveredTable(1_000, 1_000, look);
  assert(drawnCards(many, 1_000_000).length <= MAX_DRAWN_ROWS);
  const far = countingPen();
  TABLE_DRAWING.drawShape(far.pen, many, 1_000_000, FALLBACK_THEME, true);
  assert((far.counts["rect"] ?? 0) <= 1 + MAX_DRAWN_ROWS);
  assertEquals(TABLE_DRAWING.pictures?.(tableBlock(3), 220), []);
  // A card that does not fit on the table's height is not drawn, nor its cover.
  assertEquals(drawnCards(coveredTable(4, 4, look), 100).length, 0);
});

Deno.test("table drawing: a collapsed table is its tile and its title, and nothing of its data (#1507)", () => {
  const open = countingPen();
  TABLE_DRAWING.drawShape(open.pen, tableBlock(3), 220, FALLBACK_THEME, false);
  const folded = countingPen();
  TABLE_DRAWING.drawShape(
    folded.pen,
    tableBlock(3, { collapsed: true }),
    56,
    FALLBACK_THEME,
    false,
  );
  // The card's own box and nothing over it: no line of the grid, no band.
  assertEquals(folded.counts["moveTo"], undefined);
  assertEquals(folded.counts["lineTo"], undefined);
  assert((open.counts["moveTo"] ?? 0) > 0);
  const cards = countingPen();
  TABLE_DRAWING.drawShape(
    cards.pen,
    tableBlock(4, { w: 720, collapsed: true }, { layout: "cards" }),
    56,
    FALLBACK_THEME,
    false,
  );
  assertEquals(cards.counts["roundRect"], 2, "no outline per row's card");
  // The data is still there to read: drawing it folded changes nothing in the block.
  const block = tableBlock(3, { collapsed: true });
  TABLE_DRAWING.drawShape(countingPen().pen, block, 56, FALLBACK_THEME, false);
  assertEquals(block.table?.rows.length, 3);
});

Deno.test("table drawing: a collapsed table is named from its first cell, and its own title wins (#1507)", () => {
  assertEquals(tableCaption(tableBlock(2, { collapsed: true })), { text: "Row 0", titled: true });
  assertEquals(
    tableCaption(tableBlock(2, { collapsed: true, title: "Kit" })),
    { text: "Kit", titled: true },
  );
  // Open, it keeps its own title or the placeholder: its cells are on show below.
  assertEquals(tableCaption(tableBlock(2)), { text: "Table", titled: false });
  // A table with no rows, or a title of only zero-width marks, has no name from a cell.
  assertEquals(tableCaption(tableBlock(0, { collapsed: true })), { text: "Table", titled: false });
  assertEquals(
    tableCaption(tableBlock(0, { collapsed: true, title: "​‮" })),
    { text: "Table", titled: false },
  );
  // Markup in a cell stays text.
  const hostile = tableBlock(1, { collapsed: true });
  const markup: SceneBlock = {
    ...hostile,
    table: {
      columns: hostile.table?.columns ?? [],
      rows: [{ id: "r", order: "V", cells: { a: "<b onclick=x>" } }],
    },
  };
  assertEquals(tableCaption(markup).text, "<b onclick=x>");
  const look = TABLE_DRAWING.textLook(tableBlock(2, { collapsed: true }), FALLBACK_THEME).title;
  assertEquals(look?.text, "Row 0");
});

Deno.test("table drawing: its chevron is answered only while it is folded, and no cover is drawn folded (#1507)", () => {
  assertEquals(TABLE_DRAWING.collapseToggle, "folded");
  // Its gesture rules come from its definition and its drawing, as every kind's.
  const rules = rulesOf(TABLE, TABLE_DRAWING);
  assertEquals(
    [rules.layer, rules.marquee, rules.minimumSize, rules.resize, rules.joinsFrames],
    [1, "touch", { w: 240, h: 116 }, "grows-with-content", true],
  );
  assertEquals(tableCovers(tableBlock(2, { collapsed: true }), 56), []);
});

Deno.test("table drawing: its corners and its selection line follow the kit's card-radius-board (#1872, V13)", async () => {
  const tokens = await Deno.readTextFile(
    new URL("../../ui/tokens/tokens.css", import.meta.url),
  );
  const token = /--card-radius-board:\s*(\d+)px/.exec(tokens);
  assertEquals(Number(token?.[1]), TABLE_RADIUS, "the table's radius is the token's value");
  assertEquals(
    TABLE_DRAWING.selectionRadius,
    TABLE_RADIUS,
    "the selection line follows the corners",
  );
  const card = await Deno.readTextFile(new URL("../src/tableCard.tsx", import.meta.url));
  assert(!card.includes("borderRadius: 12,"), "the card's own radius is not a hand set 12");
});
