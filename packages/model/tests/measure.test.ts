/**
 * @module
 * Distances between boxes (#164): the gaps an agent reads and the lines Alt draws, for boxes
 * apart, overlapping on one axis, one inside the other, touching, overlapping without holding,
 * and boxes that are not finite.
 */
import { assertEquals } from "@std/assert";
import { boxGaps, measureLines } from "@notorious/model/blocks";

const SELECTED = { x: 0, y: 0, w: 100, h: 100 };

Deno.test("measure: a block at 0..100 and one at 140..240 are 40 apart across", () => {
  const beyond = { x: 140, y: 0, w: 100, h: 100 };
  assertEquals(boxGaps(SELECTED, beyond), { dx: 40, dy: 0 });
  assertEquals(measureLines(SELECTED, beyond), [
    { axis: "x", from: { x: 100, y: 50 }, to: { x: 140, y: 50 }, value: 40 },
  ]);
  // The other way round, the same gap, drawn through the selection's middle.
  assertEquals(measureLines(beyond, SELECTED).map((line) => line.value), [40]);
  assertEquals(boxGaps(beyond, SELECTED), { dx: 40, dy: 0 });
});

Deno.test("measure: a box apart on both axes has two lines; one overlapping on y has one", () => {
  const corner = { x: 130, y: 160, w: 50, h: 50 };
  assertEquals(boxGaps(SELECTED, corner), { dx: 30, dy: 60 });
  assertEquals(measureLines(SELECTED, corner).map((line) => [line.axis, line.value]), [
    ["x", 30],
    ["y", 60],
  ]);
  const beside = { x: 120, y: 50, w: 50, h: 100 };
  assertEquals(measureLines(SELECTED, beside).map((line) => [line.axis, line.value]), [["x", 20]]);
  // SELECTED box above and to the left measures to its far edges.
  assertEquals(measureLines(SELECTED, { x: -80, y: -70, w: 50, h: 50 }).map((line) => line.value), [
    30,
    20,
  ]);
});

Deno.test("measure: a box inside a frame measures to the four inside edges", () => {
  const frame = { x: -20, y: -30, w: 200, h: 200 };
  assertEquals(measureLines(SELECTED, frame).map((line) => [line.axis, line.value]), [
    ["x", 20],
    ["x", 80],
    ["y", 30],
    ["y", 70],
  ]);
  // The selection round a smaller block measures to that block's edges the same way.
  assertEquals(measureLines(frame, SELECTED).map((line) => line.value), [20, 80, 30, 70]);
  // An edge shared with the frame is no distance to draw.
  assertEquals(measureLines(SELECTED, { x: 0, y: 0, w: 150, h: 100 }).map((line) => line.value), [
    50,
  ]);
});

Deno.test("measure: touching, overlapping and boxes that are not finite measure as nothing", () => {
  assertEquals(measureLines(SELECTED, { x: 100, y: 0, w: 50, h: 50 }), []);
  assertEquals(boxGaps(SELECTED, { x: 100, y: 0, w: 50, h: 50 }), { dx: 0, dy: 0 });
  assertEquals(measureLines(SELECTED, { x: 50, y: 50, w: 100, h: 100 }), []);
  for (const bad of [NaN, Infinity, -Infinity]) {
    assertEquals(measureLines(SELECTED, { x: bad, y: 0, w: 10, h: 10 }), []);
    assertEquals(boxGaps(SELECTED, { x: 0, y: 0, w: bad, h: 10 }), { dx: 0, dy: 0 });
  }
  assertEquals(measureLines(SELECTED, { x: 200, y: 0, w: -5, h: 10 }), []);
  // Fractions are rounded to whole board units.
  assertEquals(boxGaps(SELECTED, { x: 140.6, y: 0, w: 10, h: 10 }).dx, 41);
  // Far boards measure without overflow.
  assertEquals(boxGaps(SELECTED, { x: 1e9, y: 0, w: 10, h: 10 }).dx, 1e9 - 100);
});
