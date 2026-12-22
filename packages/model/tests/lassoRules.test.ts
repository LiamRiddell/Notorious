/**
 * @module
 * What a lasso takes (#169, ADR-0140): a block only when the loop holds all of it, a loop that
 * crosses a corner or dips between corners taking nothing, the even-odd rule for a loop that
 * crosses itself, a turned block by its turned corners, and lines held whole. Boundary: a loop of
 * fewer than three points or no area, a box of no size, the most points. Hostile: values that
 * cannot be measured, points far past the limit, and 10,000 boxes inside one loop.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { assertFasterThan, NUMERIC_EDGES } from "#test-kit";
import { LASSO_LIMIT, LassoLoop, MAX_LASSO_POINTS, segmentsMeet } from "../blocks.ts";

/**
 * A loop through `points`, failing the test when it holds nothing.
 */
function loopOf(points: readonly { x: number; y: number }[]): LassoLoop {
  const loop = LassoLoop.of(points);
  if (loop === undefined) throw new Error("the loop should hold something");
  return loop;
}

/**
 * A square loop from (0, 0) to (size, size).
 */
const SQUARE = loopOf([{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 300 }, { x: 0, y: 300 }]);

Deno.test("lasso: a loop around two of three notes takes exactly those two", () => {
  const notes = [
    { x: 20, y: 20, w: 80, h: 80 },
    { x: 150, y: 20, w: 80, h: 80 },
    { x: 400, y: 20, w: 80, h: 80 },
  ];
  assertEquals(notes.map((note) => SQUARE.holds(note)), [true, true, false]);
  assertEquals(SQUARE.edges, 4);
});

Deno.test("lasso: a loop crossing a note's corner, or touching its side, does not take it", () => {
  assertFalse(SQUARE.holds({ x: 250, y: 250, w: 100, h: 100 }), "a corner outside");
  assertFalse(SQUARE.holds({ x: 200, y: 0, w: 50, h: 50 }), "a side on the loop");
  assert(SQUARE.holds({ x: 200, y: 1, w: 50, h: 50 }), "a hair inside");
});

Deno.test("lasso: a loop that dips into a box between its corners does not take it", () => {
  // A U shape whose notch reaches down into the middle of the box from above.
  const notched = loopOf([
    { x: 0, y: 0 },
    { x: 140, y: 0 },
    { x: 140, y: 150 },
    { x: 160, y: 150 },
    { x: 160, y: 0 },
    { x: 300, y: 0 },
    { x: 300, y: 300 },
    { x: 0, y: 300 },
  ]);
  const box = { x: 100, y: 100, w: 100, h: 100 };
  assert(notched.holdsPoint({ x: 100, y: 100 }) && notched.holdsPoint({ x: 200, y: 200 }));
  assertFalse(notched.holds(box), "every corner is inside, yet the notch cuts the box");
  assert(notched.holds({ x: 20, y: 20, w: 100, h: 100 }));
});

Deno.test("lasso: a loop crossing itself leaves the part wrapped twice outside", () => {
  // A bow tie: the two triangles are inside, the space beyond the crossing is not.
  const bow = loopOf([{ x: 0, y: 0 }, { x: 200, y: 200 }, { x: 200, y: 0 }, { x: 0, y: 200 }]);
  assert(bow.holdsPoint({ x: 20, y: 100 }));
  assert(bow.holdsPoint({ x: 180, y: 100 }));
  assertFalse(bow.holdsPoint({ x: 100, y: 20 }));
  assertFalse(bow.holds({ x: 80, y: 80, w: 40, h: 40 }), "the crossing runs through it");
});

Deno.test("lasso: a turned block is taken by its turned corners", () => {
  // A bar longer than the square is wide pokes out upright, but fits turned across a diagonal.
  const bar = { x: -40, y: 140, w: 380, h: 20 };
  assertFalse(SQUARE.holds(bar), "upright, its ends poke out");
  assert(SQUARE.holds({ ...bar, rotation: 45 }), "turned, it lies along the diagonal");
  const diamond = loopOf([{ x: 150, y: 0 }, { x: 300, y: 150 }, { x: 150, y: 300 }, {
    x: 0,
    y: 150,
  }]);
  assert(diamond.holds({ x: 100, y: 100, w: 100, h: 100 }));
  assertFalse(diamond.holds({ x: 40, y: 40, w: 220, h: 220 }), "its corners lie outside");
});

Deno.test("lasso: a line is held only when every stretch is inside", () => {
  assert(SQUARE.holdsLine([{ x: 10, y: 10 }, { x: 290, y: 290 }]));
  assertFalse(SQUARE.holdsLine([{ x: 10, y: 10 }, { x: 310, y: 290 }]));
  assertFalse(SQUARE.holdsLine([]), "a line of no points");
  assert(segmentsMeet({ ax: 0, ay: 0, bx: 10, by: 0 }, { ax: 10, ay: 0, bx: 10, by: 10 }));
  assert(segmentsMeet({ ax: 0, ay: 0, bx: 10, by: 0 }, { ax: 5, ay: 0, bx: 20, by: 0 }));
  assertFalse(segmentsMeet({ ax: 0, ay: 0, bx: 10, by: 0 }, { ax: 0, ay: 1, bx: 10, by: 1 }));
});

Deno.test("lasso: boundary: too few points, no area, or a box of no size", () => {
  assertEquals(LassoLoop.of([]), undefined);
  assertEquals(LassoLoop.of([{ x: 0, y: 0 }, { x: 10, y: 10 }]), undefined);
  assertEquals(
    LassoLoop.of([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }]),
    undefined,
    "a straight stroke has no height",
  );
  // The same point twice in a row counts once.
  assertEquals(LassoLoop.of([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 5, y: 5 }]), undefined);
  assert(SQUARE.holds({ x: 10, y: 10, w: 0, h: 0 }), "a point inside");
  assertFalse(SQUARE.holds({ x: 400, y: 10, w: 0, h: 0 }));
  const many = Array.from({ length: MAX_LASSO_POINTS }, (_, at) => {
    const angle = (at / MAX_LASSO_POINTS) * Math.PI * 2;
    return { x: 500 + 400 * Math.cos(angle), y: 500 + 400 * Math.sin(angle) };
  });
  assert(loopOf(many).holds({ x: 400, y: 400, w: 200, h: 200 }));
  assertEquals(LassoLoop.of([...many, { x: 0, y: 0 }]), undefined, "one point too many");
});

Deno.test("lasso: hostile: values that cannot be measured hold nothing and are never held", () => {
  for (const value of NUMERIC_EDGES) {
    // Held only when it is a number that puts the box inside the square.
    if (SQUARE.holds({ x: value, y: 10, w: 10, h: 10 })) assert(value >= 0 && value <= 290);
    if (SQUARE.holds({ x: 10, y: 10, w: value, h: value })) assert(value >= 0 && value <= 290);
    assertFalse(SQUARE.holdsPoint({ x: value, y: Number.NaN }));
  }
  assertFalse(SQUARE.holds({ x: 10, y: 10, w: -5, h: 5 }), "a negative width");
  // Points past the limit or not finite are left out, which may leave too few.
  assertEquals(
    LassoLoop.of([{ x: Number.NaN, y: 0 }, { x: LASSO_LIMIT * 2, y: 0 }, { x: 1, y: 1 }]),
    undefined,
  );
  const far = loopOf([{ x: -LASSO_LIMIT, y: -LASSO_LIMIT }, { x: LASSO_LIMIT, y: -LASSO_LIMIT }, {
    x: LASSO_LIMIT,
    y: LASSO_LIMIT,
  }, { x: -LASSO_LIMIT, y: LASSO_LIMIT }]);
  assert(far.holds({ x: 0, y: 0, w: 1e8, h: 1e8 }));
});

Deno.test("lasso: hostile: 10,000 boxes inside a loop of 2,000 points answer within a frame", () => {
  const points = Array.from({ length: 2_000 }, (_, at) => {
    const angle = (at / 2_000) * Math.PI * 2;
    // A wavy ring, so the edges are not all alike.
    const radius = 6_000 + 40 * Math.sin(at);
    return { x: radius * Math.cos(angle), y: radius * Math.sin(angle) };
  });
  const loop = loopOf(points);
  const boxes = Array.from({ length: 10_000 }, (_, at) => ({
    x: (at % 100) * 60 - 3_000,
    y: Math.floor(at / 100) * 60 - 3_000,
    w: 40,
    h: 40,
  }));
  // Once warmed, as the canvas is by the time a person lets go of a loop.
  assertEquals(boxes.filter((box) => loop.holds(box)).length, 10_000);
  const started = performance.now();
  const held = boxes.filter((box) => loop.holds(box)).length;
  const took = performance.now() - started;
  assertEquals(held, 10_000);
  assertFasterThan(took, 16, `10,000 boxes took ${took} ms`);
});
