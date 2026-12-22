/**
 * @module
 * The shape's own parts of the model's shared rules (#163, #170, #994, ADR-0218, ADR-0121): it
 * flips and turns, written to Markdown and CSV with its turn and flip; its text takes rich text but
 * no link, its marks carried through JSON Canvas; it takes no swept border; a copied style holds
 * its outline and pastes it on a shape alone; its relationship node
 * is drawn round; and every BPMN outline is carried through JSON Canvas and named in Markdown. The
 * shape's definition is the shapes plugin's (ADR-0368), joined here as the app joins it; the rules
 * themselves are the model's, shown with the shared kinds in its own tests.
 */
import "../modelJoin.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { present } from "#test-kit";
import {
  type Block,
  Board,
  BoardError,
  boardToJsonCanvas,
  boardToMarkdown,
  importJsonCanvas,
  readStyle,
  SHAPE_TYPES,
} from "@notorious/model";
import { copiedStyle, pastePatch } from "@notorious/commands";
import { blockDefinition } from "@notorious/model/blocks";
import { PluginHost } from "@notorious/plugins";
import { SHAPE } from "@notorious/plugin-shapes/model";

/**
 * A board with a shape a holding `text`.
 */
function shapeBoard(text = "Decide"): Board {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "shape", x: 0, y: 0, w: 200, h: 100, text });
  board.commit();
  return board;
}

/**
 * The board's blocks as an export reads them.
 */
function exportOf(board: Board) {
  return {
    name: "Board",
    blocks: [...board.blocks().values()],
    connectors: [],
    results: new Map(),
  };
}

Deno.test("shape rules: it flips and turns, its CSV carrying both and Markdown its turn", () => {
  assertEquals([SHAPE.flips, SHAPE.rotatable], [true, true]);
  const board = shapeBoard();
  board.rotateBlock("a", 30);
  board.flipBlock("a", { flipX: true });
  board.commit();
  const csv = SHAPE.formats.csv;
  assert("row" in csv);
  assertEquals(csv.columns.at(-2), "rotation");
  assertEquals(csv.columns.at(-1), "flip");
  assertEquals(csv.row(present(board.block("a"), "the shape")), [
    "rectangle",
    "Decide",
    "30",
    "horizontal",
  ]);
  const markdown = boardToMarkdown(exportOf(board)).map((file) => file.text).join("\n");
  assert(markdown.includes("- Rectangle, turned 30°"), markdown);
  // JSON Canvas writes the box as stored with its angle and flag, and reads both back.
  const imported = importJsonCanvas(boardToJsonCanvas(exportOf(board)));
  assert(imported.ok);
  const back = imported.blocks.find((block) => block.kind === "shape");
  assertEquals([back?.rotation, back?.flipX, back?.flipY], [30, true, undefined]);
});

Deno.test("shape rules: its text takes rich text but no link, its marks carried through JSON Canvas", () => {
  const board = shapeBoard("hi there");
  const refused = assertThrows(() => board.markText("a", 0, 2, "link", "x.y"), BoardError);
  assertEquals(refused.problem, "bad_block");
  board.markText("a", 0, 2, "color", "red");
  board.commit();
  const file = JSON.parse(boardToJsonCanvas(exportOf(board)));
  assertEquals(file.nodes.find((node: { id: string }) => node.id === "a")?.text, "hi there");
  const imported = importJsonCanvas(JSON.stringify(file));
  assert(imported.ok);
  assertEquals(imported.blocks.find((block) => block.kind === "shape")?.marks, [
    { from: 0, to: 2, mark: "color", value: "red" },
  ]);
});

Deno.test("shape rules: it takes no swept border, refused whole and read as unset", () => {
  assertEquals(SHAPE.style.borderStyle?.choices.includes("turbo"), false);
  assertEquals(readStyle(SHAPE, { borderStyle: "turbo" }).borderStyle, undefined);
  const board = shapeBoard();
  for (const value of ["gradient", "turbo"]) {
    assertThrows(
      () => Reflect.apply(board.setStyle, board, ["a", { borderStyle: value, borderWidth: 3 }]),
      BoardError,
    );
    assertEquals(board.block("a")?.style.borderWidth, undefined, "the whole patch is refused");
  }
});

Deno.test("shape rules: a copied style holds its outline and its own defaults, pasted on a shape alone", () => {
  const style = copiedStyle("shape", { fill: "#1a2b3c", border: "red", shape: "circle" });
  assertEquals([style["fill"], style["border"], style["shape"]], ["#1a2b3c", "red", "circle"]);
  // Fields the shape leaves unset read as the kind's own.
  assertEquals([style["borderStyle"], style["borderWidth"], style["textAlign"]], [
    "solid",
    2,
    "center",
  ]);
  assertEquals(pastePatch("shape", { shape: "circle" }).patch, { shape: "circle" });
  assertEquals(pastePatch("note", { shape: "circle" }).skipped, ["shape"]);
});

Deno.test("shape rules: with the plugin off a stored shape loads, saves, merges and exports as before", () => {
  // The switch hides the shape's tools and draws its placeholder (#1571); its model stays joined.
  const host = new PluginHost();
  host.set("shapes", false);
  assertEquals([host.isEnabled("shapes"), host.isKindEnabled("shape")], [false, false]);
  assert(blockDefinition("shape") === SHAPE, "the definition is the plugin's, whatever the switch");
  const board = shapeBoard();
  board.setStyle("a", { shape: "hexagon", fill: "#ff8800" });
  board.commit();
  const bytes = board.document.exportCanonicalSnapshot();
  const markdownOf = (from: Board) =>
    boardToMarkdown(exportOf(from)).map((file) => file.text).join("\n");
  const markdown = markdownOf(board);
  const canvas = boardToJsonCanvas(exportOf(board));
  const opened = Board.open(board.document);
  assertEquals(
    opened.document.exportCanonicalSnapshot(),
    bytes,
    "a load and a save change nothing",
  );
  assertEquals(boardToJsonCanvas(exportOf(opened)), canvas);
  assertEquals(markdownOf(opened), markdown);
  assert(markdown.includes("- Hexagon: Decide"), markdown);
});

Deno.test("shape rules: its relationship node is drawn round", () => {
  assertEquals(SHAPE.relationshipMarks, ["([", "])"]);
});

/**
 * The BPMN outlines after the twelve basics (#1251).
 */
const ADDED = SHAPE_TYPES.slice(86);

Deno.test("shape rules: BPMN symbols: JSON Canvas carries each outline and imports it back; Markdown names it", () => {
  // One shape of each outline, ids padded so the export keeps their order; the first holds
  // script-shaped text, which must stay text.
  const blocks: Block[] = ADDED.map((name, index) => ({
    id: `s${String(index).padStart(2, "0")}`,
    kind: "shape",
    x: index * 300,
    y: 0,
    w: 200,
    h: 100,
    title: "",
    text: index === 0 ? "<script>alert(1)</script>" : name,
    parent: null,
    collapsed: false,
    style: { shape: name },
    z: "V",
    locked: false,
    lockedBy: null,
  }));
  const board = { name: "Order to cash", blocks, connectors: [], results: new Map() };
  const imported = importJsonCanvas(boardToJsonCanvas(board));
  assert(imported.ok);
  assertEquals(imported.blocks.map((block) => block.style), ADDED.map((shape) => ({ shape })));
  assertEquals(present(imported.blocks[0]).text, "<script>alert(1)</script>", "text stays text");
  const markdown = boardToMarkdown(board).map((file) => file.text).join("\n");
  assert(markdown.includes("- Bpmn task user: bpmn_task_user"), markdown.slice(0, 200));
  assert(markdown.includes("- Bpmn end event terminate"), "every outline is listed by name");
});
