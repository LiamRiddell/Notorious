/**
 * @module
 * Crop mode's geometry (#180, ADR-0124): the whole picture's box behind a cropped image, handles
 * dragged free and keeping a ratio, the crop moved over the picture, the presets, and the crop
 * kept. A crop never leaves the picture or shrinks below a pixel or eight on screen, and a hostile
 * number leaves it as it was.
 */
// The image is the images plugin's kind (ADR-0388); a stand-in shows a picture as it does.
import "./imagesStandIns.ts";
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import type { ImageAsset, ImageCrop } from "@notorious/protocol";
import { cropKey, handlePoint } from "../src/cropMode.tsx";
import {
  CROP_HANDLES,
  cropEdit,
  dragHandle,
  keptCrop,
  minimumCrop,
  moveCrop,
  pictureBox,
  presetCrop,
  presetOf,
  presetRatio,
  sameCrop,
  shapedCrop,
  shareRatio,
  WHOLE_PICTURE,
} from "../src/cropGeometry.ts";

/**
 * A 400 by 300 picture.
 */
const PICTURE: ImageAsset = { asset: `${"ab".repeat(32)}.png`, width: 400, height: 300 };

/**
 * Small minimum sizes, so the drags below are not held back by them.
 */
const MIN = { w: 0.01, h: 0.01 };

/**
 * Checks a crop lies inside the picture and is at least `min` each way.
 */
function expectInside(rect: ImageCrop, min = MIN): void {
  assert(rect.x >= 0 && rect.y >= 0, JSON.stringify(rect));
  assert(rect.x + rect.w <= 1 + 1e-9 && rect.y + rect.h <= 1 + 1e-9, JSON.stringify(rect));
  assert(rect.w >= min.w - 1e-9 && rect.h >= min.h - 1e-9, JSON.stringify(rect));
}

Deno.test("crop geometry: the whole picture's box lies behind the part an image shows", () => {
  assertEquals(pictureBox({ x: 10, y: 20, w: 400, h: 300, image: PICTURE }), {
    x: 10,
    y: 20,
    w: 400,
    h: 300,
  });
  // Its right half shown at 200 by 300: the whole picture is 400 wide, starting 200 to the left.
  const half = { ...PICTURE, crop: { x: 0.5, y: 0, w: 0.5, h: 1 } };
  assertEquals(pictureBox({ x: 10, y: 20, w: 200, h: 300, image: half }), {
    x: -190,
    y: 20,
    w: 400,
    h: 300,
  });
});

Deno.test("crop geometry: the smallest crop is a pixel, the vault's least, and 8 on screen", () => {
  assertEquals(minimumCrop(PICTURE, { w: 800, h: 600 }), { w: 0.01, h: 8 / 600 });
  assertEquals(minimumCrop(PICTURE, { w: 4, h: 3 }), { w: 1, h: 1 }, "tiny on screen");
  const bad = minimumCrop(PICTURE, { w: Number.NaN, h: -1 });
  assertEquals(bad, { w: 1 / 400, h: 1 / 300 }, "a screen size that is no size is ignored");
});

Deno.test("crop geometry: a free handle moves its sides, held inside the picture and the minimum", () => {
  // The right handle 100 px of 400 left: a quarter of the width off.
  assertEquals(dragHandle(WHOLE_PICTURE, "e", { x: -0.25, y: 0 }, MIN, null), {
    x: 0,
    y: 0,
    w: 0.75,
    h: 1,
  });
  const corner = dragHandle(WHOLE_PICTURE, "nw", { x: 0.2, y: 0.1 }, MIN, null);
  assertEquals(corner, { x: 0.2, y: 0.1, w: 0.8, h: 0.9 });
  // Dragged past the picture's edge: clamped there; past the opposite side: held at the minimum.
  assertEquals(dragHandle(corner, "nw", { x: -5, y: -5 }, MIN, null), WHOLE_PICTURE);
  const crushed = dragHandle(corner, "w", { x: 5, y: 0 }, MIN, null);
  assertAlmostEquals(crushed.w, MIN.w);
  assertAlmostEquals(crushed.x, 1 - MIN.w);
  for (const handle of CROP_HANDLES) {
    for (const delta of [{ x: 3, y: -3 }, { x: -0.4, y: 0.7 }, { x: 1e9, y: 1e9 }]) {
      expectInside(dragHandle(corner, handle, delta, MIN, null));
      expectInside(dragHandle(corner, handle, delta, MIN, shareRatio(16 / 9, PICTURE)));
    }
  }
});

Deno.test("crop geometry: a corner or side keeping a ratio keeps it, its opposite still", () => {
  const square = presetCrop("1:1", PICTURE);
  const k = shareRatio(1, PICTURE);
  const grown = dragHandle(square, "se", { x: 0.05, y: 0.4 }, MIN, k);
  assertAlmostEquals(grown.h / grown.w, k, 1e-9);
  assertAlmostEquals(grown.x, square.x, 1e-9, "the opposite corner stays");
  assertAlmostEquals(grown.y, square.y, 1e-9);
  // Grown past the picture: cut back to it, the ratio kept.
  const most = dragHandle(square, "se", { x: 9, y: 9 }, MIN, k);
  assertAlmostEquals(most.h / most.w, k, 1e-9);
  expectInside(most);
  const side = dragHandle(square, "w", { x: -0.05, y: 0 }, MIN, k);
  assertAlmostEquals(side.h / side.w, k, 1e-9);
  assertAlmostEquals(side.x + side.w, square.x + square.w, 1e-9, "the opposite side stays");
  const top = dragHandle(square, "n", { x: 0, y: 0.2 }, MIN, k);
  assertAlmostEquals(top.h / top.w, k, 1e-9);
  assertAlmostEquals(top.y + top.h, square.y + square.h, 1e-9);
});

Deno.test("crop geometry: moving the crop slides it over the picture, never off it", () => {
  const rect = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };
  assertEquals(moveCrop(rect, { x: 0.1, y: -0.1 }), { x: 0.35, y: 0.15, w: 0.5, h: 0.5 });
  assertEquals(moveCrop(rect, { x: 9, y: -9 }), { x: 0.5, y: 0, w: 0.5, h: 0.5 });
  assertEquals(moveCrop(rect, { x: Number.NaN, y: 0 }), rect, "no number, no move");
  assertEquals(dragHandle(rect, "e", { x: Infinity, y: 0 }, MIN, null), rect);
});

Deno.test("crop geometry: a preset is its ratio's largest crop, centered; Free the whole picture", () => {
  // 400 by 300: a square is 300 by 300 in the middle.
  const square = presetCrop("1:1", PICTURE);
  assertAlmostEquals(square.w * 400, 300, 1e-9);
  assertAlmostEquals(square.h, 1);
  assertAlmostEquals(square.x, 0.125, 1e-9);
  // 16:9 is wider than 4:3: the whole width, 225 high in the middle.
  const wide = presetCrop("16:9", PICTURE);
  assertAlmostEquals(wide.w, 1);
  assertAlmostEquals(wide.h * 300, 225, 1e-9);
  assertAlmostEquals(wide.y, (1 - 0.75) / 2, 1e-9);
  assertEquals(presetCrop("4:3", PICTURE), WHOLE_PICTURE, "already 4:3");
  assertEquals(presetCrop("free", PICTURE), WHOLE_PICTURE);
  // Original is the picture's own proportions, which is the whole picture (#1896).
  assertEquals(presetCrop("original", PICTURE), WHOLE_PICTURE);
  // 3:4 is taller than the 4:3 picture: the whole height, 225 across in the middle.
  const portrait = presetCrop("3:4", PICTURE);
  assertAlmostEquals(portrait.h, 1);
  assertAlmostEquals(portrait.w * 400, 225, 1e-9);
  assertAlmostEquals(portrait.x, (1 - 225 / 400) / 2, 1e-9);
  assertEquals(presetRatio("original", PICTURE), 400 / 300);
  assertEquals(presetRatio("free", PICTURE), null);
  assertEquals(presetRatio("3:4", PICTURE), 3 / 4);
});

Deno.test("crop geometry: the whole picture keeps no crop, and crops compare within a hair", () => {
  assertEquals(keptCrop(WHOLE_PICTURE), null);
  assertEquals(keptCrop({ x: 1e-9, y: 0, w: 1 - 1e-9, h: 1 }), null);
  assertEquals(keptCrop({ x: 0.1, y: 0, w: 0.9, h: 1 }), { x: 0.1, y: 0, w: 0.9, h: 1 });
  assert(sameCrop(undefined, WHOLE_PICTURE));
  assert(sameCrop(null, undefined));
  assert(!sameCrop({ x: 0.1, y: 0, w: 0.9, h: 1 }, undefined));
});

Deno.test("crop mode: Enter keeps, Escape and Ctrl+Z leave, other keys are the board's", () => {
  const none = { ctrlKey: false, metaKey: false, shiftKey: false };
  assertEquals(cropKey("Enter", none), "done");
  assertEquals(cropKey("Escape", none), "cancel");
  assertEquals(cropKey("z", { ...none, ctrlKey: true }), "cancel");
  assertEquals(cropKey("Z", { ...none, metaKey: true }), "cancel");
  assertEquals(cropKey("z", { ...none, ctrlKey: true, shiftKey: true }), null, "redo is not undo");
  assertEquals(cropKey("z", none), null);
  assertEquals(cropKey("Delete", none), null);
});

Deno.test("crop mode: each handle sits on its corner or the middle of its side", () => {
  const rect = { x: 10, y: 20, w: 100, h: 50 };
  assertEquals(handlePoint("nw", rect), { x: 10, y: 20 });
  assertEquals(handlePoint("se", rect), { x: 110, y: 70 });
  assertEquals(handlePoint("n", rect), { x: 60, y: 20 });
  assertEquals(handlePoint("w", rect), { x: 10, y: 45 });
});

Deno.test("crop mode: Done is one crop edit, none for the crop the image has", () => {
  const right = { x: 0, y: 0, w: 0.75, h: 1 };
  assertEquals(cropEdit("i1", right, undefined), {
    command: "board.image.crop",
    input: { id: "i1", rect: right },
  });
  assertEquals(cropEdit("i1", right, right), null, "left as it was");
  assertEquals(cropEdit("i1", WHOLE_PICTURE, undefined), null);
  assertEquals(cropEdit("i1", WHOLE_PICTURE, right), {
    command: "board.image.crop",
    input: { id: "i1", rect: null },
  }, "dragged back out to the whole picture keeps no crop");
});

Deno.test("crop geometry: Circle is a square crop that keeps its shape until another preset is chosen (#1896)", () => {
  // The Circle preset is a square of the 400 by 300 picture, 300 across, in the middle.
  assertEquals(presetRatio("circle", PICTURE), 1);
  const square = presetCrop("circle", PICTURE);
  assertAlmostEquals(square.w * 400, 300, 1e-9);
  assertAlmostEquals(square.h * 300, 300, 1e-9);
  // The shape is the preset's: Circle names it, every other preset takes it away.
  assertEquals(shapedCrop(square, "circle"), { ...square, shape: "circle" });
  assertEquals(shapedCrop({ ...square, shape: "circle" }, "free"), square);
  assertEquals(shapedCrop({ ...square, shape: "circle" }, "1:1"), square);
  assertEquals(presetOf({ ...square, shape: "circle" }), "circle");
  assertEquals(presetOf(square), "free");
  assertEquals(presetOf(undefined), "free");
});

Deno.test("crop geometry: a circle is a crop even over the whole picture, and differs from the rectangle (#1896)", () => {
  const whole = { ...WHOLE_PICTURE, shape: "circle" as const };
  assertEquals(keptCrop(whole), whole, "a square picture's circle keeps its crop");
  assertEquals(keptCrop(WHOLE_PICTURE), null);
  assert(!sameCrop(whole, WHOLE_PICTURE));
  assert(sameCrop(whole, whole));
  assertEquals(cropEdit("i1", whole, undefined), {
    command: "board.image.crop",
    input: { id: "i1", rect: whole },
  });
  assertEquals(cropEdit("i1", whole, whole), null);
  // Going back to the rectangle of the whole picture removes the crop.
  assertEquals(cropEdit("i1", WHOLE_PICTURE, whole), {
    command: "board.image.crop",
    input: { id: "i1", rect: null },
  });
});
