/**
 * @module
 * The geometry of turned blocks (ADR-0104): corners, the upright box around a turned rectangle, a
 * point turned back into its frame, the marquee's rules on a turned block, and connector ends on a
 * turned outline, at ordinary, boundary and hostile angles.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import {
  areaTakes,
  clipToArea,
  connectorEnds,
  fixedPoint,
  polygonArea,
  polygonInArea,
  polygonTouches,
  turnedBounds,
  turnedContains,
  turnedCorners,
  turnPoint,
  turns,
  unturnPoint,
} from "../blocks.ts";

const SQUARE = Object.freeze({ x: 0, y: 0, w: 200, h: 200 });
const HALF_DIAGONAL = 100 * Math.SQRT2;

/**
 * Whether two points are within a millionth of a unit.
 */
function near(one: { x: number; y: number }, other: { x: number; y: number }): boolean {
  return Math.hypot(one.x - other.x, one.y - other.y) < 1e-6;
}

Deno.test("turning: an angle turns unless it is a whole number of turns or no number", () => {
  for (const degrees of [1, -1, 45, 180, -179.5, 1e-9]) assert(turns(degrees), String(degrees));
  for (const degrees of [0, -0, 360, -720, undefined, NaN, Infinity, -Infinity]) {
    assert(!turns(degrees), String(degrees));
  }
});

Deno.test("turning: a point turns clockwise on screen, y pointing down", () => {
  const center = { x: 0, y: 0 };
  assert(near(turnPoint({ x: 1, y: 0 }, center, 90), { x: 0, y: 1 }), "right turns to below");
  assert(near(turnPoint({ x: 1, y: 0 }, center, -90), { x: 0, y: -1 }), "-90 turns to above");
  assert(near(turnPoint({ x: 3, y: 4 }, center, 360), { x: 3, y: 4 }));
  const there = turnPoint({ x: 7, y: -2 }, { x: 5, y: 5 }, 33);
  assert(near(turnPoint(there, { x: 5, y: 5 }, -33), { x: 7, y: -2 }), "and turns back");
});

Deno.test("turning: corners and the upright box around a turned rectangle", () => {
  assertEquals(turnedBounds(SQUARE, 0), SQUARE, "no turn is the rectangle itself");
  assertEquals(turnedBounds(SQUARE, undefined), SQUARE);
  const corners = turnedCorners(SQUARE, 45);
  assert(near(corners[0] ?? { x: NaN, y: NaN }, { x: 100, y: 100 - HALF_DIAGONAL }), "top left up");
  const box = turnedBounds(SQUARE, 45);
  assertAlmostEquals(box.x, 100 - HALF_DIAGONAL, 1e-9);
  assertAlmostEquals(box.w, 2 * HALF_DIAGONAL, 1e-9);
  // A half turn keeps the box; a quarter turn swaps its sides about the middle.
  const flat = { x: 0, y: 0, w: 300, h: 100 };
  const half = turnedBounds(flat, 180);
  assertAlmostEquals(half.w, 300, 1e-9);
  const quarter = turnedBounds(flat, 90);
  assertAlmostEquals(quarter.w, 100, 1e-9);
  assertAlmostEquals(quarter.h, 300, 1e-9);
  assertAlmostEquals(quarter.x, 100, 1e-9);
  // A rectangle of no size stays a point.
  const dot = turnedBounds({ x: 5, y: 5, w: 0, h: 0 }, 30);
  assertEquals([dot.w, dot.h], [0, 0]);
});

Deno.test("turning: a point inside the corner of the upright box misses; inside the turn hits", () => {
  assert(!turnedContains(SQUARE, 45, { x: -25, y: -25 }), "the empty corner of the box");
  assert(turnedContains(SQUARE, 45, { x: 100, y: -25 }), "just under the top corner");
  assert(turnedContains(SQUARE, 45, { x: 100, y: 100 }), "the middle");
  assert(turnedContains(SQUARE, 0, { x: 0, y: 0 }), "an upright corner, edge included");
  // Corners of a 45 degree block: each a hair inside hits, a hair outside misses.
  for (const corner of turnedCorners(SQUARE, 45)) {
    const inward = { x: corner.x + (100 - corner.x) * 0.01, y: corner.y + (100 - corner.y) * 0.01 };
    const outward = {
      x: corner.x - (100 - corner.x) * 0.01,
      y: corner.y - (100 - corner.y) * 0.01,
    };
    assert(turnedContains(SQUARE, 45, inward), JSON.stringify(corner));
    assert(!turnedContains(SQUARE, 45, outward), JSON.stringify(corner));
  }
  assertEquals(unturnPoint({ x: 3, y: 4 }, SQUARE, undefined), { x: 3, y: 4 });
  assert(!turnedContains(SQUARE, 45, { x: NaN, y: 0 }), "no number misses");
});

Deno.test("turning: polygons against an upright area touch, fit and share by area", () => {
  const diamond = turnedCorners(SQUARE, 45);
  assert(!polygonTouches(diamond, { x: -45, y: -45, w: 40, h: 40 }), "the empty corner");
  assert(polygonTouches(diamond, { x: 90, y: -50, w: 20, h: 20 }), "over the top corner");
  assert(polygonTouches(diamond, { x: 100, y: 100, w: 1, h: 1 }), "inside it");
  assert(polygonTouches(diamond, { x: -1000, y: -1000, w: 3000, h: 3000 }), "round it");
  assert(!polygonTouches([], SQUARE), "an empty polygon touches nothing");
  assert(polygonInArea(diamond, { x: -42, y: -42, w: 284, h: 284 }), "the box holds it");
  assert(!polygonInArea(diamond, { x: -30, y: -30, w: 260, h: 260 }), "a smaller box does not");
  assertAlmostEquals(polygonArea(diamond), 40_000, 1e-6);
  assertAlmostEquals(
    polygonArea(clipToArea(diamond, { x: -100, y: -100, w: 200, h: 400 })),
    20_000,
    1e-6,
  );
  assertEquals(clipToArea(diamond, { x: 1000, y: 1000, w: 10, h: 10 }), []);
});

Deno.test("turning: the marquee takes a turned block by its turned outline", () => {
  const turned = { ...SQUARE, rotation: 45 };
  const corner = { x: -40, y: -40, w: 45, h: 45 };
  assert(!areaTakes("touch", "touch", corner, turned), "the empty corner takes nothing");
  assert(areaTakes("touch", "touch", corner, SQUARE), "unturned, the same corner touches");
  assert(areaTakes("touch", "touch", { x: 95, y: -45, w: 10, h: 10 }, turned), "its top corner");
  // Holding it: the upright box around it, never less.
  const box = turnedBounds(SQUARE, 45);
  assert(
    areaTakes("touch", "contain", {
      ...box,
      x: box.x - 1,
      y: box.y - 1,
      w: box.w + 2,
      h: box.h + 2,
    }, turned),
  );
  assert(!areaTakes("touch", "contain", SQUARE, turned), "its own unturned box does not hold it");
  // Precise: 90 percent of the turned box.
  assert(areaTakes("precise", "touch", { x: -50, y: -50, w: 300, h: 300 }, turned));
  const narrow = { x: 20, y: -50, w: 160, h: 300 };
  assert(!areaTakes("precise", "touch", narrow, turned), "the side corners left out");
  // A rotation that is no number is no turn.
  assert(areaTakes("touch", "touch", corner, { ...SQUARE, rotation: NaN }));
});

Deno.test("turning: a connector ends on a turned outline, its sides turning with it", () => {
  const block = { kind: "sticky", ...SQUARE, rotation: 45 };
  const top = fixedPoint(block, "top");
  assert(top !== null);
  assert(near(top, turnPoint({ x: 100, y: 0 }, { x: 100, y: 100 }, 45)), "its top turned");
  assertEquals(fixedPoint(block, "auto"), null);
  // An auto end aimed from straight above leaves through the turned edge, not the upright box.
  const ends = connectorEnds(
    { block, anchor: "auto" },
    { point: { x: 100, y: -500 } },
  );
  assert(ends !== null);
  assertAlmostEquals(ends.start.x, 100, 1e-6);
  assertAlmostEquals(ends.start.y, 100 - HALF_DIAGONAL, 1e-6);
  // A turned shape's outline: its end lies on the outline turned.
  const shape = { kind: "shape", ...SQUARE, rotation: 90, style: { shape: "rectangle" } };
  const side = fixedPoint(shape, "right");
  assert(side !== null);
  assert(near(side, { x: 100, y: 200 }), "a quarter turn moves its right side to the bottom");
});
