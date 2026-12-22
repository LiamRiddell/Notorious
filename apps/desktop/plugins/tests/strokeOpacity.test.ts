/**
 * @module
 * A drawing's opacity on a real board (#1899, ADR-0458): `board.block.style` takes 0.1 to 1 and
 * resets it with null, refuses a value outside it, not a number or text by name with nothing half
 * written, and no other kind takes it; the bar's choices plan one style change; and the CSV row
 * names the theme's ink. Proved with the app's composition, which joins the drawings plugin first.
 */
import "../modelJoin.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { Board, BoardError } from "@notorious/model";
import { createRegistry } from "@notorious/commands";
import { COLOR_TOKENS } from "@notorious/ui";
import { STROKE } from "@notorious/plugin-drawings/model";

/**
 * A board with one drawing d.
 */
function boardWith(style: Record<string, unknown> = {}): Board {
  const board = Board.create();
  board.addBlock({
    id: "d",
    kind: "stroke",
    x: 10,
    y: 10,
    w: 104,
    h: 12,
    points: [2, 4, 0.5, 102, 10, 0.5],
    style: { pen: "pen", ...style },
  });
  board.commit();
  return board;
}

Deno.test("board.block.style: a drawing's opacity is set, reset and refused on the board", () => {
  const board = boardWith();
  board.setStyle("d", { strokeOpacity: 0.5 });
  assertEquals(board.block("d")?.style.strokeOpacity, 0.5);
  board.setStyle("d", { strokeOpacity: null });
  assertEquals(board.block("d")?.style.strokeOpacity, undefined);
  for (const bad of [0.05, 1.5, NaN]) {
    const error = assertThrows(() => board.setStyle("d", { strokeOpacity: bad }), BoardError);
    assertEquals(error.problem, "bad_style", String(bad));
  }
  assertEquals(board.block("d")?.style.strokeOpacity, undefined, "nothing half written");
});

Deno.test("the bar and the registry run as one change: the tool and the opacity set on the board", () => {
  const board = boardWith();
  const registry = createRegistry([]);
  const style = registry.get("board.block.style");
  assert(style?.kind === "edit");
  for (const patch of [{ pen: "highlighter" }, { strokeOpacity: 0.6 }]) {
    const input = style.input.read({ ids: ["d"], patch }, "input");
    const operations = style.plan(input, board, { board: null });
    assertEquals(operations.length, 1);
  }
});

Deno.test("export: a drawing's CSV row names the ink from the theme token", () => {
  const csv = STROKE.formats.csv;
  assert("row" in csv);
  const block = boardWith({ borderWidth: 4 }).block("d");
  assert(block !== undefined);
  assertEquals(csv.row(block).slice(0, 3), ["pen", COLOR_TOKENS.foreground.light, "4"]);
});
Deno.test("board.block.style: no other kind takes a drawing's opacity", () => {
  // No other kind takes it, so a sticky is refused by the field's name.
  const board = Board.create();
  board.addBlock({ id: "s", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  const error = assertThrows(() => board.setStyle("s", { strokeOpacity: 0.5 }), BoardError);
  assertEquals(error.problem, "bad_style");
});
