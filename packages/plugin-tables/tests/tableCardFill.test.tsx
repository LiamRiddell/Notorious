/**
 * @module
 * A table's card is opaque near the board (#1597): with no fill chosen it is drawn on the kit's
 * card color, as the canvas draws it, so the blocks under it never show through its rows; a fill
 * chosen from the palette or as a custom color, and a fill of none, draw as chosen.
 */
import "#plugin-words";
import { assert, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { type BlockStyle, NO_STYLE, type TableData } from "@notorious/model/blocks";
import { TableView } from "../src/tableCard.tsx";

const TABLE: TableData = {
  columns: [{ id: "name", name: "Name", type: "text", order: "V1" }],
  rows: [{ id: "r1", order: "V1", cells: { name: "Tent" } }],
};

/**
 * The card's own style attribute, for a table with `style`.
 */
function cardStyleOf(style: BlockStyle): string {
  const block: SceneBlock = {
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
    style,
    locked: false,
    lockedBy: null,
    table: TABLE,
  };
  const html = renderToStaticMarkup(<TableView block={block} />);
  const card = /<div[^>]*data-table-card="t"[^>]*>/.exec(html)?.[0] ?? "";
  const found = /style="([^"]*)"/.exec(card);
  assert(found !== null, html.slice(0, 300));
  return found[1] ?? "";
}

Deno.test("table card fill: no fill chosen draws the kit's card color", () => {
  assertStringIncludes(cardStyleOf(NO_STYLE), "background:var(--card)");
});

Deno.test("table card fill: a chosen fill, a custom color and none draw as chosen", () => {
  const yellow = cardStyleOf({ fill: "light_yellow" });
  assertStringIncludes(yellow, "background:var(--board-color-light-yellow)");
  assert(!yellow.includes("var(--card)"), "the chosen fill replaces the card color");
  assertStringIncludes(cardStyleOf({ fill: "#123456" }), "background:#123456");
  assertStringIncludes(cardStyleOf({ fill: "none" }), "background:transparent");
});

Deno.test("table card fill: hostile: a fill that is not a color keeps the card color", () => {
  for (const fill of ["url(javascript:alert(1))", "__proto__", "red;position:fixed", ""]) {
    const style = cardStyleOf({ fill });
    assertStringIncludes(style, "background:var(--card)", fill);
    assert(!style.includes("javascript") && !style.includes("position:fixed"), fill);
  }
});
