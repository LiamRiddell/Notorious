/**
 * @module
 * Snapping to text baselines (#1877, text.md section 8, ADR-0468): a moving text block's first
 * baseline snaps to a neighbor's first or last baseline within the snap distance, with and
 * without a turn (E3), by a move and by dragging the top edge, an edge's own snap winning when it
 * is nearer. Boundary: no baselines, a threshold of zero, a baseline just out of reach. Hostile:
 * baselines that are not numbers, a turn that is not a number, thousands of baselines read in a
 * move's budget.
 */
import { assert, assertEquals } from "@std/assert";
import {
  type Baseline,
  baselineHeight,
  BaselineTargets,
  firstBaselineOffset,
  lastBaselineOffset,
} from "../src/baselineSnapping.ts";
import { snapMove, snapResize, SnapTargets } from "../src/snapping.ts";
import { assertFasterThan } from "#test-kit";

/**
 * A neighbor's baselines: a box (lines at 100, 200 and 300) and two baselines inside it.
 */
function neighbors(): SnapTargets {
  const boxes = [{ x: 400, y: 100, w: 200, h: 200 }];
  const lines: Baseline[] = [{ y: 130, from: 400, to: 600 }, { y: 154, from: 400, to: 600 }];
  return new SnapTargets(boxes, lines);
}

/**
 * The moving block: a 100 by 30 box at the origin whose first baseline is 22 below its top.
 */
const MOVING = { x: 0, y: 0, w: 100, h: 30 };

Deno.test("baseline: the first baseline is the inset plus the ascent, the last a line lower for each more line", () => {
  const look = { insetY: 4, lineHeight: 33.6, ascent: 18 };
  assertEquals(firstBaselineOffset(look), 22);
  assertEquals(lastBaselineOffset(look, 1), 22);
  assertEquals(lastBaselineOffset(look, 3), 22 + 2 * 33.6);
  // A look that is no number gives none, and a count that is not one is a line.
  assertEquals(firstBaselineOffset({ ...look, lineHeight: 0 }), null);
  assertEquals(firstBaselineOffset({ ...look, ascent: Number.NaN }), null);
  assertEquals(firstBaselineOffset({ ...look, insetY: -1 }), null);
  assertEquals(lastBaselineOffset(look, Number.NaN), 22);
});

Deno.test("baseline: a turned block's baseline is where the turn carries its middle", () => {
  const rect = { x: 0, y: 0, w: 100, h: 40 };
  assertEquals(baselineHeight(rect, 0, 22), 22);
  // Turned half way round, the baseline 2 below the middle is 2 above it.
  const turned = baselineHeight(rect, 180, 22) ?? Number.NaN;
  assert(Math.abs(turned - 18) < 1e-9, String(turned));
  // A quarter turn puts it across from the middle, level with it.
  const quarter = baselineHeight(rect, 90, 22) ?? Number.NaN;
  assert(Math.abs(quarter - 20) < 1e-9, String(quarter));
  assertEquals(baselineHeight(rect, Number.NaN, 22), 22);
  assertEquals(baselineHeight(rect, 0, Number.NaN), null);
});

Deno.test("baseline targets: the nearest within the distance, the lower of two equal", () => {
  const targets = new BaselineTargets([{ y: 100, from: 0, to: 10 }, { y: 110, from: 20, to: 30 }]);
  assertEquals(targets.size, 2);
  assertEquals(targets.nearest(103, 6), 100);
  assertEquals(targets.nearest(107, 6), 110);
  assertEquals(targets.nearest(105, 6), 100, "the lower when equally near");
  assertEquals(targets.nearest(120, 6), undefined);
  assertEquals(targets.nearest(100, 0), undefined);
  assertEquals(targets.span(100, 0.5), { from: 0, to: 10 });
  assertEquals(targets.span(105, 6), { from: 0, to: 30 });
  assertEquals(targets.span(200, 1), undefined);
});

Deno.test("baseline snap: a move's first baseline lands on a neighbor's first baseline", () => {
  // The block's first baseline is 22 below its top: at dy 105 it is at 127, 3 above 130.
  const snapped = snapMove(neighbors(), MOVING, 400, 105, 6, 22);
  assertEquals(snapped.dy, 108);
  const guide = snapped.guides.find((each) => each.baseline === true);
  assertEquals(guide?.axis, "y");
  assertEquals(guide?.position, 130);
  assertEquals(guide?.from, 0 + 400, "the guide runs from the moving block's left edge");
  assertEquals(guide?.to, 600, "to the far end of the neighbor");
});

Deno.test("baseline snap: a move's first baseline lands on a neighbor's last baseline", () => {
  // At dy 130 it sits at 152, 2 above the last baseline 154, and no edge is near.
  const snapped = snapMove(neighbors(), MOVING, 400, 130, 6, 22);
  assertEquals(snapped.dy, 132);
  assertEquals(snapped.guides.find((each) => each.baseline === true)?.position, 154);
});

Deno.test("baseline snap: out of reach, or with no baseline given, the move is as it was", () => {
  const far = snapMove(neighbors(), MOVING, 400, 300, 6, 22);
  assertEquals(far.dy, 300);
  assertEquals(far.guides.filter((each) => each.baseline === true), []);
  const without = snapMove(neighbors(), MOVING, 400, 105, 6);
  assertEquals(without.guides.filter((each) => each.baseline === true), []);
  const off = snapMove(neighbors(), MOVING, 400, 105, 0, 22);
  assertEquals(off.dy, 105);
});

Deno.test("baseline snap: an edge or center line nearer than the baseline wins", () => {
  // The neighbor's top is 100: the moving top at dy 99 is 1 away, and the baseline at 121 is 9 from 130, out of reach.
  const snapped = snapMove(neighbors(), MOVING, 400, 99, 6, 22);
  assertEquals(snapped.dy, 100);
  assertEquals(snapped.guides.filter((each) => each.baseline === true), []);
});

Deno.test("baseline snap: dragging the top edge puts the baseline on a neighbor's", () => {
  const edges = { left: false, right: false, top: true, bottom: false };
  // The raw top is 109 and the box ends at 139: the baseline 22 below the top is at 131.
  const raw = { x: 0, y: 109, w: 100, h: 30 };
  const snapped = snapResize(neighbors(), raw, edges, 6, 22);
  assertEquals(snapped.rect.y, 108);
  assertEquals(snapped.rect.h, 31, "the bottom edge stays where it was");
  assertEquals(snapped.guides.find((each) => each.baseline === true)?.position, 130);
  // Without the baseline, or dragging the bottom edge instead, nothing snaps to one.
  assertEquals(snapResize(neighbors(), raw, edges, 6).rect.y, 109);
  const bottom = { left: false, right: false, top: false, bottom: true };
  assertEquals(snapResize(neighbors(), raw, bottom, 6, 22).rect.y, 109);
});

Deno.test("baseline snap: a drag that would leave the block thinner than one unit is not taken", () => {
  const edges = { left: false, right: false, top: true, bottom: false };
  const raw = { x: 0, y: 107, w: 100, h: 1 };
  const snapped = snapResize(neighbors(), raw, edges, 6, 22);
  assert(snapped.rect.h >= 1);
});

Deno.test("baseline targets: hostile baselines are left out, and thousands are read in a move's budget", () => {
  const lines: Baseline[] = [
    { y: Number.NaN, from: 0, to: 1 },
    { y: Number.POSITIVE_INFINITY, from: 0, to: 1 },
    { y: 5, from: Number.NaN, to: 1 },
  ];
  assertEquals(new BaselineTargets(lines).size, 0);
  assertEquals(new BaselineTargets().nearest(1, 6), undefined);
  const many = Array.from({ length: 20_000 }, (_, index) => ({ y: index * 40, from: 0, to: 100 }));
  const targets = new SnapTargets([], many);
  const started = performance.now();
  for (let step = 0; step < 1_000; step++) snapMove(targets, MOVING, 0, step * 7, 6, 22);
  assertFasterThan(performance.now() - started, 200, "a thousand moves among 20,000 baselines");
  assertEquals(snapMove(new SnapTargets([], lines), MOVING, 0, 5, 6, Number.NaN).dy, 5);
});

Deno.test("baseline targets: flat baselines sort and read as the objects do, leaving out what is no number", () => {
  const lines: Baseline[] = [
    { y: 40, from: 5, to: 1 },
    { y: 10, from: 0, to: 3 },
    { y: 25, from: 2, to: 9 },
  ];
  const flat = lines.flatMap((line) => [line.y, line.from, line.to]);
  const fromFlat = BaselineTargets.fromFlat(flat);
  const fromObjects = new BaselineTargets(lines);
  for (const value of [0, 9, 12, 24, 26, 39, 41, 100]) {
    assertEquals(fromFlat.nearest(value, 6), fromObjects.nearest(value, 6));
    assertEquals(fromFlat.span(value, 6), fromObjects.span(value, 6));
  }
  // A stretch written backwards is read the right way round.
  assertEquals(fromFlat.span(40, 0.5), { from: 1, to: 5 });
  // Values that are no number, and a trailing part of a line, are left out.
  assertEquals(
    BaselineTargets.fromFlat([Number.NaN, 0, 1, 5, 0, Number.POSITIVE_INFINITY, 7, 0, 1, 9, 9])
      .size,
    1,
  );
  assertEquals(BaselineTargets.fromFlat([]).size, 0);
});
