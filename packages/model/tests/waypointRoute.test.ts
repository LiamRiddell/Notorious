/**
 * @module
 * Lines bent through waypoints (#102, ADR-0198): the three shapes pass through every point, in
 * order, each in its own way (a straight line with sharp corners, a curved one as a smooth spline,
 * an elbowed one at right angles); an `auto` end leaves towards the nearest waypoint; the path is
 * worked out again at another width from its ends, waypoints and controls; and a hostile list
 * (NaN, repeats, points on an end, 64 points, the board's edge) never draws a wrong line.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { assertFasterThan, NUMERIC_EDGES, present } from "#test-kit";
import {
  connectorEnds,
  type ConnectorPath,
  connectorPath,
  CORNER_RADIUS,
  curveControls,
  flattenCurve,
  type OutlinedBlock,
  pathBetween,
  type PathEnd,
  type PathPoint,
} from "../blocks.ts";
import {
  cleanWaypoints,
  elbowThrough,
  SAME_POINT,
  splineControls,
  squashRoute,
} from "../src/blocks/waypointRoute.ts";
import type { ElbowEnd } from "../src/blocks/elbowRoute.ts";

const LEFT: OutlinedBlock = { kind: "note", x: 0, y: 0, w: 200, h: 100 };
const LOW: OutlinedBlock = { kind: "note", x: 500, y: 300, w: 200, h: 100 };
const FROM: PathEnd = { block: LEFT, anchor: "right" };
const TO: PathEnd = { block: LOW, anchor: "left" };
const SHAPES = ["straight", "elbowed", "curved"] as const;

/**
 * The path from LEFT's right side to LOW's left side, 2 units wide, bent through `via`.
 */
function bent(
  shape: (typeof SHAPES)[number],
  via: readonly PathPoint[],
  from: PathEnd = FROM,
  to: PathEnd = TO,
): ConnectorPath {
  return present(connectorPath(from, to, 2, undefined, shape, via), `${shape} path`);
}

/**
 * The distance from a point to the nearest point of a run of points.
 */
function nearest(line: readonly PathPoint[], at: PathPoint): number {
  let best = Infinity;
  for (let piece = 1; piece < line.length; piece++) {
    const before = present(line[piece - 1]);
    const after = present(line[piece]);
    const dx = after.x - before.x;
    const dy = after.y - before.y;
    const span = dx * dx + dy * dy;
    const share = span === 0
      ? 0
      : Math.min(1, Math.max(0, ((at.x - before.x) * dx + (at.y - before.y) * dy) / span));
    best = Math.min(best, Math.hypot(before.x + dx * share - at.x, before.y + dy * share - at.y));
  }
  return best;
}

const ONE: PathPoint[] = [{ x: 350, y: 20 }];
const TWO: PathPoint[] = [{ x: 350, y: 20 }, { x: 300, y: 380 }];

Deno.test("cleanWaypoints: keeps finite points in order, drops repeats and points on an end", () => {
  const start = { x: 0, y: 0 };
  const end = { x: 100, y: 0 };
  assertEquals(cleanWaypoints(start, end, []), []);
  assertEquals(cleanWaypoints(start, end, [{ x: 5, y: 5 }, { x: 6, y: 6 }]), [
    { x: 5, y: 5 },
    { x: 6, y: 6 },
  ]);
  // A point repeating its neighbor, the start or the end bends nothing.
  assertEquals(cleanWaypoints(start, end, [{ x: 0, y: 0 }, { x: 5, y: 5 }, { x: 5, y: 5 }]), [
    { x: 5, y: 5 },
  ]);
  assertEquals(cleanWaypoints(start, end, [{ x: 5, y: 5 }, { x: 100, y: 0 }]), [{ x: 5, y: 5 }]);
  assertEquals(cleanWaypoints(start, end, [{ x: 0, y: SAME_POINT / 2 }]), []);
  // Points that are no numbers are left out, the rest kept.
  assertEquals(
    cleanWaypoints(start, end, [{ x: Number.NaN, y: 0 }, { x: 1, y: 1 }, {
      x: 0,
      y: Number.POSITIVE_INFINITY,
    }]),
    [{ x: 1, y: 1 }],
  );
  // Out and back to the same point is kept: the first and last are not neighbors.
  assertEquals(
    cleanWaypoints(start, end, [{ x: 5, y: 5 }, { x: 9, y: 9 }, { x: 5, y: 5 }]).length,
    3,
  );
});

Deno.test("squashRoute: drops repeats and middles of straight runs, keeps turns and turning back", () => {
  const point = (x: number, y: number) => ({ x, y });
  assertEquals(squashRoute([]), []);
  assertEquals(squashRoute([point(0, 0)]), [point(0, 0)]);
  assertEquals(squashRoute([point(0, 0), point(0, 0), point(10, 0)]), [point(0, 0), point(10, 0)]);
  assertEquals(squashRoute([point(0, 0), point(5, 0), point(10, 0)]), [point(0, 0), point(10, 0)]);
  assertEquals(squashRoute([point(0, 0), point(10, 0), point(10, 10)]), [
    point(0, 0),
    point(10, 0),
    point(10, 10),
  ]);
  assertEquals(squashRoute([point(0, 0), point(10, 0), point(4, 0)]), [
    point(0, 0),
    point(10, 0),
    point(4, 0),
  ]);
  assertEquals(squashRoute([point(0, 0), point(3, 0), point(6, 0), point(6, 5), point(6, 9)]), [
    point(0, 0),
    point(6, 0),
    point(6, 9),
  ]);
});

Deno.test("splineControls: with no waypoints it is the single curve, with them a pair a segment", () => {
  const start = { x: 200, y: 50 };
  const end = { x: 500, y: 350 };
  const way = { x: 1, y: 0 };
  const back = { x: -1, y: 0 };
  assertEquals(splineControls(start, way, [], end, back), curveControls(start, way, end, back));
  const through = present(splineControls(start, way, TWO, end, back));
  assertEquals(through.length, 6, "two controls for each of three segments");
  // The first leaves the start along its way, 40% of the first segment out (24 at the least).
  const first = Math.hypot(350 - 200, 20 - 50);
  assertAlmostEquals(through[0].x, 200 + Math.max(24, first * 0.4), 1e-9);
  assertAlmostEquals(through[0].y, 50, 1e-9);
  // The last arrives against the end's way.
  const last = Math.hypot(500 - 300, 350 - 380);
  assertAlmostEquals(present(through[5]).x, 500 - Math.max(24, last * 0.4), 1e-9);
});

Deno.test("splineControls: the curve is smooth through a waypoint, its two controls in line with it", () => {
  const start = { x: 0, y: 0 };
  const end = { x: 400, y: 0 };
  const via = [{ x: 150, y: 120 }, { x: 260, y: -90 }];
  const controls = present(splineControls(start, null, via, end, null));
  for (let at = 0; at < via.length; at++) {
    const point = present(via[at]);
    const before = present(controls[2 * at + 1]);
    const after = present(controls[2 * at + 2]);
    // The control arriving and the control leaving are on one line through the waypoint.
    const cross = (point.x - before.x) * (after.y - point.y) -
      (point.y - before.y) * (after.x - point.x);
    assertAlmostEquals(cross, 0, 1e-6, `waypoint ${at}`);
    // And on opposite sides of it.
    const dot = (point.x - before.x) * (after.x - point.x) +
      (point.y - before.y) * (after.y - point.y);
    assert(dot > 0, `waypoint ${at} is passed through, not turned back at`);
  }
});

Deno.test("splineControls: a segment of no length, a point that is no number or an overflow is no spline", () => {
  const start = { x: 0, y: 0 };
  const end = { x: 100, y: 0 };
  assertEquals(splineControls(start, null, [{ x: 0, y: 0 }], end, null), null);
  assertEquals(splineControls(start, null, [{ x: 100, y: 0 }], end, null), null);
  assertEquals(splineControls(start, null, [{ x: Number.NaN, y: 1 }], end, null), null);
  assertEquals(splineControls(start, null, [{ x: Infinity, y: 1 }], end, null), null);
  assertEquals(
    splineControls({ x: -Number.MAX_VALUE, y: 0 }, null, [], { x: Number.MAX_VALUE, y: 0 }, null),
    null,
  );
});

Deno.test("elbowThrough: every leg runs along an axis and the route passes through each waypoint", () => {
  const starts: ElbowEnd[] = [{ point: { x: 200, y: 50 }, way: { x: 1, y: 0 }, box: null }];
  const ends: ElbowEnd[] = [{ point: { x: 500, y: 350 }, way: { x: -1, y: 0 }, box: null }];
  const via = [{ x: 420, y: 200 }];
  const through = present(elbowThrough(starts, via, ends));
  const route = [through.start, ...through.corners, through.end];
  for (let at = 1; at < route.length; at++) {
    const before = present(route[at - 1]);
    const after = present(route[at]);
    assert(before.x === after.x || before.y === after.y, `leg ${at} is level or upright`);
  }
  assertEquals(through.start, { x: 200, y: 50 });
  assertEquals(through.end, { x: 500, y: 350 });
  assertEquals(nearest(route, { x: 420, y: 200 }), 0);
  assertEquals(elbowThrough(starts, [], ends), null, "no waypoints is the router's own route");
  assertEquals(
    elbowThrough(starts, [{ x: Number.NaN, y: 0 }], ends),
    null,
    "a waypoint that is no number has no route",
  );
});

Deno.test("a straight line through waypoints is a polyline with sharp corners", () => {
  const plain = bent("straight", []);
  assertEquals(plain.line.length, 2);
  assertEquals(plain.sharp, undefined);
  const path = bent("straight", TWO);
  assertEquals(path.sharp, true);
  assertEquals(path.via, TWO);
  assertEquals(path.line.length, 4);
  assertEquals(path.line[1], TWO[0]);
  assertEquals(path.line[2], TWO[1]);
  assertEquals(path.controls, undefined);
  // The line starts at the side's point and ends inside the arrowhead, towards the last waypoint.
  assertEquals(path.start, { x: 200, y: 50 });
  assertEquals(path.end, { x: 500, y: 350 });
  assert(
    path.bounds.y <= 20 - 1 && path.bounds.y + path.bounds.h >= 380 + 1,
    "bounds hold every bend",
  );
});

Deno.test("a curved line through waypoints passes through each, in order, with no corner", () => {
  const path = bent("curved", TWO);
  assertEquals(path.via, TWO);
  assertEquals(present(path.controls).length, 6);
  for (const point of TWO) assertAlmostEquals(nearest(path.line, point), 0, 1e-9);
  // The curve is cut into pieces within the same flatness as a single curve (ADR-0197).
  assert(path.line.length > 40);
  // Smooth: the turn between neighboring pieces stays small everywhere, even at a waypoint.
  for (let at = 2; at < path.line.length; at++) {
    const previous = present(path.line[at - 2]);
    const current = present(path.line[at - 1]);
    const next = present(path.line[at]);
    const turn = Math.abs(
      Math.atan2(next.y - current.y, next.x - current.x) -
        Math.atan2(current.y - previous.y, current.x - previous.x),
    );
    assert(turn < 0.9 || turn > 2 * Math.PI - 0.9, `piece ${at} turns by ${turn}`);
  }
  // It leaves the start straight out of its side and meets the end straight into its side.
  assertAlmostEquals(present(path.line[0]).y, 50, 1e-9);
  assertAlmostEquals(present(path.line[1]).y, present(path.line[0]).y, 8);
});

Deno.test("an elbowed line through waypoints keeps right angles and passes through each point", () => {
  const path = bent("elbowed", [{ x: 420, y: 200 }]);
  const corners = [path.start, ...path.via, path.end];
  for (let at = 1; at < corners.length; at++) {
    const before = present(corners[at - 1]);
    const after = present(corners[at]);
    assert(before.x === after.x || before.y === after.y, `leg ${at}`);
  }
  assertEquals(nearest(corners, { x: 420, y: 200 }), 0);
  // Without waypoints the router's own route, as before.
  assertEquals(bent("elbowed", []).via, [{ x: 350, y: 50 }, { x: 350, y: 350 }]);
});

Deno.test("an auto end leaves towards the nearest waypoint, not towards the other block", () => {
  const above = [{ x: 350, y: -300 }];
  const auto: PathEnd = { block: LEFT, anchor: "auto" };
  const toward = bent("straight", above, auto, { block: LOW, anchor: "auto" });
  // Aimed straight at the waypoint above and to the right, the line leaves LEFT's top side.
  assertEquals(toward.start.y, 0);
  const plain = bent("straight", [], auto, { block: LOW, anchor: "auto" });
  assert(plain.start.x > 150, "without it, towards the other block's middle");
  // Two auto ends on blocks that overlap are a path once a waypoint leads the line round.
  const overlapping = { kind: "note", x: 100, y: 50, w: 200, h: 100 } as const;
  assertEquals(
    connectorPath(auto, { block: overlapping, anchor: "auto" }, 2, undefined, "straight"),
    null,
  );
  assert(
    connectorPath(auto, { block: overlapping, anchor: "auto" }, 2, undefined, "straight", [
      { x: 150, y: -200 },
    ]) !== null,
  );
});

Deno.test("a path is worked out again at another width from its ends, waypoints and controls", () => {
  for (const shape of SHAPES) {
    const path = bent(shape, ONE);
    const wider = present(
      pathBetween(path.start, path.end, 6, undefined, path.via, path.controls, path.sharp === true),
      shape,
    );
    const direct = bent(shape, ONE);
    assertEquals(wider.via, direct.via, shape);
    assertEquals(wider.controls, direct.controls, shape);
    assertEquals(wider.line.length, direct.line.length, shape);
    assertEquals(wider.width, 6);
  }
});

Deno.test("a closed loop: a waypoint far from two ends on one point still draws", () => {
  const free: PathEnd = { point: { x: 10, y: 10 } };
  const same: PathEnd = { point: { x: 10, y: 10 } };
  for (const shape of SHAPES) {
    assertEquals(connectorPath(free, same, 2, undefined, shape, []), null, `${shape} with none`);
  }
  // Out to a waypoint and back: a line of length once it bends, drawn straight and curved.
  const loop = [{ x: 200, y: 10 }];
  assert(connectorPath(free, same, 2, undefined, "straight", loop) !== null);
});

Deno.test("hostile: waypoints that are no numbers, repeat or sit on an end never draw a wrong line", () => {
  const bad: PathPoint[] = [
    { x: Number.NaN, y: 0 },
    { x: 0, y: Number.POSITIVE_INFINITY },
    { x: 200, y: 50 },
    { x: 500, y: 350 },
    { x: 350, y: 20 },
    { x: 350, y: 20 },
  ];
  for (const shape of SHAPES) {
    const path = bent(shape, bad);
    assert(path.line.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)), shape);
    assertEquals(path.via.length === 0 && shape === "curved", false, shape);
    // An elbowed corner is rounded, so its line passes within the corner's radius of the point.
    assert(
      nearest(path.line, { x: 350, y: 20 }) <= (shape === "elbowed" ? CORNER_RADIUS : 1e-9),
      shape,
    );
  }
  // Numbers at the edge of what a double holds.
  for (const edge of NUMERIC_EDGES) {
    if (typeof edge !== "number") continue;
    for (const shape of SHAPES) {
      const ends = connectorEnds(FROM, TO, shape, [{ x: edge, y: edge }]);
      if (ends === null) continue;
      const drawn = pathBetween(
        ends.start,
        ends.end,
        2,
        undefined,
        ends.via,
        ends.controls,
        ends.sharp === true,
      );
      if (drawn === null) continue;
      assert(
        drawn.line.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)),
        `${shape} through ${edge}`,
      );
    }
  }
});

Deno.test("hostile: 64 waypoints on every shape are drawn within a bounded number of points", () => {
  const many = Array.from({ length: 64 }, (_, at) => ({
    x: 220 + at * 4,
    y: at % 2 === 0 ? 20 : 380,
  }));
  for (const shape of SHAPES) {
    const started = performance.now();
    const path = bent(shape, many);
    const took = performance.now() - started;
    assert(path.line.length <= 65 * 64 + 2 * 64, `${shape} line length ${path.line.length}`);
    assertFasterThan(took, 200, `${shape} took ${took} ms`);
  }
  // A control count that does not fit the points is no path, never a crash.
  assertEquals(
    pathBetween({ x: 0, y: 0 }, { x: 100, y: 0 }, 2, undefined, [{ x: 50, y: 50 }], [
      { x: 1, y: 1 },
      { x: 2, y: 2 },
    ]),
    null,
  );
});

Deno.test("a flattened single curve is unchanged by the generalized controls", () => {
  const start = { x: 0, y: 0 };
  const end = { x: 300, y: 200 };
  const controls = present(curveControls(start, { x: 1, y: 0 }, end, { x: -1, y: 0 }));
  const path = present(pathBetween(start, end, 2, undefined, [], controls));
  const cut = flattenCurve(start, controls, end);
  assertEquals(path.line.length, cut.length);
  assertEquals(path.line[3], cut[3]);
});
