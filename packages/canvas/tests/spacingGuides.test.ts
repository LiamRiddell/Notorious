/**
 * @module
 * Equal spacing guides (../src/spacingGuides.ts, #986): a dragged box snaps midway between its
 * nearest neighbors or one existing gap from a neighbor, on either axis, only among the blocks in
 * its row and inside the frame that holds it; the nearer of an alignment and a gap wins; every
 * equal gap that holds is a guide; broken input snaps nothing; and a move over 10,000 blocks stays
 * cheap.
 */
import { assertEquals } from "@std/assert";
import { assertFasterThan, NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import type { Rect } from "../src/camera.ts";
import { snapMove, SnapTargets } from "../src/snapping.ts";
import { spacingAdjustment, spacingGuides, SpacingTargets } from "../src/spacingGuides.ts";

/**
 * A block 100 wide and 50 tall at x, on the row from y 0 to 50.
 */
function at(x: number, y = 0): Rect {
  return { x, y, w: 100, h: 50 };
}

Deno.test("spacing: midway between two neighbors, either side within reach", () => {
  // Neighbors end at 100 and start at 400; a 100 wide box leaves 100 either side at 200.
  const targets = new SpacingTargets([at(0), at(400)]);
  assertEquals(spacingAdjustment(targets, "x", 196, 100, 0, 50, 6), 4);
  assertEquals(spacingAdjustment(targets, "x", 205, 100, 0, 50, 6), -5);
  assertEquals(spacingAdjustment(targets, "x", 210, 100, 0, 50, 6), undefined, "out of reach");
  const [guide] = spacingGuides(targets, "x", 200, 100, 0, 50);
  assertEquals(guide?.gap, 100);
  assertEquals(guide?.gaps.map(({ from, to }) => [from, to]), [[100, 200], [300, 400]]);
  assertEquals(guide?.gaps[0]?.at, 25, "drawn across the middle of the row they share");
});

Deno.test("spacing: one gap the row holds, repeated from a neighbor on either side", () => {
  // Two blocks 50 apart: a box beyond the second snaps 50 past it, and 50 before the first.
  const targets = new SpacingTargets([at(0), at(150)]);
  assertEquals(spacingAdjustment(targets, "x", 303, 100, 0, 50, 6), -3);
  const [after] = spacingGuides(targets, "x", 300, 100, 0, 50);
  assertEquals(after?.gap, 50);
  assertEquals(after?.gaps.map(({ from, to }) => [from, to]), [[100, 150], [250, 300]]);
  assertEquals(spacingAdjustment(targets, "x", -148, 100, 0, 50, 6), -2);
});

Deno.test("spacing: the same on the vertical axis, one above the other", () => {
  const column = new SpacingTargets([{ x: 0, y: 0, w: 50, h: 100 }, {
    x: 0,
    y: 400,
    w: 50,
    h: 100,
  }]);
  assertEquals(spacingAdjustment(column, "y", 197, 100, 0, 50, 6), 3);
  assertEquals(spacingGuides(column, "y", 200, 100, 0, 50)[0]?.gap, 100);
});

Deno.test("spacing: only the row; a frame around the box keeps it to its siblings", () => {
  // A block off the row, and blocks that only touch it, are no neighbors.
  const off = new SpacingTargets([at(0), at(400, 60), { x: 400, y: 50, w: 100, h: 50 }]);
  assertEquals(spacingAdjustment(off, "x", 198, 100, 0, 50, 6), undefined);
  // Inside a frame, blocks outside it leave no gap to share; siblings inside still do.
  const framed = new SpacingTargets([at(-500), { x: 0, y: -100, w: 1000, h: 300 }, at(1500)]);
  assertEquals(spacingAdjustment(framed, "x", 448, 100, 0, 50, 6), undefined);
  const siblings = new SpacingTargets([{ x: 0, y: -100, w: 1000, h: 300 }, at(100), at(500)]);
  assertEquals(spacingAdjustment(siblings, "x", 299, 100, 0, 50, 6), 1);
  // Overlapping neighbors leave no gap: a box between them snaps to none.
  const overlapping = new SpacingTargets([at(0), at(60), at(400)]);
  assertEquals(spacingGuides(overlapping, "x", 230, 100, 0, 50).length, 1, "only the midway gap");
});

Deno.test("spacing: the move takes the nearer of an alignment and an equal gap", () => {
  // The midway place is 200; a block whose left edge is at 203 offers an alignment 3 away.
  const rects = [at(0), at(400), { x: 203, y: 300, w: 10, h: 10 }];
  const targets = new SnapTargets(rects);
  const moving = { x: 0, y: 0, w: 100, h: 50 };
  const spaced = snapMove(targets, moving, 201, 0, 6);
  assertEquals(
    [spaced.dx, spaced.spacing.length],
    [200, 1],
    "the gap 1 away beats the line 2 away",
  );
  const aligned = snapMove(targets, moving, 204, 0, 6);
  assertEquals(aligned.dx, 203, "the line 1 away beats the gap 4 away");
  assertEquals(aligned.spacing, [], "no equal gap holds there");
});

Deno.test("hostile: a lone block, broken numbers and prototype-shaped input snap nothing", () => {
  assertEquals(spacingAdjustment(new SpacingTargets([at(0)]), "x", 150, 100, 0, 50, 6), undefined);
  assertEquals(spacingAdjustment(new SpacingTargets([]), "x", 0, 100, 0, 50, 6), undefined);
  const targets = new SpacingTargets([at(0), at(400)]);
  for (const value of NUMERIC_EDGES.filter((edge) => !Number.isFinite(edge))) {
    assertEquals(spacingAdjustment(targets, "x", value, 100, 0, 50, 6), undefined, `${value}`);
    assertEquals(spacingAdjustment(targets, "x", 200, 100, 0, 50, value), undefined, `${value}`);
    assertEquals(spacingGuides(targets, "x", 200, value, 0, 50), [], `${value}`);
  }
  assertEquals(spacingAdjustment(targets, "x", 200, -1, 0, 50, 6), undefined, "a negative size");
  assertEquals(spacingAdjustment(targets, "x", 200, 100, 0, 50, 0), undefined, "no reach");
  // Broken rectangles among the targets are left out.
  const broken: Rect[] = [at(0), { x: Number.NaN, y: 0, w: 1, h: 1 }, { x: 1, y: 0, w: -5, h: 1 }];
  for (const word of PROTOTYPE_WORDS) broken.push(JSON.parse(`{"${word}": 1}`));
  assertEquals(
    spacingAdjustment(new SpacingTargets([...broken, at(400)]), "x", 198, 100, 0, 50, 6),
    2,
  );
});

Deno.test("spacing: 1,000 moves over 10,000 blocks, with frames among them, stay cheap", () => {
  let seed = 3;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const rects: Rect[] = [];
  for (let i = 0; i < 10_000; i++) {
    rects.push({
      x: random() * 100_000,
      y: random() * 100_000,
      w: 50 + random() * 300,
      h: 50 + random() * 300,
    });
  }
  // A few frames that cross the whole board are read whole on every move.
  for (let i = 0; i < 20; i++) rects.push({ x: 0, y: i * 5000, w: 100_000, h: 4000 });
  const targets = new SpacingTargets(rects);
  const started = performance.now();
  for (let i = 0; i < 1_000; i++) {
    const x = random() * 100_000;
    const y = random() * 100_000;
    spacingAdjustment(targets, "x", x, 200, y, y + 120, 6);
    spacingAdjustment(targets, "y", y, 120, x, x + 200, 6);
  }
  const elapsed = performance.now() - started;
  assertFasterThan(elapsed, 100, `1,000 moves took ${elapsed.toFixed(1)} ms`);
});
