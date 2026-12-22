/**
 * @module
 * The chat's highlight (haloHighlight.ts, overlayRegions.ts): one halo each up to 200 blocks and
 * one outline past that, ids that are gone ignored, the fade timeline with and without reduced
 * motion, and hostile ids and tones. The boxes are worked out once per revision, so ten thousand
 * ids cost one pass.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import type { Rect } from "../src/camera.ts";
import {
  HALO_HOLD_MS,
  HaloHighlight,
  haloIdsOf,
  type HaloMotion,
  isHaloTone,
  MAX_HALO_BLOCKS,
  MAX_HALO_IDS_READ,
} from "../src/haloHighlight.ts";
import { drawHalo } from "../src/overlayRegions.ts";

const MOTION: HaloMotion = { fadeInMs: 100, fadeOutMs: 200, ease: (progress) => progress };
const STILL: HaloMotion = { fadeInMs: 0, fadeOutMs: 0, ease: (progress) => progress };

/**
 * A board of `count` blocks in a row, by id.
 */
function board(count: number): Map<string, Rect> {
  const boxes = new Map<string, Rect>();
  for (let at = 0; at < count; at++) boxes.set(`b${at}`, { x: at * 10, y: 0, w: 8, h: 8 });
  return boxes;
}

const ids = (count: number) => Array.from({ length: count }, (_, at) => `b${at}`);

Deno.test("halo: one block gets one halo", () => {
  const halo = new HaloHighlight();
  const boxes = board(5);
  assert(halo.highlight(["b2"], "assistant", 0));
  const plan = halo.plan((id) => boxes.get(id), 1000, MOTION);
  assertEquals(plan?.rects, [{ x: 20, y: 0, w: 8, h: 8 }]);
  assertEquals(plan?.outline, false);
  assertEquals(plan?.alpha, 1);
});

Deno.test("halo: 200 blocks get a halo each and 201 get one outline of their bounds", () => {
  const boxes = board(300);
  const few = new HaloHighlight();
  few.highlight(ids(MAX_HALO_BLOCKS), "assistant", 0);
  assertEquals(few.plan((id) => boxes.get(id), 500, MOTION)?.rects.length, 200);
  const many = new HaloHighlight();
  many.highlight(ids(MAX_HALO_BLOCKS + 1), "assistant", 0);
  const plan = many.plan((id) => boxes.get(id), 500, MOTION);
  assertEquals(plan?.outline, true);
  assertEquals(plan?.rects, [{ x: 0, y: 0, w: 2008, h: 8 }]);
});

Deno.test("halo: 10,000 ids draw one outline and are worked out once until one of them changes", () => {
  const boxes = board(10_000);
  let reads = 0;
  const boxOf = (id: string) => {
    reads++;
    return boxes.get(id);
  };
  const halo = new HaloHighlight();
  assert(halo.highlight(ids(10_000), "assistant", 0));
  const first = halo.plan(boxOf, 10, MOTION);
  assertEquals(first?.rects.length, 1);
  assertEquals(reads, 10_000);
  // Frames while nothing changed read nothing and hand back the same boxes.
  const again = halo.plan(boxOf, 20, MOTION);
  assertEquals(reads, 10_000);
  assert(again?.rects === first?.rects);
  assert(halo.touched("b5"));
  halo.plan(boxOf, 30, MOTION);
  assertEquals(reads, 20_000);
});

Deno.test("halo: an id the board no longer has is ignored", () => {
  const halo = new HaloHighlight();
  const boxes = board(3);
  halo.highlight(["b1", "gone", "b2"], "assistant", 0);
  assertEquals(halo.plan((id) => boxes.get(id), 10, MOTION)?.rects.length, 2);
  const none = new HaloHighlight();
  none.highlight(["gone"], "assistant", 0);
  assertEquals(none.plan((id) => boxes.get(id), 10, MOTION), null);
});

Deno.test("halo: fades in, holds for eight slow durations, fades out and ends itself", () => {
  const halo = new HaloHighlight();
  const boxes = board(2);
  const at = (now: number) => halo.plan((id) => boxes.get(id), now, MOTION)?.alpha ?? null;
  halo.highlight(["b0"], "assistant", 1000);
  assertEquals(at(1000), 0);
  assertEquals(at(1050), 0.5);
  assertEquals(at(1100), 1);
  assertEquals(at(1100 + HALO_HOLD_MS - 1), 1);
  assertEquals(at(1100 + HALO_HOLD_MS + 100), 0.5);
  assertEquals(at(1100 + HALO_HOLD_MS + 200), null);
  assertFalse(halo.active);
});

Deno.test("halo: reduced motion is on at once, held the same time, and off at once", () => {
  const halo = new HaloHighlight();
  const boxes = board(2);
  const at = (now: number) => halo.plan((id) => boxes.get(id), now, STILL)?.alpha ?? null;
  halo.highlight(["b0"], "assistant", 0);
  assertEquals(at(0), 1);
  assertEquals(at(HALO_HOLD_MS - 1), 1);
  assertEquals(at(HALO_HOLD_MS), null);
});

Deno.test("halo: a new highlight replaces the one on, and an empty list takes it away", () => {
  const halo = new HaloHighlight();
  const boxes = board(4);
  halo.highlight(["b0"], "assistant", 0);
  halo.highlight(["b3"], "assistant", 0);
  assertEquals(halo.plan((id) => boxes.get(id), 10, MOTION)?.rects[0]?.x, 30);
  assert(halo.highlight([], "assistant", 0));
  assertFalse(halo.active);
});

Deno.test("halo: ids that are not ids, a list too long and a tone that is not known are refused", () => {
  const halo = new HaloHighlight();
  halo.highlight(["b0"], "assistant", 0);
  assertFalse(halo.highlight("b1", "assistant", 0));
  assertFalse(halo.highlight([1, 2], "assistant", 0));
  assertFalse(halo.highlight([""], "assistant", 0));
  assertFalse(halo.highlight(["x".repeat(600)], "assistant", 0));
  assertFalse(halo.highlight(new Array(MAX_HALO_IDS_READ + 1).fill("b0"), "assistant", 0));
  assertFalse(halo.highlight(["b0"], "__proto__", 0));
  assertFalse(halo.highlight(["b0"], "selection", 0));
  assertFalse(halo.highlight(["b0"], "assistant", Number.NaN));
  // Every refusal left the highlight that was on.
  assert(halo.active);
  assertEquals(haloIdsOf(null), null);
  assert(!isHaloTone(undefined));
});

Deno.test("halo: prototype names and look-alike ids match exactly, so they highlight nothing", () => {
  const boxes = new Map<string, Rect>([["Block", { x: 0, y: 0, w: 4, h: 4 }]]);
  const halo = new HaloHighlight();
  const names = [
    "__proto__",
    "constructor",
    "toString",
    "hasOwnProperty",
    "Вlock",
    "Block\u200b",
    "block",
  ];
  assert(halo.highlight(names, "assistant", 0));
  assertEquals(halo.plan((id) => boxes.get(id), 10, MOTION), null);
  assertEquals(haloIdsOf(["__proto__", "__proto__"])?.size, 1);
});

Deno.test("halo: script shaped text is only ever an id that matches nothing", () => {
  const halo = new HaloHighlight();
  assert(halo.highlight(["<script>alert(1)</script>", "'; DROP TABLE blocks; --"], "assistant", 0));
  assertEquals(halo.plan(() => undefined, 10, MOTION), null);
});

/**
 * Whether a stand-in answers what the halo draws with, so it can take a context's place.
 */
function isContext(value: object): value is CanvasRenderingContext2D {
  return Reflect.has(value, "strokeRect") && Reflect.has(value, "save");
}

/**
 * A context that records the rings drawn.
 */
function recorder() {
  const rings: { rect: number[]; width: number; alpha: number; color: string }[] = [];
  const state = { alpha: 1, width: 0, color: "" };
  const context = {
    save: () => {},
    restore: () => {},
    set globalAlpha(value: number) {
      state.alpha = value;
    },
    set lineWidth(value: number) {
      state.width = value;
    },
    set strokeStyle(value: string) {
      state.color = value;
    },
    strokeRect: (x: number, y: number, w: number, h: number) =>
      rings.push({ rect: [x, y, w, h], ...state }),
  };
  if (!isContext(context)) throw new Error("the stand-in context answers");
  return { rings, context };
}

Deno.test("halo: the ring is selection-halo-width wide outside each box at any zoom", () => {
  const { rings, context } = recorder();
  const screen = (rect: Rect): Rect => ({
    x: rect.x * 3,
    y: rect.y * 3,
    w: rect.w * 3,
    h: rect.h * 3,
  });
  drawHalo(
    context,
    { rects: [{ x: 10, y: 10, w: 20, h: 10 }], outline: false, alpha: 0.5 },
    screen,
    {
      color: "red",
      line: "blue",
      width: 4,
    },
  );
  // The soft ring, then the 1 pixel edge line in the agent's own color, faded the same.
  assertEquals(rings, [
    { rect: [28, 28, 64, 34], width: 4, alpha: 0.5, color: "red" },
    { rect: [29.5, 29.5, 61, 31], width: 1, alpha: 0.5, color: "blue" },
  ]);
});

Deno.test("halo: a plan that has faded, or with no boxes, draws nothing", () => {
  const { rings, context } = recorder();
  const look = { color: "red", line: "blue", width: 4 };
  const screen = (rect: Rect) => rect;
  drawHalo(context, undefined, screen, look);
  drawHalo(context, { rects: [], outline: false, alpha: 1 }, screen, look);
  drawHalo(
    context,
    { rects: [{ x: 0, y: 0, w: 1, h: 1 }], outline: false, alpha: 0 },
    screen,
    look,
  );
  drawHalo(
    context,
    { rects: [{ x: 0, y: 0, w: 1, h: 1 }], outline: false, alpha: Number.NaN },
    screen,
    look,
  );
  assertEquals(rings, []);
});

Deno.test("halo: the edge line sits on whole pixels, however the block is placed", () => {
  const { rings, context } = recorder();
  const look = { color: "red", line: "blue", width: 4 };
  const plan = { rects: [{ x: 10.4, y: 20.6, w: 30.2, h: 9.9 }], outline: false, alpha: 1 };
  drawHalo(context, plan, (rect) => rect, look);
  const line = rings[1]?.rect ?? [];
  assertEquals(line.map((value) => value % 1), [0.5, 0.5, 0, 0]);
  assertEquals(line, [9.5, 20.5, 32, 11]);
});
