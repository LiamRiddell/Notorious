/**
 * @module
 * Label sizes and colors in the model (#108, ADR-0211): a label's `size` and `color` are set an
 * edit at a time and each default stored as none; a size off the whole numbers from 6 to 96, the
 * color `none`, a name that is no palette color's and anything that is not a color are refused by
 * name; stored values this build cannot read read as the defaults; two replicas changing the size
 * and the color keep both; and a fragment and JSON Canvas carry them, an import dropping a color
 * the board does not take.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import {
  Board,
  BoardError,
  boardToJsonCanvas,
  CrdtDocument,
  fragmentOf,
  importJsonCanvas,
  readFragment,
} from "../module.ts";
import { plainFragmentSource } from "../fragment.ts";
import { loroOf } from "../src/crdt.ts";
import { labelColor, labelSize } from "../src/labelLook.ts";

/**
 * A board of two notes and a connector `ab` between them carrying label `l1`, "yes", at the middle.
 */
function labeled(): Board {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 200, h: 100, title: "Plan" });
  board.addBlock({ id: "b", kind: "note", x: 400, y: 0, w: 200, h: 100, title: "Book" });
  board.addConnector("ab", "a", "b", "", undefined, {
    labels: [{ id: "l1", text: "yes", position: 0.5 }],
  });
  board.commit();
  return board;
}

/**
 * Label `l1`'s stored map.
 */
function storedLabel(board: Board): LoroMap {
  const connector = loroOf(board.document).getMap("connectors").get("ab");
  assert(connector instanceof LoroMap);
  const labels = connector.get("labels");
  assert(labels instanceof LoroMap);
  const label = labels.get("l1");
  assert(label instanceof LoroMap);
  return label;
}

/**
 * Label `l1` as the board reads it.
 */
function read(board: Board) {
  return board.connector("ab")?.labels?.[0];
}

Deno.test("label look: size and color set a field at a time, each default stored as none", () => {
  const board = labeled();
  board.setConnectorLabel("ab", "l1", { size: 24 });
  board.setConnectorLabel("ab", "l1", { color: "#FF0000" });
  assertEquals(read(board), { id: "l1", text: "yes", position: 0.5, size: 24, color: "#ff0000" });
  board.setConnectorLabel("ab", "l1", { color: "blue" });
  assertEquals(read(board)?.color, "blue", "a palette name");
  // Back to the defaults: nothing stored, the label reads as before sizes.
  board.setConnectorLabel("ab", "l1", { size: 13, color: "auto" });
  assertEquals(read(board), { id: "l1", text: "yes", position: 0.5 });
  assertEquals([storedLabel(board).get("size"), storedLabel(board).get("color")], [
    undefined,
    undefined,
  ]);
  // The edges of the range are taken.
  board.setConnectorLabel("ab", "l1", { size: 6 });
  board.setConnectorLabel("ab", "l1", { size: 96 });
  assertEquals(read(board)?.size, 96);
});

Deno.test("hostile: a size or color the board cannot take is refused by name, nothing written", () => {
  const board = labeled();
  const refused = (fields: Record<string, unknown>) =>
    assertThrows(() => board.setConnectorLabel("ab", "l1", fields), BoardError).problem;
  // Sizes off the whole numbers from 6 to 96.
  for (const size of [5, 97, 12.5, "13", null, ...NUMERIC_EDGES.filter((edge) => edge !== 6)]) {
    if (typeof size === "number" && Number.isInteger(size) && size >= 6 && size <= 96) continue;
    assertEquals(refused({ size }), "bad_number", `size ${String(size)}`);
  }
  // None would hide the text; a name that is no palette color's; text that is no color.
  for (const color of ["none", "chartreuse", "rgb(1,2,3)", "#12345", "url(x)", "#ff0000aa", 3]) {
    assertEquals(refused({ color }), "bad_style", `color ${String(color)}`);
  }
  for (const word of PROTOTYPE_WORDS) assertEquals(refused({ color: word }), "bad_style", word);
  assertEquals(read(board), { id: "l1", text: "yes", position: 0.5 }, "nothing written");
  // An add carrying a color the board does not take is refused whole.
  const error = assertThrows(() =>
    board.addConnector("ab2", "a", "b", "", undefined, {
      labels: [{ id: "l1", text: "x", position: 0.5, color: "none" }],
    }), BoardError);
  assertEquals(error.problem, "bad_style");
});

Deno.test("hostile: stored sizes and colors this build cannot read read as the defaults", () => {
  const board = labeled();
  const label = storedLabel(board);
  for (const [size, color] of [[200, "none"], [12.5, "chartreuse"], ["24", 7], [Number.NaN, ""]]) {
    label.set("size", size);
    label.set("color", color);
    assertEquals(read(board), { id: "l1", text: "yes", position: 0.5 }, `${size} ${color}`);
  }
  assertEquals([labelSize(13), labelSize(0), labelColor("#ABC"), labelColor("auto")], [
    13,
    undefined,
    "#aabbcc",
    "auto",
  ]);
});

Deno.test("label look: two replicas changing the size and the color both keep theirs", () => {
  const one = labeled();
  const copy = CrdtDocument.create();
  copy.import(one.document.exportSince(null));
  const other = Board.open(copy);
  one.setConnectorLabel("ab", "l1", { size: 18 });
  other.setConnectorLabel("ab", "l1", { color: "red" });
  one.commit();
  other.commit();
  one.document.import(other.document.exportSince(null));
  other.document.import(one.document.exportSince(null));
  assertEquals(read(one), { id: "l1", text: "yes", position: 0.5, size: 18, color: "red" });
  assertEquals(read(other), read(one), "both replicas agree");
});

Deno.test("label look: a fragment and JSON Canvas carry size and color; an import drops a bad color", () => {
  const board = labeled();
  board.setConnectorLabel("ab", "l1", { size: 24, color: "red" });
  board.commit();
  const made = fragmentOf(
    plainFragmentSource([...board.blocks().values()], [...board.connectors().values()]),
    ["a", "b"],
    null,
  );
  assert(made.ok);
  const back = readFragment(JSON.parse(JSON.stringify(made.fragment)));
  assert(back.ok);
  const carried = back.fragment.connectors[0]?.labels?.[0];
  assertEquals([carried?.size, carried?.color], [24, "red"]);
  // JSON Canvas: a sized label is written in notoriousLabels, which an import reads back.
  const file = JSON.parse(boardToJsonCanvas({
    name: "Board",
    blocks: [...board.blocks().values()],
    connectors: [...board.connectors().values()],
    results: new Map(),
  }));
  assertEquals(file.edges[0].notoriousLabels.length, 1);
  const imported = importJsonCanvas(JSON.stringify(file));
  assert(imported.ok);
  const label = imported.connectors[0]?.labels?.[0];
  assertEquals([label?.size, label?.color], [24, "red"]);
  // A file whose label names a color the board does not take reads in the theme's color.
  file.edges[0].notoriousLabels[0].color = "none";
  const kept = importJsonCanvas(JSON.stringify(file));
  assert(kept.ok);
  assertEquals(kept.connectors[0]?.labels?.[0]?.color, undefined);
  assertEquals(kept.connectors[0]?.labels?.[0]?.size, 24);
});
