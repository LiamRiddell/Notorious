/**
 * @module
 * Tests for the everyday run's picture plan (#1414): the board of 10,000 stickies imports whole
 * with no two neighbors alike, a picture's size follows its blocks' bounds at 2x or scaled down
 * with the done line saying so and never past 8,192 pixels a side, a block's main color is its
 * fill however much text it holds, and each check names what it finds: a block out of place, a
 * gap painted over, a file written over or left in parts, a second file, a done line for
 * another folder.
 */
// The picture is 10,000 stickies, the stickies plugin's kind, so the plugins' model joins first as
// the app joins it (ADR-0368, ADR-0384).
import "../../../apps/desktop/plugins/modelJoin.ts";
import { assert, assertAlmostEquals, assertEquals, assertStringIncludes } from "@std/assert";
import { importJsonCanvas, MAX_IMPORT_BLOCKS } from "@notorious/model";
import { NUMERIC_EDGES, present } from "#test-kit";
import type { BlockRecord } from "../../smoke/boardSnapshot.ts";
import { pageOf } from "../../smoke/everydayPlan.ts";
import type { Picture } from "../../smoke/pictureFile.ts";
import {
  blockColorProblems,
  type Color,
  colorDistance,
  colorWords,
  doneLineProblem,
  EDGE_TOLERANCE,
  edgeOffset,
  edgeProblems,
  EXPORT_PLANS,
  gapProblems,
  GRID_COLORS,
  GRID_GAP,
  GRID_SIDE,
  gridColor,
  innerRect,
  mainColor,
  type Mapping,
  MAX_PICTURE_SIDE,
  pictureArea,
  pictureMapping,
  pictureSize,
  type Rect,
  SAMPLE_EVERY,
  sampled,
  scaledWords,
  SIDES,
  sizeProblems,
  STICKY_SIDE,
  TAKEN_FILE_TEXT,
  takenProblem,
  tenThousandCanvas,
  windowMapping,
  writtenProblems,
} from "../../smoke/picturePlan.ts";

// The dark theme's colors as the built app painted them on 2 November 2026.
const BOARD: Color = [17, 17, 19];
const NOTE_FILL: Color = [21, 21, 23];
const STICKY_FILL: Color = [42, 34, 16];
const INK: Color = [240, 192, 96];

/**
 * A picture of `width` by `height` in `background`, with each rectangle (in its own pixels)
 * filled in its color, every pixel kept.
 */
function painted(
  width: number,
  height: number,
  background: Color,
  rects: readonly { readonly rect: Rect; readonly color: Color }[],
): Picture {
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inside = rects.findLast(({ rect }) =>
        x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h
      );
      const color = inside?.color ?? background;
      pixels.set([color[0], color[1], color[2], 255], (y * width + x) * 4);
    }
  }
  return { width, height, step: 1, keptWidth: width, keptHeight: height, pixels };
}

/**
 * `rect` on the board as pixels of an image with `mapping`.
 */
function onImage(rect: Rect, mapping: Mapping): Rect {
  return {
    x: Math.round((rect.x - mapping.x) * mapping.scale),
    y: Math.round((rect.y - mapping.y) * mapping.scale),
    w: Math.round(rect.w * mapping.scale),
    h: Math.round(rect.h * mapping.scale),
  };
}

const NOTE: BlockRecord = { id: "note1", kind: "note", text: "Milk", x: 20, y: 0, w: 320, h: 180 };
const STICKY: BlockRecord = {
  id: "sticky1",
  kind: "sticky",
  text: "Call",
  x: 460,
  y: -10,
  w: 200,
  h: 200,
};
const SHAPE: BlockRecord = {
  id: "shape1",
  kind: "shape",
  text: "Budget",
  x: 120,
  y: 340,
  w: 180,
  h: 110,
};

Deno.test("picture plan: the 10,000 stickies import whole, each a sticky in its color", () => {
  const imported = importJsonCanvas(tenThousandCanvas());
  assert(imported.ok, "the file imports");
  assertEquals(imported.blocks.length, GRID_SIDE * GRID_SIDE);
  assertEquals(imported.blocks.length, MAX_IMPORT_BLOCKS, "the most one import adds");
  assert(imported.blocks.every((block) => block.kind === "sticky"));
  assert(imported.blocks.every((block) => block.w === STICKY_SIDE && block.h === STICKY_SIDE));
  const keys = new Set(imported.blocks.map((block) => block.key));
  assertEquals(keys.size, imported.blocks.length, "no two share a key");
  const last = present(imported.blocks.at(-1), "the last sticky");
  assertEquals(last.text, "10000");
  assertEquals(last.x, (GRID_SIDE - 1) * (STICKY_SIDE + GRID_GAP));
});

Deno.test("picture plan: no sticky shares its color with a neighbor", () => {
  for (let row = 0; row < GRID_SIDE; row++) {
    for (let column = 0; column < GRID_SIDE; column++) {
      const color = gridColor(row, column);
      assert(GRID_COLORS.includes(color));
      for (const [down, across] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
        if (column + (across ?? 0) < 0) continue;
        assert(color !== gridColor(row + (down ?? 0), column + (across ?? 0)), `${row} ${column}`);
      }
    }
  }
  // A place that is no grid place still answers a color the plan lists.
  for (const edge of NUMERIC_EDGES) assert(GRID_COLORS.includes(gridColor(edge, edge)));
});

Deno.test("picture plan: a picture's area is the blocks' bounds with 16 units of room", () => {
  assertEquals(pictureArea([NOTE, STICKY, SHAPE]), { x: 4, y: -26, w: 672, h: 492 });
  assertEquals(pictureArea([NOTE, STICKY]), { x: 4, y: -26, w: 672, h: 232 });
  assertEquals(pictureArea([]), null);
  const lost = { ...NOTE, x: Number.NaN };
  assertEquals(pictureArea([lost, STICKY]), { x: 444, y: -26, w: 232, h: 232 });
});

Deno.test("picture plan: the size is the area at the scale, never past 8,192 a side", () => {
  // As the built app wrote the board on 2 November 2026: 1,344 by 984.
  assertEquals(pictureSize({ x: 4, y: -26, w: 672, h: 492 }, 2), { width: 1344, height: 984 });
  const grid = present(pictureArea([
    { ...STICKY, x: 0, y: 0 },
    { ...STICKY, x: 23_760, y: 23_760 },
  ]));
  assertEquals(pictureSize(grid, 2), { width: MAX_PICTURE_SIDE, height: MAX_PICTURE_SIDE });
  const wide = pictureSize({ x: 0, y: 0, w: 40_000, h: 1_000 }, 2);
  assertEquals(wide, { width: MAX_PICTURE_SIDE, height: 205 });
  assertEquals(pictureSize({ x: 0, y: 0, w: 0.1, h: 0.1 }, 2), { width: 1, height: 1 });
});

Deno.test("picture plan: a picture at full scale passes, and one a pixel off does not", () => {
  const area = { x: 4, y: -26, w: 672, h: 492 };
  assertEquals(sizeProblems({ width: 1344, height: 984 }, area, "Exported a.png to C:\\x"), []);
  const off = sizeProblems({ width: 1344, height: 983 }, area, "Exported a.png to C:\\x");
  assertEquals(off.length, 1);
  assertStringIncludes(off[0] ?? "", "not 1344 by 984");
  assertEquals(sizeProblems({ width: 1400, height: 1025 }, area, "").length, 1, "too large");
});

Deno.test("picture plan: a picture scaled down must keep its proportions and say so", () => {
  const area = { x: -16, y: -16, w: 23_792, h: 23_792 };
  const line = `Exported Ten thousand (2).png to C:\\x. ${scaledWords(4915, 4915)} to fit 8,192`;
  // As the built app wrote 10,000 stickies: painted at 8,192, too large to carry, and again.
  assertEquals(sizeProblems({ width: 4915, height: 4915 }, area, line), []);
  const silent = sizeProblems({ width: 4915, height: 4915 }, area, "Exported Ten thousand.png");
  assertStringIncludes(silent[0] ?? "", "does not say the picture was scaled down");
  const squashed = sizeProblems({ width: 4915, height: 3000 }, area, line);
  assertStringIncludes(squashed[0] ?? "", "or that scaled down");
  const past = sizeProblems({ width: 9000, height: 9000 }, area, line);
  assert(past.some((problem) => problem.includes("past 8192 pixels a side")));
});

Deno.test("picture plan: a board point lands on the picture and the window where both show it", () => {
  const area = { x: 4, y: -26, w: 672, h: 492 };
  const picture = pictureMapping(area, 1344);
  assertEquals(onImage({ x: 20, y: 0, w: 320, h: 180 }, picture), { x: 32, y: 52, w: 640, h: 360 });
  const view = { left: 88, top: 132, zoom: 1.5 };
  const window = windowMapping(view, 1.25);
  const page = pageOf(view, { x: 20, y: 0 });
  const pixel = { x: (20 - window.x) * window.scale, y: (0 - window.y) * window.scale };
  assertAlmostEquals(pixel.x, page.x * 1.25);
  assertAlmostEquals(pixel.y, page.y * 1.25);
});

Deno.test("picture plan: a block's main color is its fill, whatever its text covers", () => {
  const mapping = { x: 0, y: 0, scale: 1 };
  // Ink across a third of the block's inside, in three lines: still less than the fill.
  const picture = painted(100, 100, BOARD, [
    { rect: { x: 10, y: 10, w: 80, h: 80 }, color: STICKY_FILL },
    { rect: { x: 10, y: 25, w: 80, h: 6 }, color: INK },
    { rect: { x: 10, y: 45, w: 80, h: 6 }, color: INK },
    { rect: { x: 10, y: 65, w: 80, h: 6 }, color: INK },
  ]);
  const inside = innerRect({ x: 10, y: 10, w: 80, h: 80 });
  assertEquals(mainColor(picture, mapping, inside), STICKY_FILL);
  assertEquals(mainColor(picture, mapping, { x: 500, y: 500, w: 10, h: 10 }), null, "outside");
  assertEquals(mainColor(picture, mapping, { x: 0, y: 0, w: Number.NaN, h: 5 }), null);
  const kept: Picture = { ...picture, step: 4, keptWidth: 25, keptHeight: 25 };
  assert(mainColor(kept, mapping, inside) !== null, "a picture read with a step still answers");
});

Deno.test("picture plan: colors agree within the tolerance and are named as CSS", () => {
  assertEquals(colorDistance([0, 0, 0], [3, 40, 7]), 40);
  assertEquals(colorWords([255, 8, 0]), "#ff0800");
});

Deno.test("picture plan: a clear pixel is clear, never the black its empty channels read as", () => {
  const mapping = { x: 0, y: 0, scale: 1 };
  const clear: Picture = { ...painted(20, 20, BOARD, []), pixels: new Uint8Array(20 * 20 * 4) };
  const answer = mainColor(clear, mapping, { x: 2, y: 2, w: 10, h: 10 });
  assertEquals(answer, [0, 0, 0, 0]);
  assertEquals(colorWords(answer ?? [1, 2, 3]), "clear");
  // A black pixel that is opaque is still black, and it is told apart from a clear one.
  const black = painted(20, 20, [0, 0, 0], []);
  const opaque = mainColor(black, mapping, { x: 2, y: 2, w: 10, h: 10 });
  assertEquals(opaque, [0, 0, 0]);
  assertEquals(colorWords(opaque ?? [1, 2, 3]), "#000000");
  assertEquals(colorDistance([0, 0, 0], [0, 0, 0, 0]), 255);
});

Deno.test("picture plan: a half clear color names its opacity and differs from the opaque one", () => {
  assertEquals(colorWords([255, 8, 0, 128]), "#ff0800 at 50 percent");
  assertEquals(colorWords([255, 8, 0, 255]), "#ff0800");
  assertEquals(colorDistance([10, 10, 10, 100], [10, 10, 10]), 155);
  const mapping = { x: 0, y: 0, scale: 1 };
  const pixels = new Uint8Array(20 * 20 * 4);
  for (let at = 0; at < pixels.length; at += 4) pixels.set([40, 30, 20, 128], at);
  const faint: Picture = { ...painted(20, 20, BOARD, []), pixels };
  assertEquals(mainColor(faint, mapping, { x: 2, y: 2, w: 10, h: 10 }), [40, 30, 20, 128]);
});

/**
 * The note and the sticky painted at `mapping` in `width` by `height`, the sticky moved across by
 * `shift` board units.
 */
function scene(mapping: Mapping, width: number, height: number, shift = 0): Picture {
  return painted(width, height, BOARD, [
    { rect: onImage(NOTE, mapping), color: NOTE_FILL },
    { rect: onImage({ ...STICKY, x: STICKY.x + shift }, mapping), color: STICKY_FILL },
  ]);
}

Deno.test("picture plan: blocks where the window shows them agree, and a moved one does not", () => {
  const area = present(pictureArea([NOTE, STICKY]));
  const exported = { picture: scene(pictureMapping(area, 1344), 1344, 464), mapping: {} };
  const pictureMap = pictureMapping(area, 1344);
  const windowMap = windowMapping({ left: 100, top: 150, zoom: 1.5 }, 1);
  const window = { picture: scene(windowMap, 1280, 800), mapping: windowMap };
  const agreed = blockColorProblems([NOTE, STICKY], { ...exported, mapping: pictureMap }, window);
  assertEquals(agreed, { compared: 2, largest: 0, problems: [] });
  const moved = scene(pictureMap, 1344, 464, 200);
  const found = blockColorProblems([NOTE, STICKY], { picture: moved, mapping: pictureMap }, window);
  assertEquals(found.problems.length, 1);
  assertStringIncludes(found.problems[0] ?? "", "the sticky sticky1 is #111113 in the picture");
  const gone = blockColorProblems([{ ...NOTE, x: 9_000 }], window, window);
  assertStringIncludes(gone.problems[0] ?? "", "is not in the picture");
});

/**
 * A card at `mapping`: its fill, a header line, and three lines of text, moved down by `shift`
 * board units, in `width` by `height`.
 */
function card(mapping: Mapping, width: number, height: number, shift = 0): Picture {
  const at = (rect: Rect) => onImage({ ...rect, y: rect.y + shift }, mapping);
  return painted(width, height, BOARD, [
    { rect: at(NOTE), color: NOTE_FILL },
    { rect: at({ x: 20, y: 50, w: 320, h: 2 }), color: [42, 42, 46] },
    ...[80, 110, 140].map((y) => ({ rect: at({ x: 40, y, w: 120, h: 12 }), color: INK })),
  ]);
}

Deno.test("picture plan: a card's edges sit where the window shows them, a moved one's not", () => {
  const area = present(pictureArea([NOTE]));
  const pictureMap = pictureMapping(area, 704);
  const windowMap = windowMapping({ left: 100, top: 150, zoom: 1.5 }, 1);
  const window = { picture: card(windowMap, 1280, 800), mapping: windowMap };
  const exported = { picture: card(pictureMap, 704, 424), mapping: pictureMap };
  for (const side of SIDES) {
    assertEquals(edgeOffset(exported, NOTE, side), edgeOffset(window, NOTE, side));
  }
  assertEquals(edgeProblems([NOTE], exported, window), { farthest: 0, problems: [] });
  // The dark note is all but the board's color, so only its edges tell where it is.
  const moved = { picture: card(pictureMap, 704, 424, 5), mapping: pictureMap };
  assertEquals(blockColorProblems([NOTE], moved, window).problems, [], "the color cannot tell");
  const found = edgeProblems([NOTE], moved, window);
  assertEquals(found.problems.length, 2, "the top and the bottom edge");
  assertStringIncludes(found.problems[0] ?? "", "the top edge of the note note1");
  const nudged = { picture: card(pictureMap, 704, 424, EDGE_TOLERANCE - 1), mapping: pictureMap };
  assertEquals(edgeProblems([NOTE], nudged, window).problems, [], "within a border's width");
});

Deno.test("picture plan: an image that does not hold a block, or shows it flat, has no edge", () => {
  const mapping = { x: 0, y: 0, scale: 1 };
  const flat = { picture: painted(400, 300, BOARD, []), mapping };
  assertEquals(edgeOffset(flat, NOTE, "left"), null);
  const far = { ...NOTE, x: 9_000 };
  const window = { picture: card(mapping, 400, 300), mapping };
  assertEquals(edgeOffset(window, far, "top"), null);
  const problems = edgeProblems([far], window, window).problems;
  assertEquals(problems.length, SIDES.length);
  assertStringIncludes(problems[0] ?? "", "the picture shows no left edge");
  for (const edge of [Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(edgeOffset(window, { ...NOTE, w: edge }, "right"), null, String(edge));
  }
});

Deno.test("picture plan: the gaps between the stickies show the board", () => {
  const stickies: BlockRecord[] = [0, 1, 2].map((column) => ({
    id: `s${column}`,
    kind: "sticky",
    text: "",
    x: column * (STICKY_SIDE + GRID_GAP),
    y: 0,
    w: STICKY_SIDE,
    h: STICKY_SIDE,
  }));
  const area = present(pictureArea(stickies));
  const mapping = pictureMapping(area, 352);
  const rects = stickies.map((block) => ({ rect: onImage(block, mapping), color: STICKY_FILL }));
  const exported = { picture: painted(352, 116, BOARD, rects), mapping };
  assertEquals(gapProblems(stickies, exported), []);
  const smeared = [...rects, {
    rect: onImage({ x: 200, y: 0, w: 40, h: 200 }, mapping),
    color: INK,
  }];
  const problems = gapProblems(stickies, { picture: painted(352, 116, BOARD, smeared), mapping });
  assertEquals(problems.length, 1);
  assertStringIncludes(problems[0] ?? "", "right of the sticky s0");
});

Deno.test("picture plan: a sample of the stickies is every 37th, and a bad step takes all", () => {
  const all = Array.from({ length: GRID_SIDE * GRID_SIDE }, (_value, index) => index);
  assertEquals(sampled(all, SAMPLE_EVERY).length, Math.ceil(10_000 / SAMPLE_EVERY));
  for (const edge of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(sampled([1, 2, 3], edge), [1, 2, 3], String(edge));
  }
});

Deno.test("picture plan: a taken name is left alone and the export takes the next number", () => {
  assertEquals(EXPORT_PLANS.board.written, "Weekly plan (2).png");
  assertEquals(EXPORT_PLANS.grid.written, "Ten thousand (2).png");
  assertEquals(EXPORT_PLANS.selection.written, EXPORT_PLANS.selection.typed);
  const before = [{ name: "Weekly plan.png", size: TAKEN_FILE_TEXT.length }];
  const after = [...before, { name: "Weekly plan (2).png", size: 70_668 }];
  assertEquals(writtenProblems(before, after, EXPORT_PLANS.board), []);
  assertEquals(takenProblem(TAKEN_FILE_TEXT, EXPORT_PLANS.board), null);
  const over = writtenProblems(
    before,
    [{ name: "Weekly plan.png", size: 70_668 }],
    EXPORT_PLANS.board,
  );
  assert(over.some((problem) => problem.includes("wrote nothing")));
  assert(over.some((problem) => problem.includes("was 60 bytes and is 70668")));
  assertStringIncludes(takenProblem("PNG", EXPORT_PLANS.board) ?? "", "was written over");
  assertStringIncludes(takenProblem(null, EXPORT_PLANS.board) ?? "", "is gone");
});

Deno.test("picture plan: a full disk's part file, a second file or a removed file is named", () => {
  const plan = EXPORT_PLANS.selection;
  const before = [{ name: "old.png", size: 10 }];
  const parted = writtenProblems(before, [
    ...before,
    { name: `${plan.written}.0b6f.part`, size: 4_096 },
  ], plan);
  assert(parted.some((problem) => problem.includes("a part file was left")));
  assert(parted.some((problem) => problem.includes("wrote nothing")));
  const two = writtenProblems(
    [],
    [{ name: plan.written, size: 1 }, { name: "x.png", size: 1 }],
    plan,
  );
  assertStringIncludes(two[0] ?? "", "wrote Weekly plan selection.png, x.png");
  const removed = writtenProblems(before, [{ name: plan.written, size: 1 }], plan);
  assertEquals(removed, ["old.png was there before the export and is gone"]);
});

Deno.test("picture plan: the done line must name the file and the folder exactly", () => {
  const plan = EXPORT_PLANS.board;
  const folder = "C:\\run\\home\\Documents\\Exports";
  assertEquals(doneLineProblem(`Exported ${plan.written} to ${folder}`, plan, folder), null);
  const scaled = `Exported ${plan.written} to ${folder}. ${scaledWords(10, 10)} to fit 8,192`;
  assertEquals(doneLineProblem(scaled, plan, folder), null);
  for (
    const line of [
      `Exported ${plan.typed} to ${folder}`,
      `Exported ${plan.written} to ${folder}2`,
      `Exported ${plan.written} to C:\\elsewhere`,
      "",
      "<script>alert(1)</script>",
    ]
  ) {
    assert(doneLineProblem(line, plan, folder) !== null, line);
  }
});
