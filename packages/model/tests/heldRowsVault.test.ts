/**
 * @module
 * A vault made with every item the MVP holds back (ADR-0421, docs/mvp.md section 8, #1787) opens,
 * is edited in what remains, exports and round trips: a flipped shape, blocks a layout arranged
 * into a grid, and a style preset the vault holds. A hold takes away the controls and the
 * commands that write these, never a stored byte, so reading, editing the rest, every export and
 * a second open must find the board as it was stored. This file runs the model with no hold, so it
 * proves the stored format only; the hold itself is proven with the features held in
 * `packages/core/tests/heldEveryKind.test.ts`. The default line and the default style each
 * kind took are kept on the device and not in a vault, so they have no fixture here.
 */
import "#sticky-kind";
// The shape is the shapes plugin's kind (ADR-0385), joined here as a stand-in.
import { STAND_IN_SHAPE } from "./shapeStandIn.ts";
import { assert, assertEquals } from "@std/assert";
import {
  Board,
  boardToCsv,
  boardToJsonCanvas,
  boardToMarkdown,
  CrdtDocument,
  importJsonCanvas,
  VaultTree,
} from "../module.ts";

/**
 * A board a layout arranged: four shapes on a grid, one of them flipped each way, and a sticky.
 */
function arranged(): Board {
  const board = Board.create();
  const cells = [[0, 0], [240, 0], [0, 160], [240, 160]] as const;
  cells.forEach(([x, y], at) =>
    board.addBlock({ id: `s${at}`, kind: "shape", x, y, w: 200, h: 120, text: `Step ${at}` })
  );
  board.addBlock({ id: "note", kind: "sticky", x: 520, y: 0, w: 220, h: 200, text: "Keep" });
  board.flipBlock("s0", { flipX: true });
  board.flipBlock("s3", { flipX: true, flipY: true });
  return board;
}

/**
 * What the board reads as: every block by id, with its place, size, text and flips.
 */
function readBoard(board: Board): string {
  return JSON.stringify(
    [...board.blocks().entries()].sort(([first], [second]) => first.localeCompare(second)),
  );
}

/**
 * The board as another device opens it: the stored bytes read into a fresh document.
 */
function reopened(board: Board): Board {
  board.document.commit("saved");
  const document = CrdtDocument.create();
  document.import(board.document.exportSince(null));
  return Board.open(document);
}

/**
 * The export a board gives, as the files and the canvas, for comparing.
 */
function exportsOf(board: Board): { canvas: string; markdown: string; csv: string } {
  const exported = {
    name: "Plan",
    blocks: [...board.blocks().values()],
    connectors: [],
    results: new Map(),
  };
  return {
    canvas: boardToJsonCanvas(exported),
    markdown: JSON.stringify(boardToMarkdown(exported)),
    csv: JSON.stringify(boardToCsv(exported)),
  };
}

Deno.test("held rows: a board with a flip and a layout opens as stored, reads the same twice, and exports the same", () => {
  assert(STAND_IN_SHAPE !== undefined);
  const board = arranged();
  const again = reopened(board);
  assertEquals(readBoard(again), readBoard(board), "opens as stored");
  assertEquals(readBoard(reopened(again)), readBoard(board), "and again");
  assertEquals(again.block("s0")?.flipX, true);
  assertEquals([again.block("s3")?.flipX, again.block("s3")?.flipY], [true, true]);
  assertEquals([again.block("s1")?.x, again.block("s1")?.y], [240, 0], "the layout's places stay");
  assertEquals(exportsOf(again), exportsOf(board), "every export writes the same");
});

Deno.test("held rows: what remains still edits, and the stored flips and places beside it do not move", () => {
  const board = reopened(arranged());
  const before = readBoard(board);
  board.moveBlock("note", 600, 40);
  board.setTitle("note", "Kept");
  board.removeBlock("s2");
  board.addBlock({ id: "new", kind: "sticky", x: 0, y: 400, w: 220, h: 200, text: "Added" });
  const after = reopened(board);
  assertEquals([after.block("note")?.x, after.block("note")?.y], [600, 40]);
  assertEquals(after.block("s2"), undefined);
  assertEquals(after.block("new")?.text, "Added");
  // The flips and the grid places of the blocks nobody touched are exactly as stored.
  for (const id of ["s0", "s1", "s3"]) {
    const was = JSON.parse(before).find(([key]: [string]) => key === id)?.[1];
    assertEquals(JSON.stringify(after.block(id)), JSON.stringify(was), id);
  }
});

Deno.test("held rows: the canvas export round trips a flip and a place, and a hostile flag on a sticky is not read", () => {
  const board = arranged();
  const file = JSON.parse(exportsOf(board).canvas);
  const imported = importJsonCanvas(JSON.stringify(file));
  assert(imported.ok);
  assertEquals(imported.blocks.filter((block) => block.kind === "shape").length, 4);
  const flipped = imported.blocks.filter((block) => block.flipX === true);
  assertEquals(flipped.length, 2, "two shapes read back flipped");
  assertEquals(imported.blocks.length, 5, "every block reads back");
  const sticky = file.nodes.find((node: { id: string }) => node.id === "note");
  sticky.notoriousFlipX = true;
  const hostile = importJsonCanvas(JSON.stringify(file));
  assert(hostile.ok);
  assertEquals(hostile.blocks.find((block) => block.kind === "sticky")?.flipX, undefined);
});

Deno.test("held rows: a vault holding style presets opens with them whole, edits what remains and reads the same on another device", () => {
  const tree = new VaultTree();
  tree.saveStylePreset("calm", "Calm", "shape", { fill: "#2e8b57", border: "none" });
  tree.saveStylePreset("loud", "Loud", "sticky", { fill: "light_yellow" });
  tree.commit();
  const document = CrdtDocument.create();
  document.import(tree.document.exportSince(null));
  const other = new VaultTree(document);
  assertEquals(other.stylePresets(), tree.stylePresets(), "a second open reads the same");
  assertEquals(other.stylePresets().map((preset) => preset.name), ["Calm", "Loud"]);
  // The vault's other content still edits; the presets beside it are untouched.
  other.renameStylePreset("loud", "Louder");
  assertEquals(other.stylePresets().map((preset) => preset.name), ["Calm", "Louder"]);
  assertEquals(other.stylePresets()[0], tree.stylePresets()[0]);
});
