/**
 * @module
 * The camera of an end strip (endStripRefit.ts): the width bound zoom, the board point kept at the
 * middle of the room left, the selection kept in view, the zoom floor, and inputs that are not
 * numbers.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { MIN_ZOOM, screenToBoard } from "../src/camera.ts";
import { endShift, isWidthBound, KEEP_MARGIN, refitCamera } from "../src/endStripRefit.ts";

const NONE = { selection: null, content: null };

Deno.test("refit: the kept margin is chrome-inset, 8 pixels", () => {
  assertEquals(KEEP_MARGIN, 8);
});

Deno.test("refit: a width bound view zooms by the new width over the old", () => {
  const camera = { x: 10, y: 20, zoom: 0.67 };
  const refit = refitCamera(
    camera,
    { offset: 0, width: 1000 },
    { offset: 0, width: 716 },
    600,
    NONE,
  );
  assertAlmostEquals(refit.zoom, 0.67 * 0.716, 1e-9);
});

Deno.test("refit: a height bound view keeps its zoom", () => {
  const content = { x: 0, y: 0, w: 100, h: 900 };
  const refit = refitCamera(
    { x: 0, y: 0, zoom: 1 },
    { offset: 0, width: 1000 },
    { offset: 0, width: 600 },
    600,
    { selection: null, content },
  );
  assertEquals(refit.zoom, 1);
});

Deno.test("refit: the board point at the middle of the old view goes to the middle of the room left", () => {
  const camera = { x: 120, y: -40, zoom: 1.5 };
  const to = { offset: 0, width: 640 };
  const before = screenToBoard(camera, { x: 500, y: 300 });
  const refit = refitCamera(camera, { offset: 0, width: 1000 }, to, 600, NONE);
  const after = screenToBoard(refit, { x: 320, y: 300 });
  assertAlmostEquals(after.x, before.x, 1e-9);
  assertAlmostEquals(after.y, before.y, 1e-9);
});

Deno.test("refit: a right to left strip puts the old middle at the middle of the room after it", () => {
  const camera = { x: 0, y: 0, zoom: 1 };
  const to = { offset: 400, width: 600 };
  const before = screenToBoard(camera, { x: 500, y: 300 });
  const refit = refitCamera(camera, { offset: 0, width: 1000 }, to, 600, NONE);
  const after = screenToBoard(refit, { x: 700, y: 300 });
  assertAlmostEquals(after.x, before.x, 1e-9);
});

Deno.test("refit: a selection that fits is kept inside the room first", () => {
  const selection = { x: 900, y: 100, w: 50, h: 50 };
  const refit = refitCamera(
    { x: 0, y: 0, zoom: 1 },
    { offset: 0, width: 1000 },
    { offset: 0, width: 500 },
    600,
    { selection, content: null },
  );
  const left = (selection.x - refit.x) * refit.zoom;
  assert(left >= KEEP_MARGIN - 1e-9);
  assert(left + selection.w * refit.zoom <= 500 - KEEP_MARGIN + 1e-9);
});

Deno.test("refit: a selection too big for the room keeps its start in view", () => {
  const selection = { x: 100, y: 100, w: 5000, h: 100 };
  const refit = refitCamera(
    { x: 0, y: 0, zoom: 1 },
    { offset: 0, width: 1000 },
    { offset: 0, width: 500 },
    600,
    { selection, content: null },
  );
  assertAlmostEquals((selection.x - refit.x) * refit.zoom, KEEP_MARGIN, 1e-9);
});

Deno.test("refit: the zoom never goes below the board's minimum", () => {
  const refit = refitCamera(
    { x: 0, y: 0, zoom: MIN_ZOOM },
    { offset: 0, width: 1000 },
    { offset: 0, width: 100 },
    600,
    NONE,
  );
  assertEquals(refit.zoom, MIN_ZOOM);
});

Deno.test("refit: a widening goes back up in the same ratio", () => {
  const camera = { x: 0, y: 0, zoom: 0.5 };
  const narrow = refitCamera(
    camera,
    { offset: 0, width: 1000 },
    { offset: 0, width: 600 },
    600,
    NONE,
  );
  const back = refitCamera(
    narrow,
    { offset: 0, width: 600 },
    { offset: 0, width: 1000 },
    600,
    NONE,
  );
  assertAlmostEquals(back.zoom, 0.5, 1e-9);
});

Deno.test("refit: numbers that are not numbers leave the camera as it is", () => {
  const camera = { x: 1, y: 2, zoom: 1 };
  const good = { offset: 0, width: 500 };
  for (
    const bad of [
      { offset: Number.NaN, width: 500 },
      { offset: 0, width: Infinity },
      { offset: 0, width: 0 },
      { offset: -5, width: 500 },
    ]
  ) {
    assertEquals(refitCamera(camera, good, bad, 600, NONE), camera);
    assertEquals(refitCamera(camera, bad, good, 600, NONE), camera);
  }
  assertEquals(refitCamera(camera, good, good, 0, NONE), camera);
  assertEquals(refitCamera({ x: Number.NaN, y: 0, zoom: 1 }, good, good, 600, NONE).y, 0);
  const selection = { x: Number.NaN, y: 0, w: 1, h: 1 };
  assertEquals(refitCamera(camera, good, good, 600, { selection, content: null }).zoom, 1);
});

Deno.test("refit: width bound is read from the content's shape, and no content is width bound", () => {
  assert(isWidthBound(null, { width: 1000, height: 600 }));
  assert(isWidthBound({ x: 0, y: 0, w: 0, h: 0 }, { width: 1000, height: 600 }));
  assert(isWidthBound({ x: 0, y: 0, w: 2000, h: 100 }, { width: 1000, height: 600 }));
  assert(!isWidthBound({ x: 0, y: 0, w: 100, h: 2000 }, { width: 1000, height: 600 }));
});

Deno.test("endShift: the start's move in board units, and nothing for what is not a distance", () => {
  assertEquals(endShift(400, 2), 200);
  assertEquals(endShift(0, 2), 0);
  assertEquals(endShift(Number.NaN, 2), 0);
  assertEquals(endShift(400, 0), 0);
  assertEquals(endShift(400, -1), 0);
});

Deno.test("refit: every block that was in view stays in view when the strip takes the start side (#3095)", () => {
  // Blocks fill the old view from its start to its end; the strip takes 300 of 1000 at the start,
  // as in a right to left language.
  const content = { x: 0, y: 100, w: 1000, h: 200 };
  const from = { offset: 0, width: 1000 };
  const to = { offset: 300, width: 700 };
  const refit = refitCamera({ x: 0, y: 0, zoom: 1 }, from, to, 600, { selection: null, content });
  const left = (content.x - refit.x) * refit.zoom;
  const right = left + content.w * refit.zoom;
  assert(left >= to.offset - 1e-9, `the leftmost block starts at ${left}, under the strip`);
  assert(right <= to.offset + to.width + 1e-9, `the rightmost block ends at ${right}`);
});

Deno.test("refit: a width bound view at the end strip zooms to the room, and its blocks keep the margins (left to right)", () => {
  const content = { x: 0, y: 100, w: 1000, h: 200 };
  const from = { offset: 0, width: 1000 };
  const to = { offset: 0, width: 700 };
  const camera = { x: 0, y: 0, zoom: 1 };
  const refit = refitCamera(camera, from, to, 600, { selection: null, content });
  // 1000 pixels of blocks into the room less a margin each side: 684 of 700.
  assertAlmostEquals(refit.zoom, (700 - 2 * KEEP_MARGIN) / 1000, 1e-9);
  const left = (content.x - refit.x) * refit.zoom;
  assertAlmostEquals(left, KEEP_MARGIN, 1e-9);
});

Deno.test("refit: a height bound view whose blocks are wider than the room zooms out to fit them (#3095, ADR-0629)", () => {
  // 800 wide, 900 tall in a 1000 by 600 view: bound by its height, so the old rule kept the zoom
  // and the strip's 300 pixels cropped it (800 pixels into 700).
  const content = { x: 100, y: -150, w: 800, h: 900 };
  const from = { offset: 0, width: 1000 };
  const to = { offset: 0, width: 700 };
  const refit = refitCamera({ x: 0, y: 0, zoom: 1 }, from, to, 600, { selection: null, content });
  assertAlmostEquals(refit.zoom, (700 - 2 * KEEP_MARGIN) / 800, 1e-9);
  const left = (content.x - refit.x) * refit.zoom;
  const right = left + content.w * refit.zoom;
  assert(left >= -1e-9 && right <= 700 + 1e-9, `the blocks span ${left} to ${right}`);
  // Centered in the room.
  assertAlmostEquals((left + right) / 2, 350, 1e-9);
});

Deno.test("refit: blocks that already fit the room leave the zoom and the pivot as they were", () => {
  const content = { x: 300, y: 0, w: 300, h: 900 };
  const from = { offset: 0, width: 1000 };
  const to = { offset: 0, width: 700 };
  const camera = { x: 0, y: 0, zoom: 1 };
  const withContent = refitCamera(camera, from, to, 600, { selection: null, content });
  const without = refitCamera(camera, from, to, 600, NONE);
  assertEquals(withContent.zoom, 1);
  assertEquals(withContent, refitCamera(camera, from, to, 600, { selection: null, content }));
  assert(without.zoom <= 1);
});

Deno.test("refit: blocks wider than the whole view are fit as far as they were in view, never above the old zoom", () => {
  const to = { offset: 300, width: 700 };
  const from = { offset: 0, width: 1000 };
  const wide = { x: 0, y: 0, w: 9000, h: 9000 };
  const refit = refitCamera({ x: 0, y: 0, zoom: 1 }, from, to, 600, {
    selection: null,
    content: wide,
  });
  // The 1000 pixels in view go into the room less its margins.
  assertAlmostEquals(refit.zoom, (700 - 2 * KEEP_MARGIN) / 1000, 1e-9);
  assert(refit.zoom <= 1);
  for (
    const content of [
      { x: Number.NaN, y: 0, w: 10, h: 10 },
      { x: 0, y: 0, w: Infinity, h: 10 },
      { x: 0, y: 0, w: 0, h: 10 },
      { x: 0, y: 0, w: -5, h: 10 },
      { x: 5000, y: 0, w: 10, h: 10 },
    ]
  ) {
    const kept = refitCamera({ x: 0, y: 0, zoom: 1 }, from, to, 600, { selection: null, content });
    assert([kept.x, kept.y, kept.zoom].every(Number.isFinite), JSON.stringify(content));
  }
});

Deno.test("refit: a room with no space for the margins, or a view of no height, changes no zoom for the blocks", () => {
  const from = { offset: 0, width: 1000 };
  const content = { x: 0, y: 0, w: 1000, h: 200 };
  const camera = { x: 0, y: 0, zoom: 1 };
  // A room of 10 pixels cannot hold two margins of 8; the zoom is the width bound one.
  const tiny = refitCamera(camera, from, { offset: 0, width: 10 }, 600, {
    selection: null,
    content,
  });
  assertAlmostEquals(tiny.zoom, Math.max(MIN_ZOOM, 0.01), 1e-9);
  assertEquals(
    refitCamera(camera, from, { offset: 0, width: 0 }, 600, { selection: null, content }),
    camera,
  );
  assertEquals(
    refitCamera(camera, from, { offset: 0, width: Number.NaN }, 600, { selection: null, content }),
    camera,
  );
  assertEquals(
    refitCamera(camera, from, { offset: 0, width: 500 }, 0, { selection: null, content }),
    camera,
  );
});

Deno.test("refit: blocks cut by the old view's edge do not push the camera, only what was on screen is kept", () => {
  const from = { offset: 0, width: 1000 };
  const to = { offset: 300, width: 700 };
  const camera = { x: 0, y: 0, zoom: 1 };
  const cut = { x: -400, y: 0, w: 1800, h: 200 };
  const seen = { x: 0, y: 0, w: 1000, h: 200 };
  const withOverhang = refitCamera(camera, from, to, 600, { selection: null, content: cut });
  const withSeen = refitCamera(camera, from, to, 600, { selection: null, content: seen });
  assertAlmostEquals(withOverhang.x, withSeen.x, 1e-9);
  assertAlmostEquals(withOverhang.zoom, withSeen.zoom, 1e-9);
});

/**
 * The screen left and right margins of `board` in a view `width` wide, in pixels, under `camera`.
 */
function margins(
  camera: { x: number; y: number; zoom: number },
  board: { x: number; w: number },
  room: { offset: number; width: number },
): { left: number; right: number } {
  const left = (board.x - camera.x) * camera.zoom - room.offset;
  return { left, right: room.width - left - board.w * camera.zoom };
}

Deno.test("refit: a board centered in the old view is centered in the room left, to the pixel (#3162)", () => {
  // A 1,264 pixel view docked to 864 with a 1,040 by 500 board centered in it, the case the issue measured.
  const board = { x: 0, y: 0, w: 1040, h: 500 };
  const camera = { x: (1040 - 1264) / 2, y: (500 - 900) / 2, zoom: 1 };
  const content = board;
  const from = { offset: 0, width: 1264 };
  for (const to of [{ offset: 0, width: 864 }, { offset: 400, width: 864 }]) {
    const refit = refitCamera(camera, from, to, 900, { selection: null, content });
    const sides = margins(refit, board, to);
    // Equal margins, and none of the board under the strip.
    assertAlmostEquals(sides.left, sides.right, 1e-6);
    assert(sides.left > 0, `left margin ${sides.left}`);
    assert(sides.right > 0, `right margin ${sides.right}`);
  }
});

Deno.test("refit: a board centered in the room stays centered when the strip gives the room back", () => {
  const board = { x: 0, y: 0, w: 700, h: 400 };
  const from = { offset: 400, width: 864 };
  const to = { offset: 0, width: 1264 };
  // Place the board centered in the 864 room that starts at 400 on screen.
  const placed = { y: -100, zoom: 1, x: board.x - (from.offset + (from.width - 700) / 2) };
  const refit = refitCamera(placed, from, to, 600, { selection: null, content: board });
  const sides = margins(refit, board, to);
  assertAlmostEquals(sides.left, sides.right, 1e-6);
});

Deno.test("refit: a board that does not fit stays centered on the room's middle at the zoom floor", () => {
  const board = { x: 0, y: 0, w: 1_000_000, h: 1_000_000 };
  const from = { offset: 0, width: 1264 };
  const to = { offset: 0, width: 864 };
  const camera = { x: -632, y: -300, zoom: MIN_ZOOM };
  const refit = refitCamera(camera, from, to, 600, { selection: null, content: board });
  assert([refit.x, refit.y, refit.zoom].every(Number.isFinite));
  assertEquals(refit.zoom, MIN_ZOOM);
  // The board point under the old middle (632) is under the new middle (432).
  const point = screenToBoard(camera, { x: 632, y: 300 });
  const after = screenToBoard(refit, { x: 432, y: 300 });
  assertAlmostEquals(after.x, point.x, 1e-6);
});

Deno.test("refit: for a centered board the start side keep and the pivot agree, so the keep moves nothing (#3162)", () => {
  // Right to left: the strip takes the start, the room is 864 wide from 400. Both the pivot and the keep
  // run with the board as content; the keep leaves the pivot's answer as it is, and the margins are equal.
  const board = { x: 0, y: 0, w: 1040, h: 500 };
  const camera = { x: (1040 - 1264) / 2, y: (500 - 900) / 2, zoom: 1 };
  const from = { offset: 0, width: 1264 };
  const to = { offset: 400, width: 864 };
  const withKeep = refitCamera(camera, from, to, 900, { selection: null, content: board });
  const pivotOnly = refitCamera(camera, from, to, 900, { selection: null, content: null });
  assertAlmostEquals(withKeep.x, pivotOnly.x, 1e-9);
  assertAlmostEquals(withKeep.zoom, pivotOnly.zoom, 1e-9);
  const sides = margins(withKeep, board, to);
  assertAlmostEquals(sides.left, sides.right, 1e-6);
  assert(sides.left > 0);
});

Deno.test("refit: a dock then an undock brings the camera back exactly when nothing clamps, keeps or selects (#3162)", () => {
  const camera = { x: -137.5, y: 42, zoom: 0.8 };
  const open = { offset: 0, width: 1264 };
  for (const room of [{ offset: 0, width: 864 }, { offset: 400, width: 864 }]) {
    const docked = refitCamera(camera, open, room, 900, { selection: null, content: null });
    assert(docked.zoom < camera.zoom);
    const back = refitCamera(docked, room, open, 900, { selection: null, content: null });
    assertAlmostEquals(back.x, camera.x, 1e-9);
    assertAlmostEquals(back.y, camera.y, 1e-9);
    assertAlmostEquals(back.zoom, camera.zoom, 1e-12);
  }
});
