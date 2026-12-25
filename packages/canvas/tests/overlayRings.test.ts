/**
 * @module
 * The hover line, the selection line and the find ring round a block's true edge (#1825): a ring
 * is traced instead of the box while the frame has points of rings left, at the offset each line
 * has, with the halo just inside; a block with none, or past the budget, keeps its box; the hover
 * line is drawn from kept objects; and a selection carries its blocks' rings to the overlay.
 */
import { assert, assertAlmostEquals, assertEquals, assertNotEquals } from "@std/assert";
import { shapeOutline } from "@notorious/model/blocks";
import type { OutlineRing } from "../src/blocks/drawing.ts";
import { RING_POINT_BUDGET } from "../src/outlineRing.ts";
import { type LinePaint, strokeLines } from "../src/overlayLines.ts";
import {
  drawFound,
  drawFoundRings,
  hoverPaint,
  keptColor,
  strokeHover,
} from "../src/overlayRings.ts";
import { summarizeSelection } from "../src/selectionSummary.ts";

/**
 * One call made on the context, or one property set.
 */
type Call = readonly [string, ...unknown[]];

/**
 * A context that records its path calls and the line it strokes with.
 */
function recorder(): { context: CanvasRenderingContext2D; calls: Call[] } {
  const calls: Call[] = [];
  const context = new Proxy(Object.create(null), {
    get(_target, property) {
      if (typeof property !== "string") return undefined;
      return (...values: unknown[]) => calls.push([property, ...values]);
    },
    set(_target, property, value) {
      calls.push([`set ${String(property)}`, value]);
      return true;
    },
  });
  return { context, calls };
}

const CAMERA = { x: 0, y: 0, zoom: 1 };
const BOX = { x: 100, y: 100, w: 200, h: 100 };

/**
 * A diamond in a block of 200 by 100: four points.
 */
const DIAMOND: OutlineRing = Object.freeze({
  points: Object.freeze([100, 0, 200, 50, 100, 100, 0, 50]),
  thin: false,
});

/**
 * A thin line of ink: a long thin triangle.
 */
const INK: OutlineRing = Object.freeze({
  points: Object.freeze([0, 0, 200, 4, 0, 8]),
  thin: true,
});

/**
 * How far a diamond's top corner moves for each pixel its edges move: the diamond's edges meet at
 * a corner whose miter is 1 over the sine of the angle between an edge and the vertical.
 */
const MITER = Math.sqrt(5) / 2;

/**
 * Asserts the first point of the first path is the diamond's top corner moved out by `offset`
 * pixels from the edge, straight up for a positive one.
 */
function assertTopCorner(calls: readonly Call[], offset: number): void {
  const [first] = firstPath(calls);
  assert(first !== undefined);
  assertEquals(first[0], 200);
  assertAlmostEquals(first[1], 100 - offset * MITER, 1e-9);
}

const PAINT: LinePaint = { width: 1, line: "blue", halo: "white", inset: 0, outset: 16 };
const SIZES = { findRingGap: 4, findRingWidth: 2, findRingWidthCurrent: 3 };
const COLORS = { color: "gold", halo: "white" };

/**
 * The names of the calls made.
 */
function names(calls: readonly Call[]): string[] {
  return calls.map((call) => call[0]);
}

/**
 * How many calls of `name` were made.
 */
function count(calls: readonly Call[], name: string): number {
  return calls.filter((call) => call[0] === name).length;
}

/**
 * The moveTo and lineTo points of the first path begun, in order.
 */
function firstPath(calls: readonly Call[]): (readonly [number, number])[] {
  const begin = calls.findIndex((call) => call[0] === "beginPath");
  const stroke = calls.findIndex((call, at) => at > begin && call[0] === "stroke");
  return calls.slice(begin, stroke).flatMap((call) =>
    call[0] === "moveTo" || call[0] === "lineTo"
      ? [[Number(call[1]), Number(call[2])] as const]
      : []
  );
}

/**
 * A ring of `count` points that is not a shape anyone draws, only a cost.
 */
function ringOf(points: number): OutlineRing {
  return { points: Array.from({ length: points * 2 }, (_, at) => at), thin: false };
}

Deno.test("selection line: a block with a ring is traced along it, not as a box", () => {
  const { context, calls } = recorder();
  strokeLines(context, CAMERA, [{ ...BOX, outset: false, ring: DIAMOND }], PAINT);
  assertEquals(count(calls, "rect") + count(calls, "roundRect"), 0);
  // Its top corner on screen, the line half its width inside the edge.
  assertTopCorner(calls, -0.5);
});

Deno.test("selection line: an outset kind's ring sits the outset out, the line inside that edge", () => {
  const { context, calls } = recorder();
  strokeLines(context, CAMERA, [{ ...BOX, outset: true, ring: DIAMOND }], PAINT);
  // The edge moves out by 16 less half the width.
  assertTopCorner(calls, 15.5);
});

Deno.test("selection line: the halo is traced inside the line, a pixel further in", () => {
  const { context, calls } = recorder();
  strokeLines(context, CAMERA, [{ ...BOX, ring: DIAMOND }], PAINT);
  const strokes = calls.flatMap((call, at) => call[0] === "stroke" ? [at] : []);
  assertEquals(strokes.length, 2);
  const halo = calls.slice(strokes[0], strokes[1]).filter((call) => call[0] === "moveTo");
  // Half the width and half a pixel past the line, the halo's top corner.
  assertAlmostEquals(Number(halo[0]?.[2]), 100 + 1.5 * MITER, 1e-9);
});

Deno.test("selection line: a block with no ring keeps its box, beside one that has a ring", () => {
  const { context, calls } = recorder();
  strokeLines(context, CAMERA, [BOX, { ...BOX, x: 400, ring: DIAMOND }], PAINT);
  assertEquals(count(calls, "rect"), 2);
  assertEquals(count(calls, "moveTo"), 2);
});

Deno.test("selection line: a ring under a few pixels across is drawn as its box (#3212)", () => {
  const { context, calls } = recorder();
  strokeLines(context, { x: 0, y: 0, zoom: 0.05 }, [{ ...BOX, ring: DIAMOND }], PAINT);
  assertEquals(count(calls, "closePath"), 0);
  assertEquals(count(calls, "rect") + count(calls, "roundRect") > 0, true);
});

Deno.test("selection line: rings past the frame's points are drawn as their boxes", () => {
  const { context, calls } = recorder();
  strokeLines(context, CAMERA, [{ ...BOX, ring: ringOf(RING_POINT_BUDGET + 1) }], PAINT);
  assertEquals(count(calls, "moveTo"), 0);
  assertEquals(count(calls, "rect"), 2);
});

Deno.test("selection line: the first rings use the budget and the ones after fall back to boxes", () => {
  const fat = ringOf(RING_POINT_BUDGET / 4 + 1);
  const rects = Array.from({ length: 4 }, (_, at) => ({ ...BOX, x: at * 300, ring: fat }));
  const { context, calls } = recorder();
  strokeLines(context, CAMERA, rects, { ...PAINT, halo: null });
  // Three whole rings fit under the budget, the fourth is a box.
  assertEquals(count(calls, "moveTo"), 3);
  assertEquals(count(calls, "rect"), 1);
});

Deno.test("hover line: a ring is followed on the edge, inside it by half the line", () => {
  const { context, calls } = recorder();
  const paint = hoverPaint(2, "blue", "white", 16);
  strokeHover(context, CAMERA, { rect: BOX, radius: 0, ring: DIAMOND }, paint);
  assertTopCorner(calls, -1);
});

Deno.test("hover line: a thin drawing's line sits the outset outside its ink, not on it", () => {
  const { context, calls } = recorder();
  strokeHover(context, CAMERA, { rect: BOX, ring: INK }, hoverPaint(1, "blue", "white", 6));
  const [first] = firstPath(calls);
  assert(first !== undefined);
  // The ink's first corner is at the box's corner; the line is pushed out past it.
  assert(first[0] < BOX.x && first[1] < BOX.y, `the line is outside the corner: ${first}`);
});

Deno.test("hover line: the next hover starts clean, a box after a ring is a box", () => {
  const { context, calls } = recorder();
  strokeHover(context, CAMERA, { rect: BOX, ring: DIAMOND }, hoverPaint(1, "blue", "white", 6));
  calls.length = 0;
  strokeHover(context, CAMERA, { rect: BOX, radius: 12 }, hoverPaint(1, "blue", "white", 6));
  assertEquals(count(calls, "moveTo"), 0);
  assertEquals(count(calls, "roundRect"), 2);
});

Deno.test("hover line: the paint and the colors are kept, so a frame makes none", () => {
  assert(hoverPaint(1, "a", "b", 0) === hoverPaint(2, "c", "d", 1));
  assertEquals({ ...hoverPaint(3, "e", "f", 4) }, { width: 3, line: "e", halo: "f", outset: 4 });
  assert(keptColor(0x0a84ff) === keptColor(0x0a84ff));
  assertEquals(keptColor(0x0a84ff), "rgba(10, 132, 255, 1)");
  assertNotEquals(keptColor(1), keptColor(2));
  // A color that is not a number is black, never a throw.
  assertEquals(keptColor(Number.NaN), "rgba(0, 0, 0, 1)");
});

Deno.test("find ring: a ring is traced the gap outside the edge, half its width in from its outer line", () => {
  const { context, calls } = recorder();
  drawFoundRings(
    context,
    CAMERA,
    [{ rect: BOX, current: false, radius: 0, ring: DIAMOND }],
    SIZES,
    COLORS,
  );
  // A halo two wider than the line, under it.
  assertEquals(calls.filter((call) => call[0] === "set lineWidth").map((call) => call[1]), [4, 2]);
  assertTopCorner(calls, 5);
  assertEquals(count(calls, "stroke"), 2);
});

Deno.test("find ring: the current match is the heavier line, a match with no ring follows its box", () => {
  const { context, calls } = recorder();
  drawFoundRings(context, CAMERA, [{ rect: BOX, current: true, radius: 8 }], SIZES, COLORS);
  assertEquals(calls.filter((call) => call[0] === "set lineWidth").map((call) => call[1]), [5, 3]);
  assertEquals(count(calls, "roundRect"), 2);
});

Deno.test("find ring: a stored can, a library outline, is ringed along its curved rims", () => {
  const { context, calls } = recorder();
  const points = shapeOutline("can", BOX.w, BOX.h).polygon.flatMap((each) => [each.x, each.y]);
  const can: OutlineRing = { points, thin: false };
  drawFoundRings(context, CAMERA, [{ rect: BOX, current: false, ring: can }], SIZES, COLORS);
  // The halo and the line each walk the rims, and no box is drawn.
  assertEquals(count(calls, "moveTo"), 2);
  assert(count(calls, "lineTo") > 32);
  assertEquals(count(calls, "rect") + count(calls, "roundRect"), 0);
  assertEquals(count(calls, "stroke"), 2);
  // Every point lies the gap and the line outside the box at most, never thrown across the board.
  const reach = SIZES.findRingGap + SIZES.findRingWidth + 2;
  for (const call of calls.filter((each) => each[0] === "lineTo" || each[0] === "moveTo")) {
    const [, x, y] = call;
    assert(typeof x === "number" && typeof y === "number");
    assert(x >= BOX.x - reach && x <= BOX.x + BOX.w + reach, `${x}`);
    assert(y >= BOX.y - reach && y <= BOX.y + BOX.h + reach, `${y}`);
  }
});

Deno.test("find ring: a ring past the points left is drawn as its box", () => {
  const { context, calls } = recorder();
  const big = ringOf(RING_POINT_BUDGET + 1);
  drawFoundRings(context, CAMERA, [{ rect: BOX, current: false, ring: big }], SIZES, COLORS);
  assertEquals(count(calls, "moveTo"), 0);
  assertEquals(count(calls, "rect"), 2);
});

Deno.test("find ring: no matches draw nothing", () => {
  const { context, calls } = recorder();
  drawFoundRings(context, CAMERA, [], SIZES, COLORS);
  assertEquals(names(calls), []);
});

Deno.test("hostile: a ring with fewer than three points is drawn as its box", () => {
  const { context, calls } = recorder();
  strokeLines(context, CAMERA, [{ ...BOX, ring: { points: [1, 2, 3, 4], thin: false } }], PAINT);
  assertEquals(count(calls, "moveTo"), 0);
  assertEquals(count(calls, "rect"), 2);
});

Deno.test("selection summary: a block's ring goes to its line, and a block without one has no key", () => {
  const summary = summarizeSelection({
    selection: ["oval", "card"],
    selected: new Set(["oval", "card"]),
    rect: () => BOX,
    parent: () => null,
    locked: () => false,
    rotatable: () => false,
    outline: (id) => ({
      offset: "outset",
      radius: 0,
      ...(id === "oval" ? { ring: DIAMOND } : {}),
    }),
  });
  assert(summary.rects[0]?.ring === DIAMOND);
  assertEquals(Object.hasOwn(summary.rects[1] ?? {}, "ring"), false);
});

Deno.test("find ring fade: the rings draw on the frame's alpha and put it back (#1914)", () => {
  const found = [{ rect: BOX, current: false, radius: 0 }];
  const half = recorder();
  drawFound(half.context, { camera: CAMERA, found, findAlpha: 0.5 }, SIZES, 0x0a84ff, 0xffffff);
  const alphas = half.calls.filter((call) => call[0] === "set globalAlpha").map((call) => call[1]);
  assertEquals([alphas[0], alphas[alphas.length - 1]], [0.5, 1]);
  // No alpha is fully drawn; a number that is not a number is fully drawn, and so is any excess.
  for (const [alpha, drawn] of [[undefined, 1], [Number.NaN, 1], [-3, 0], [9, 1]] as const) {
    const run = recorder();
    drawFound(run.context, { camera: CAMERA, found, findAlpha: alpha }, SIZES, 1, 2);
    const first = run.calls.find((call) => call[0] === "set globalAlpha");
    assertEquals(first?.[1], drawn, String(alpha));
  }
});

Deno.test("find ring fade: no matches touch nothing, not even the alpha (#1914)", () => {
  for (const found of [undefined, []]) {
    const run = recorder();
    drawFound(run.context, { camera: CAMERA, found, findAlpha: 0.5 }, SIZES, 1, 2);
    assertEquals(names(run.calls), []);
  }
});
