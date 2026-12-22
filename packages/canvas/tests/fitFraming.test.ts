/**
 * @module
 * Tests for the camera that frames blocks and their headers inside the room the chrome leaves
 * (../src/fitFraming.ts, design specification §4.18.8, #1705): the blocks and their header bands
 * land inside the room, `space-8` clear of its edges, centered; the zoom falls as the bands need
 * room; and a room with no size, hostile numbers and thousands of blocks never break it.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { HOME_CAMERA, type Rect } from "../src/camera.ts";
import { HEADER_BAND } from "../src/blockHeaders.ts";
import { FIT_MARGIN, fitCamera, type FramedBlock } from "../src/fitFraming.ts";

const SCREEN = { width: 1200, height: 800 };

/**
 * Where a block's rectangle, and the top of its header, are on screen under `camera`.
 */
function onScreen(camera: { x: number; y: number; zoom: number }, block: FramedBlock) {
  const { rect } = block;
  const left = (rect.x - camera.x) * camera.zoom;
  const top = (rect.y - camera.y) * camera.zoom;
  return {
    left,
    right: left + rect.w * camera.zoom,
    top: block.header ? top - HEADER_BAND : top,
    bottom: top + rect.h * camera.zoom,
  };
}

Deno.test("fit: the content and its headers land inside the room, a margin clear of its edges", () => {
  const blocks: FramedBlock[] = [
    { rect: { x: 0, y: 0, w: 4000, h: 3000 }, header: true },
    { rect: { x: 5000, y: 4000, w: 2000, h: 1000 }, header: true },
  ];
  const room: Rect = { x: 80, y: 0, w: 800, h: 800 };
  const camera = fitCamera(blocks, SCREEN, room);
  const boxes = blocks.map((block) => onScreen(camera, block));
  assert(Math.min(...boxes.map((box) => box.left)) >= room.x + FIT_MARGIN - 0.01);
  assert(Math.max(...boxes.map((box) => box.right)) <= room.x + room.w - FIT_MARGIN + 0.01);
  assert(Math.min(...boxes.map((box) => box.top)) >= room.y + FIT_MARGIN - 0.01);
  assert(Math.max(...boxes.map((box) => box.bottom)) <= room.y + room.h - FIT_MARGIN + 0.01);
  // Centered across the room, the band counted: left and right gaps match.
  const left = Math.min(...boxes.map((box) => box.left)) - room.x;
  const right = room.x + room.w - Math.max(...boxes.map((box) => box.right));
  assertAlmostEquals(left, right, 0.01);
});

Deno.test("fit: a header's band takes room, so the zoom is lower than for the blocks alone", () => {
  const rect = { x: 0, y: 0, w: 100, h: 5000 };
  const bare = fitCamera([{ rect, header: false }], SCREEN);
  const headed = fitCamera([{ rect, header: true }], SCREEN);
  assert(headed.zoom < bare.zoom);
  // The headed content, band included, fills the room's height to the margin.
  const box = onScreen(headed, { rect, header: true });
  assertAlmostEquals(box.bottom - box.top, SCREEN.height - FIT_MARGIN * 2, 0.5);
});

Deno.test("fit: never closer than 1, and the whole canvas is the room when none is given", () => {
  const camera = fitCamera([{ rect: { x: 10, y: 10, w: 100, h: 100 }, header: true }], SCREEN);
  assertEquals(camera.zoom, 1);
  const box = onScreen(camera, { rect: { x: 10, y: 10, w: 100, h: 100 }, header: true });
  assertAlmostEquals((box.left + box.right) / 2, SCREEN.width / 2, 0.01);
  assertAlmostEquals((box.top + box.bottom) / 2, SCREEN.height / 2, 0.01);
});

Deno.test("fit: nothing to frame, or a room with no size, is the home camera", () => {
  assertEquals(fitCamera([], SCREEN), HOME_CAMERA);
  const block = { rect: { x: 0, y: 0, w: 10, h: 10 }, header: true };
  assertEquals(fitCamera([block], SCREEN, { x: 0, y: 0, w: 0, h: 500 }), HOME_CAMERA);
  assertEquals(fitCamera([block], SCREEN, { x: 0, y: 0, w: 500, h: -3 }), HOME_CAMERA);
  assertEquals(fitCamera([block], { width: 0, height: 0 }), HOME_CAMERA);
});

Deno.test("fit: a room smaller than its margins still frames, at the lowest zoom that fits (boundary)", () => {
  const camera = fitCamera([{ rect: { x: 0, y: 0, w: 500, h: 500 }, header: true }], SCREEN, {
    x: 0,
    y: 0,
    w: 40,
    h: 40,
  });
  assert(camera.zoom > 0 && Number.isFinite(camera.x) && Number.isFinite(camera.y));
});

Deno.test("fit: a block that is no place, and hostile numbers, are left out or refused, never a crash (adversarial)", () => {
  const good = { rect: { x: 0, y: 0, w: 100, h: 100 }, header: true };
  for (const value of NUMERIC_EDGES) {
    const bad = { rect: { x: value, y: value, w: value, h: value }, header: true };
    const camera = fitCamera([bad, good], SCREEN);
    assert(Number.isFinite(camera.x) && Number.isFinite(camera.y) && Number.isFinite(camera.zoom));
    const odd = fitCamera([good], SCREEN, { x: value, y: value, w: value, h: value }, value);
    assert(Number.isFinite(odd.zoom));
  }
});

Deno.test("fit: ten thousand blocks are framed in one pass", () => {
  const blocks = Array.from({ length: 10_000 }, (_, index) => ({
    rect: { x: (index % 100) * 300, y: Math.floor(index / 100) * 300, w: 260, h: 220 },
    header: index % 2 === 0,
  }));
  const camera = fitCamera(blocks, SCREEN, { x: 64, y: 0, w: 900, h: 800 });
  assert(camera.zoom < 0.05);
});
