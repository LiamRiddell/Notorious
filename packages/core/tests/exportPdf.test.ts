/**
 * @module
 * Exporting a board as a PDF (#236, ADR-0206): which pages (a frame each, in the order of frames,
 * the rest of a selection on one page, the board's own frames when nothing is named), the file's
 * name, each page painted in turn and one PDF written through the export worker, and the core
 * refusing a board no window shows or one with nothing to paint. Hostile: frames on a loop of
 * parents, prototype words as ids, a window that refuses a page, and too many pages. A page
 * larger than one picture is painted in tiles that cover it exactly (#236).
 */
import { boardInProject } from "./projectKit.ts";
import { assert, assertEquals, assertInstanceOf, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { encodeBase64 } from "@std/encoding";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import {
  exportPdfToFolder,
  MAX_PAGE_TILES,
  PAGE_PADDING,
  pageArea,
  type PageBlock,
  pageTiles,
  paintPdf,
  pdfFileName,
  pdfPages,
  PictureRefusal,
} from "../src/exportPicture.ts";
import { MAX_PAGE_SIDE, MAX_PDF_PAGES } from "../src/pdfPictures.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { follow } from "../testing.ts";

/**
 * A block for the pages: a frame unless another kind is given.
 */
function block(id: string, fields: Partial<PageBlock> = {}): PageBlock {
  return { id, kind: "frame", parent: null, x: 0, y: 0, w: 100, h: 100, ...fields };
}

Deno.test("pdfPages: each frame named is a page in the order of frames, the rest on one page", () => {
  const blocks = [
    block("a", { y: 0 }),
    block("b", { y: 900, frameOrder: "V1" }),
    block("c", { y: 2000 }),
    block("inner", { parent: "a" }),
    block("s1", { kind: "sticky", parent: "a" }),
    block("s2", { kind: "sticky", y: 5000 }),
    block("s3", { kind: "sticky", y: 6000 }),
  ];
  // b has a place, so it comes first; a nested frame and a held sticky go on their frame's page.
  assertEquals(pdfPages(blocks, ["a", "b", "inner", "s1", "s2"]), [["b"], ["a"], ["s2"]]);
  assertEquals(pdfPages(blocks, ["inner"]), [["inner"]], "a nested frame named on its own");
  assertEquals(pdfPages(blocks, ["s2", "s3"]), [["s2", "s3"]], "no frame: one page");
  // None named: the board's own frames, in order; never a nested one.
  assertEquals(pdfPages(blocks, null), [["b"], ["a"], ["c"]]);
  assertEquals(pdfPages([block("n", { kind: "note" })], null), [["n"]], "no frame: the board");
  assertEquals(pdfPages([], null), []);
  assertEquals(pdfPages(blocks, ["gone"]), []);
});

Deno.test("pdfPages: the frame fixture, a clip, a cover and a nested frame, is one page per top level frame (#1893)", () => {
  // The same shape as the model's frame export fixture: Plan clips and holds Cover (a cover over a
  // note) and Nested (holding a sticky); Slide is a 16:9 frame beside it.
  const blocks = [
    block("plan", { y: 0 }),
    block("cover", { parent: "plan" }),
    block("secret", { kind: "note", parent: "cover" }),
    block("nested", { parent: "plan" }),
    block("deep", { kind: "sticky", parent: "nested" }),
    block("slide", { y: 2000, w: 1920, h: 1080 }),
  ];
  // The cover and the clip are painted by the window, so a page is the frame alone.
  assertEquals(pdfPages(blocks, null), [["plan"], ["slide"]]);
  assertEquals(pdfPages(blocks, ["cover"]), [["cover"]], "a covered frame named on its own");
  assertEquals(pdfPages(blocks, ["plan", "nested"]), [["plan"]], "a nested frame rides its frame");
});

Deno.test("pdfPages: hostile: a loop of parents and prototype words as ids", async () => {
  const loop = [block("x", { parent: "y" }), block("y", { parent: "x" })];
  assertEquals(pdfPages(loop, ["x", "y"]), []);
  await expectPrototypeUntouched(() => {
    const words = PROTOTYPE_WORDS.map((word, index) => block(word, { y: index * 1000 }));
    assertEquals(pdfPages(words, null).length, PROTOTYPE_WORDS.length);
  });
});

Deno.test("pdfFileName: the typed name, else the board's name made safe", () => {
  assertEquals(pdfFileName("Trip budget", null), "Trip budget.pdf");
  assertEquals(pdfFileName("Trip budget", "Mine.PDF"), "Mine.PDF");
  assertEquals(pdfFileName("Trip budget", "Mine.png"), "Trip budget.pdf");
  assertEquals(pdfFileName("..", null), "Untitled.pdf");
  assertEquals(pdfFileName("LPT1", null), "_LPT1.pdf");
});

/**
 * The CRC-32 PNG chunks carry.
 */
function crc32(bytes: Uint8Array): number {
  let crc = ~0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

/**
 * A one-pixel PNG, as a window paints it.
 */
async function onePixel(): Promise<Uint8Array> {
  // Each chunk is its length, its type, its data and the CRC of type and data; the picture is a
  // header, one IDAT of one filtered row, and the end.
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(Uint8Array.from(type, (character) => character.charCodeAt(0)), 4);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const header = new Uint8Array(13);
  new DataView(header.buffer).setUint32(0, 1);
  new DataView(header.buffer).setUint32(4, 1);
  header[8] = 8;
  header[9] = 6;
  const raw = new Blob([Uint8Array.from([0, 10, 20, 30, 255])]).stream()
    .pipeThrough(new CompressionStream("deflate"));
  const idat = new Uint8Array(await new Response(raw).arrayBuffer());
  const parts = [
    Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", idat),
    chunk("IEND", new Uint8Array(0)),
  ];
  const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

/**
 * A core with a vault holding `Board 0` with frames `f1` and `f2`, a bridge, and a folder outside
 * the vault to export into.
 */
async function withBoard(
  run: (core: AppCore, bridge: PageBridge, board: string, out: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-pdf-" }));
  const out = join(root, "Exports");
  await Deno.mkdir(out);
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: root },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    await core.createVault("Pictures", join(root, "Documents"));
    const created = await boardInProject(core, "Board 0");
    assert(created.board !== null);
    await run(core, bridge, created.board, out);
  } finally {
    bridge.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test("export pdf: each page painted in turn and one PDF written, then numbered", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-pdf-" }));
  try {
    const png = await onePixel();
    const asked: string[][] = [];
    const paint = (blocks: readonly string[], scale: number) => {
      asked.push([...blocks]);
      const image = { data: encodeBase64(png), width: 1, height: 1, scale, scaledDown: false };
      return Promise.resolve({ ok: true as const, image });
    };
    for (const expected of ["Trip.pdf", "Trip (2).pdf"]) {
      const result = await exportPdfToFolder({
        folder: root,
        boardName: "Trip",
        fileName: null,
        pages: [["f1"], ["f2", "s1"]],
        scale: 2,
        paint,
      });
      assertEquals(result.written, [expected]);
      const text = new TextDecoder("latin1").decode(await Deno.readFile(join(root, expected)));
      assert(text.startsWith("%PDF-1.4"));
      assert(text.includes("/Count 2"));
    }
    assertEquals(asked, [["f1"], ["f2", "s1"], ["f1"], ["f2", "s1"]]);
    // A page the window scaled down says so in the done line.
    const scaled = await exportPdfToFolder({
      folder: root,
      boardName: "Trip",
      fileName: "Mine.pdf",
      pages: [["f1"]],
      scale: 2,
      paint: () =>
        Promise.resolve({
          ok: true as const,
          image: { data: encodeBase64(png), width: 1, height: 1, scale: 1, scaledDown: true },
        }),
    });
    assertEquals(scaled.written, ["Mine.pdf"]);
    assertEquals(scaled.note, "One page was painted at a lower scale to fit");
    // A window that refuses a page writes nothing more.
    const refused = await assertRejects(() =>
      exportPdfToFolder({
        folder: root,
        boardName: "Gone",
        fileName: null,
        pages: [["f1"]],
        scale: 2,
        paint: () => Promise.resolve({ ok: false as const, code: "missing", message: "none" }),
      })
    );
    assertInstanceOf(refused, PictureRefusal);
    assertEquals(refused.reason, "missing");
    const tooMany = await assertRejects(() =>
      exportPdfToFolder({
        folder: root,
        boardName: "Many",
        fileName: null,
        pages: Array.from({ length: MAX_PDF_PAGES + 1 }, () => ["f1"]),
        scale: 2,
        paint,
      })
    );
    assertInstanceOf(tooMany, PictureRefusal);
    assertEquals(tooMany.reason, "too_large");
    assertEquals([...Deno.readDirSync(root)].map((entry) => entry.name).toSorted(), [
      "Mine.pdf",
      "Trip (2).pdf",
      "Trip.pdf",
    ]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("export pdf: no window, or nothing to paint, writes nothing", async () => {
  await withBoard(async (core, bridge, board, out) => {
    const none = await assertRejects(() => core.exportBoardPdf(board, out, null, ["n1"], 2));
    assertInstanceOf(none, PictureRefusal);
    assertEquals(none.reason, "no_board");
    await follow(bridge, `board/${board}`);
    const empty = await assertRejects(() => core.exportBoardPdf(board, out, null, null, 2));
    assertInstanceOf(empty, PictureRefusal);
    assertEquals(empty.reason, "missing");
    assertEquals([...Deno.readDirSync(out)], []);
  });
});

Deno.test("pageArea: a page's blocks and what they hold, with room round them", () => {
  const blocks = [
    block("f", { x: 100, y: 200, w: 400, h: 300 }),
    block("s", { kind: "sticky", parent: "f", x: 450, y: 450, w: 200, h: 200 }),
    block("far", { kind: "sticky", x: 9_000, y: 9_000 }),
  ];
  assertEquals(pageArea(blocks, ["f"]), {
    x: 100 - PAGE_PADDING,
    y: 200 - PAGE_PADDING,
    w: 550 + PAGE_PADDING * 2,
    h: 450 + PAGE_PADDING * 2,
  });
  assertEquals(pageArea(blocks, ["gone"]), null);
  assertEquals(pageArea([block("n", { x: Number.NaN })], ["n"]), null);
});

Deno.test("pageTiles: tiles cover the page exactly, each within one picture", () => {
  // 10,000 units at 2 pixels a unit is 20,000 pixels: three tiles across, two down.
  const area = { x: -50, y: 10, w: 10_000, h: 6_000 };
  const plan = pageTiles(area, 2);
  assertEquals(plan.scale, 2);
  assertEquals(plan.tiles.length, 3 * 2);
  for (const tile of plan.tiles) {
    assert(Math.max(tile.w, tile.h) * plan.scale <= MAX_PAGE_SIDE + 1e-9);
  }
  const covered = plan.tiles.reduce((sum, tile) => sum + tile.w * tile.h, 0);
  assertEquals(Math.round(covered), area.w * area.h);
  assertEquals(plan.tiles[0], { x: -50, y: 10, w: 4_096, h: 4_096 });
  // A page so large that too many tiles would be needed is painted at a lower scale.
  const huge = pageTiles({ x: 0, y: 0, w: 1_000_000, h: 1_000 }, 3);
  assert(huge.scale < 3);
  assert(huge.tiles.length <= MAX_PAGE_TILES + 8, `${huge.tiles.length} tiles`);
});

Deno.test("export pdf: a frame wider than one picture is painted in tiles on one page", async () => {
  const png = await onePixel();
  const asked: unknown[] = [];
  const pdf = await paintPdf({
    boardName: "Wide",
    pages: [["wide"], ["small"]],
    areas: [{ x: 0, y: 0, w: 9_000, h: 100 }, { x: 0, y: 0, w: 100, h: 100 }],
    scale: 2,
    paint: (blocks, scale, area) => {
      asked.push(area === undefined ? [blocks, scale] : [blocks, scale, area.x, area.w]);
      const image = { data: encodeBase64(png), width: 1, height: 1, scale, scaledDown: false };
      return Promise.resolve({ ok: true as const, image });
    },
  });
  // 9,000 units at 2 pixels is 18,000 pixels: three tiles of 4,096 units, the last 808.
  assertEquals(asked, [
    [["wide"], 2, 0, 4_096],
    [["wide"], 2, 4_096, 4_096],
    [["wide"], 2, 8_192, 808],
    [["small"], 2],
  ]);
  assertEquals(pdf.pages, 2);
  assertEquals(pdf.scaledDown, 0);
  const text = new TextDecoder("latin1").decode(pdf.bytes);
  assert(text.includes("/Im2 "), "three pictures on the wide page");
  assert(text.includes("/MediaBox [0 0 6750 75]"), "the wide page at its board size");
});
