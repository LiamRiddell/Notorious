/**
 * @module
 * Snapping while a bend is dragged (ADR-0198 addendum): the blocks nearest the pointer, capped; a
 * dragged point or piece catching the line's own points and the block lines within reach, with a
 * guide for each; nothing allocated per move; and hostile numbers, words and sizes answered as
 * they are, never with a wrong guide.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, present } from "#test-kit";
import type { Waypoint } from "@notorious/model/blocks";
import { BEND_SNAP_CAP, BendSnapper, bendSnapThreshold, nearestRects } from "../src/bendSnap.ts";
import { bendOwnPoints, type BendTarget, dragBend, startBend } from "../src/bendInput.ts";
import { SNAP_DISTANCE, SnapTargets } from "../src/snapping.ts";

const BLOCKS = new SnapTargets([{ x: 100, y: 0, w: 100, h: 60 }, { x: 400, y: 300, w: 80, h: 40 }]);

Deno.test("nearestRects: the nearest first, at most the cap, finite only", () => {
  const rects = [
    { x: 500, y: 0, w: 10, h: 10 },
    { x: 0, y: 0, w: 10, h: 10 },
    { x: 100, y: 0, w: 10, h: 10 },
    { x: Number.NaN, y: 0, w: 10, h: 10 },
  ];
  assertEquals(nearestRects(rects, { x: 0, y: 0 }, 2).map((rect) => rect.x), [0, 100]);
  assertEquals(nearestRects(rects, { x: 0, y: 0 }, 99).length, 3);
  assertEquals(nearestRects(rects, { x: 0, y: 0 }, 0), []);
  assertEquals(nearestRects(rects, { x: 0, y: 0 }, -3), []);
  assertEquals(nearestRects(rects, { x: 0, y: 0 }, Number.NaN), []);
  assertEquals(nearestRects(rects, { x: Number.NaN, y: 0 }, 5), []);
  assertEquals(nearestRects([], { x: 0, y: 0 }, 5), []);
});

Deno.test("nearestRects: a huge board is cut to the cap", () => {
  const many = Array.from({ length: 5000 }, (_, at) => ({ x: at * 10, y: 0, w: 5, h: 5 }));
  const kept = nearestRects(many, { x: 0, y: 0 }, BEND_SNAP_CAP);
  assertEquals(kept.length, BEND_SNAP_CAP);
  assertEquals(kept[0]?.x, 0);
  assertEquals(kept[BEND_SNAP_CAP - 1]?.x, (BEND_SNAP_CAP - 1) * 10);
});

Deno.test("bendSnapThreshold: six pixels in board units, nothing for a bad zoom", () => {
  assertEquals(bendSnapThreshold(1), SNAP_DISTANCE);
  assertEquals(bendSnapThreshold(2), SNAP_DISTANCE / 2);
  for (const zoom of [0, -1, Number.NaN, Infinity]) assertEquals(bendSnapThreshold(zoom), 0);
});

Deno.test("snapPoint: catches a block edge and the line's own end, one guide each", () => {
  const snapper = new BendSnapper(BLOCKS, [{ x: 250, y: 200 }, { x: 600, y: 200 }]);
  const caught = snapper.snapPoint({ x: 103, y: 197 }, 6);
  // x meets the left edge of the first block, y the level of both ends.
  assertEquals([caught.x, caught.y], [100, 200]);
  assertEquals(snapper.guides.length, 2);
  const [vertical, level] = snapper.guides;
  assertEquals([vertical?.axis, vertical?.position], ["x", 100]);
  assertEquals([level?.axis, level?.position], ["y", 200]);
  // The level guide runs from the point out to the ends it holds.
  assertEquals([level?.from, level?.to], [100, 600]);
  // A vertical guide reaches the block's extent and the point.
  assertEquals([vertical?.from, vertical?.to], [0, 200]);
});

Deno.test("snapPoint: out of reach nothing moves and no guide is drawn", () => {
  const snapper = new BendSnapper(BLOCKS, [{ x: 250, y: 200 }]);
  const far = snapper.snapPoint({ x: 140, y: 120 }, 6);
  assertEquals([far.x, far.y], [140, 120]);
  assertEquals(snapper.guides.length, 0);
  // Exactly the reach still catches; a hair beyond does not.
  assertEquals(snapper.snapPoint({ x: 256, y: 120 }, 6).x, 250);
  assertEquals(snapper.snapPoint({ x: 256.5, y: 120 }, 6).x, 256.5);
});

Deno.test("snapPoint: the middle line of a block is a target too", () => {
  const snapper = new BendSnapper(BLOCKS, []);
  assertEquals(snapper.snapPoint({ x: 152, y: 100 }, 6).x, 150);
  assertEquals(snapper.snapPoint({ x: 0, y: 32 }, 6).y, 30);
});

Deno.test("snapPoint: allocates no new point or guide per move", () => {
  const snapper = new BendSnapper(BLOCKS, [{ x: 250, y: 200 }]);
  const one = snapper.snapPoint({ x: 101, y: 201 }, 6);
  const guides = snapper.guides;
  const first = guides[0];
  const two = snapper.snapPoint({ x: 99, y: 199 }, 6);
  assert(one === two, "the same point object");
  assert(guides === snapper.guides && snapper.guides[0] === first, "the same guides");
});

Deno.test("snapAxis: a piece's position catches a line and draws its guide along the piece", () => {
  const snapper = new BendSnapper(BLOCKS, [{ x: 330, y: 0 }]);
  assertEquals(snapper.snapAxis("x", 333, 50, 350, 6), 330);
  const [guide] = snapper.guides;
  assertEquals([guide?.axis, guide?.position], ["x", 330]);
  assertEquals([guide?.from, guide?.to], [0, 350]);
  assertEquals(snapper.snapAxis("x", 360, 50, 350, 6), 360);
  assertEquals(snapper.guides.length, 0);
  snapper.clear();
  assertEquals(snapper.guides.length, 0);
});

Deno.test("hostile numbers are answered as given, with no guide", async () => {
  await expectPrototypeUntouched(() => {
    const snapper = new BendSnapper(BLOCKS, [{ x: Number.NaN, y: 1 }, { x: 5, y: Infinity }]);
    for (const edge of NUMERIC_EDGES) {
      if (typeof edge !== "number") continue;
      const point = snapper.snapPoint({ x: edge, y: edge }, 6);
      assert(Number.isFinite(point.x) === Number.isFinite(edge));
      const axis = snapper.snapAxis("y", edge, edge, edge, 6);
      assert(Number.isFinite(axis) === Number.isFinite(edge));
      snapper.snapPoint({ x: 1, y: 1 }, edge);
    }
    assertEquals(snapper.snapPoint({ x: 3, y: 4 }, 0).x, 3);
    assertEquals(snapper.snapPoint({ x: 3, y: 4 }, Number.NaN).y, 4);
  });
});

/**
 * A bend target for the waypoint at index 0 of a line from (0, 100) to (600, 100).
 */
function waypointTarget(waypoints: readonly Waypoint[]): BendTarget {
  return {
    connector: "line",
    handle: { kind: "waypoint", index: 0, at: waypoints[0] ?? { x: 0, y: 0 } },
    waypoints,
    start: { x: 0, y: 100 },
    end: { x: 600, y: 100 },
  };
}

Deno.test("bendOwnPoints: the ends and the other waypoints, or the route less the moved piece", () => {
  const list = [{ x: 200, y: 50 }, { x: 300, y: 80 }];
  assertEquals(bendOwnPoints(waypointTarget(list)), [
    { x: 0, y: 100 },
    { x: 600, y: 100 },
    { x: 300, y: 80 },
  ]);
  const stretch = {
    ...waypointTarget(list),
    handle: { kind: "stretch" as const, index: 0, at: present(list[0]) },
  };
  assertEquals(bendOwnPoints(stretch).length, 4);
  const route = [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 90 }, { x: 130, y: 90 }];
  const segment: BendTarget = {
    ...waypointTarget([]),
    handle: { kind: "segment", index: 1, axis: "x", at: { x: 50, y: 45 } },
    route,
  };
  assertEquals(bendOwnPoints(segment), [{ x: 0, y: 0 }, { x: 130, y: 90 }]);
});

Deno.test("dragBend: a waypoint snaps to a block edge with a guide, and without a snapper keeps the old snap", () => {
  const target = waypointTarget([{ x: 200, y: 50 }]);
  const gesture = startBend(target, { x: 0, y: 0 }, new BendSnapper(BLOCKS, bendOwnPoints(target)));
  assert(dragBend(gesture, { x: 50, y: 50 }, { x: 103, y: 40 }, 1, 6));
  assertEquals(gesture.points, [{ x: 100, y: 40 }]);
  assertEquals(gesture.snapper?.guides.length, 1);
  // Without a snapper the neighbor's level line (the line's end at y 100) still catches.
  const plain = startBend(target, { x: 0, y: 0 });
  dragBend(plain, { x: 50, y: 50 }, { x: 103, y: 97 }, 1, 6);
  assertEquals(plain.points, [{ x: 103, y: 100 }]);
});

Deno.test("dragBend: a segment catches an edge, the offset follows the snapped position", () => {
  const route = [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 90 }, { x: 130, y: 90 }];
  const target: BendTarget = {
    ...waypointTarget([]),
    handle: { kind: "segment", index: 1, axis: "x", at: { x: 50, y: 45 } },
    route,
  };
  const snapper = new BendSnapper(BLOCKS, bendOwnPoints(target));
  const gesture = startBend(target, { x: 0, y: 0 }, snapper);
  // Pulled 47 right, the piece would sit at x 97, three from the block edge at 100.
  dragBend(gesture, { x: 47, y: 30 }, { x: 0, y: 0 }, 1, 6);
  assertEquals(gesture.points, [{ x: 100, y: 0 }, { x: 100, y: 90 }]);
  assertEquals(snapper.guides.length, 1);
});
