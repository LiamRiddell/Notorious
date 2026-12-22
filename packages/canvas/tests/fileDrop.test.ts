/**
 * The outline files dragged over the board are drawn as (fileDrop.ts): FILE_DROP_SIZE on screen
 * centered on the point, the part of a block they go into, nothing for a quiet drop (a block
 * dragged from the rail), and a zoom that is not above zero read as 1. Hostile: points and zooms
 * that are no numbers.
 */
import { assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { FILE_DROP_SIZE, fileDropOutline, sameFileDrop } from "../src/fileDrop.ts";

Deno.test("file drop: the outline is centered on the point at one size on screen", () => {
  assertEquals(fileDropOutline({ point: { x: 100, y: 100 }, frame: null }, 1), {
    x: 100 - FILE_DROP_SIZE.w / 2,
    y: 100 - FILE_DROP_SIZE.h / 2,
    w: FILE_DROP_SIZE.w,
    h: FILE_DROP_SIZE.h,
  });
  const far = fileDropOutline({ point: { x: 0, y: 0 }, frame: null }, 0.5);
  assertEquals([far?.w, far?.h], [FILE_DROP_SIZE.w * 2, FILE_DROP_SIZE.h * 2]);
});

Deno.test("file drop: a part of a block they go into is the outline, a quiet drop has none", () => {
  const into = { x: 1, y: 2, w: 30, h: 40 };
  assertEquals(fileDropOutline({ point: { x: 9, y: 9 }, frame: null, into }, 2), into);
  assertEquals(fileDropOutline({ point: { x: 9, y: 9 }, frame: "f", quiet: true }, 2), null);
  assertEquals(fileDropOutline(null, 1), null);
});

Deno.test("file drop: a zoom that is no number above zero reads as one", () => {
  for (const edge of NUMERIC_EDGES) {
    if (edge > 0 && Number.isFinite(edge)) continue;
    const outline = fileDropOutline({ point: { x: 0, y: 0 }, frame: null }, edge);
    assertEquals(outline?.w, FILE_DROP_SIZE.w);
  }
});

Deno.test("file drop: two drops are the same when point, frame, part and quiet agree", () => {
  const drop = { point: { x: 1, y: 1 }, frame: "f" };
  assertEquals(sameFileDrop(drop, { ...drop }), true);
  assertEquals(sameFileDrop(drop, { ...drop, quiet: true }), false);
  assertEquals(sameFileDrop(drop, null), false);
});
