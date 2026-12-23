/**
 * @module
 * The Export dialog's request as the board's screen turns it into a command (boardExport.ts,
 * #1735): which blocks a part of the board names, the size a picture of it will have, and the
 * input of `app.board.export`. Hostile blocks and ids are left out or passed on as plain text.
 */
import { assertEquals, assertFalse } from "@std/assert";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import {
  blocksOfArea,
  boardExportInput,
  boundsOfArea,
  firstExportFormat,
} from "../src/boardExport.tsx";
import type { ExportRequest } from "../src/exportDialog.tsx";

/**
 * A block with its defaults filled in.
 */
function block(id: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id,
    kind: "note",
    x: 0,
    y: 0,
    w: 100,
    h: 50,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "a",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * A request with its defaults filled in.
 */
function request(fields: Partial<ExportRequest> = {}): ExportRequest {
  return {
    kind: "picture",
    format: "png",
    folder: "D:\\Out",
    fileName: "Trip.png",
    area: "board",
    frame: null,
    drawn: null,
    look: { scale: 2, theme: "screen", background: "board" },
    comments: false,
    keepColors: false,
    ...fields,
  };
}

Deno.test("a part of the board names its blocks: the selection, a frame, or none for the whole board and a drawn area", () => {
  assertEquals(blocksOfArea("board", null, ["a"]), null);
  assertEquals(blocksOfArea("selection", null, ["a", "b"]), ["a", "b"]);
  assertEquals(blocksOfArea("oneFrame", "f1", ["a"]), ["f1"]);
  assertEquals(blocksOfArea("oneFrame", null, ["a"]), null);
  assertEquals(blocksOfArea("drawn", "f1", ["a"]), null);
});

Deno.test("the size of a part: the board's blocks, the selection's, or a frame and what it holds, each with 16 round it", () => {
  const blocks = [
    block("frame", { kind: "frame", w: 300, h: 300 }),
    block("inside", { parent: "frame", x: 10, y: 10 }),
    block("outside", { x: 1_000 }),
  ];
  assertEquals(boundsOfArea(blocks, "board", null, []), { x: -16, y: -16, w: 1_132, h: 332 });
  assertEquals(boundsOfArea(blocks, "oneFrame", "frame", []), { x: -16, y: -16, w: 332, h: 332 });
  assertEquals(boundsOfArea(blocks, "selection", null, ["outside"]), {
    x: 984,
    y: -16,
    w: 132,
    h: 82,
  });
  // A selection or a frame the board does not hold has no size to tell.
  assertEquals(boundsOfArea(blocks, "selection", null, ["gone"]), null);
  assertEquals(boundsOfArea(blocks, "oneFrame", "gone", []), null);
  assertEquals(boundsOfArea([], "board", null, []), null);
});

Deno.test("hostile: blocks with no place, ids that are inherited names, and a loop in the frames are walked once", () => {
  const blocks = [
    block("nan", { x: Number.NaN }),
    block("a", { parent: "b" }),
    block("b", { parent: "a" }),
  ];
  assertEquals(boundsOfArea(blocks, "oneFrame", "a", [])?.w, 132);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(boundsOfArea(blocks, "selection", null, [word]), null, word);
    assertEquals(blocksOfArea("selection", null, [word]), [word]);
  }
});

Deno.test("the export command's input: the part, the look and the file, only what was chosen", () => {
  const board = "01JB8Q00000000000000000BRD";
  assertEquals(boardExportInput(board, request(), ["s1"]), {
    board,
    format: "png",
    folder: "D:\\Out",
    fileName: "Trip.png",
    scale: 2,
  });
  assertEquals(boardExportInput(board, request({ area: "selection" }), ["s1", "s2"])["blocks"], [
    "s1",
    "s2",
  ]);
  assertEquals(boardExportInput(board, request({ area: "oneFrame", frame: "f1" }), [])["blocks"], [
    "f1",
  ]);
  const drawn = { x: 5, y: 6, w: 70, h: 80 };
  const area = boardExportInput(board, request({ area: "drawn", drawn }), ["s1"]);
  assertEquals(area["area"], drawn);
  assertFalse("blocks" in area);
  // A drawn area chosen but not drawn yet sends none; a width takes the scale's place.
  assertFalse("area" in boardExportInput(board, request({ area: "drawn" }), []));
  const wide = boardExportInput(
    board,
    request({ look: { scale: 2, width: 1_920, theme: "dark", background: "transparent" } }),
    [],
  );
  assertEquals([wide["width"], wide["scale"], wide["theme"], wide["background"]], [
    1_920,
    undefined,
    "dark",
    "transparent",
  ]);
  const text = boardExportInput(
    board,
    request({ look: null, format: "markdown", fileName: null, keepColors: true }),
    [],
  );
  assertEquals(text, { board, format: "markdown", folder: "D:\\Out", keepColors: true });
  assertEquals(boardExportInput(board, request({ comments: true }), [])["comments"], true);
});

Deno.test("a board of 10,000 blocks is sized by walking its frames once, for a selection and for a frame", () => {
  // 100 frames of 99 notes each, one frame inside another: the shape that made a map for every block.
  const blocks: SceneBlock[] = [];
  for (let frame = 0; frame < 100; frame++) {
    blocks.push(block(`f${frame}`, { kind: "frame", x: frame * 500, w: 400, h: 400 }));
    for (let at = 0; at < 99; at++) {
      blocks.push(block(`n${frame}-${at}`, { parent: `f${frame}`, x: frame * 500 + at, y: at }));
    }
  }
  assertEquals(blocks.length, 10_000);
  const started = performance.now();
  const frameSize = boundsOfArea(blocks, "oneFrame", "f7", []);
  const selected = boundsOfArea(blocks, "selection", null, ["f1", "f2", "f3"]);
  const everything = boundsOfArea(blocks, "board", null, []);
  const took = performance.now() - started;
  assertEquals(frameSize?.x, 7 * 500 - 16);
  assertEquals(selected?.x, 500 - 16);
  assertEquals(everything?.x, -16);
  assertFasterThan(took, 250, `three sizes of 10,000 blocks took ${took} ms`);
});

Deno.test("the dialog opens on the format a menu asked for, else the last used, else PNG (#4005)", () => {
  assertEquals(firstExportFormat(undefined, null), "png");
  assertEquals(firstExportFormat(null, null), "png");
  assertEquals(firstExportFormat(null, "canvas"), "canvas");
  assertEquals(firstExportFormat("jpg", "canvas"), "jpg");
});
