/**
 * @module
 * Elbowed connectors with waypoints that go around blocks (#522, ADR-0251 addendum): each stretch
 * between two waypoints is routed like a whole line, with no stub at a waypoint, and the line
 * still passes through every waypoint. The hostile cases (a waypoint off the route, out of order,
 * past the limit, inside a block, repeated, or no number) give a route or the route as it was,
 * never a crash or a hang.
 */
import { assert, assertEquals } from "@std/assert";
import {
  AVOID_MARGIN,
  avoidRoute,
  avoidThrough,
  MAX_AVOID_WAYPOINTS,
  MAX_COORDINATE,
} from "../module.ts";
import { STUB } from "../src/blocks/elbowRoute.ts";
import type { RouteBox, RoutePoint } from "../src/blocks/elbowRoute.ts";
import { assertFasterThan } from "#test-kit";

/**
 * A box.
 */
function box(x: number, y: number, w: number, h: number): RouteBox {
  return { x, y, w, h };
}

/**
 * Whether a run of points keeps out of the inside of the boxes grown by the margin.
 */
function keepsOut(points: readonly RoutePoint[], boxes: readonly RouteBox[]): boolean {
  for (let at = 1; at < points.length; at++) {
    const from = points[at - 1];
    const to = points[at];
    if (from === undefined || to === undefined) continue;
    for (const each of boxes) {
      const hit = Math.min(from.x, to.x) < each.x + each.w + AVOID_MARGIN &&
        Math.max(from.x, to.x) > each.x - AVOID_MARGIN &&
        Math.min(from.y, to.y) < each.y + each.h + AVOID_MARGIN &&
        Math.max(from.y, to.y) > each.y - AVOID_MARGIN;
      if (hit) return false;
    }
  }
  return true;
}

/**
 * Whether every step of a run goes along an axis.
 */
function rightAngled(points: readonly RoutePoint[]): boolean {
  return points.every((point, at) => {
    const last = points[at - 1];
    return last === undefined || last.x === point.x || last.y === point.y;
  });
}

/**
 * Whether a route passes through a point: the point lies on one of its runs.
 */
function passesThrough(points: readonly RoutePoint[], spot: RoutePoint): boolean {
  return points.some((to, at) => {
    const from = points[at - 1];
    return from !== undefined &&
      spot.x >= Math.min(from.x, to.x) && spot.x <= Math.max(from.x, to.x) &&
      spot.y >= Math.min(from.y, to.y) && spot.y <= Math.max(from.y, to.y) &&
      (from.x === to.x ? spot.x === from.x : spot.y === from.y);
  });
}

const START = { x: 0, y: 0 };
const END = { x: 400, y: 0 };
const BENT = [{ x: 200, y: 0 }, { x: 200, y: 200 }, { x: 400, y: 200 }];
const HERE = { x: 200, y: 200 };

Deno.test("avoid through: a stretch to a waypoint goes round a block and the line still meets the waypoint", () => {
  const wall = box(150, -40, 100, 80);
  const via = avoidThrough({
    start: START,
    end: END,
    via: BENT,
    waypoints: [HERE],
    obstacles: [wall],
  });
  const run = [START, ...via, END];
  assert(rightAngled(run), JSON.stringify(run));
  assert(passesThrough(run, HERE), "it still meets the waypoint");
  assert(keepsOut([{ x: STUB, y: 0 }, ...via, { x: END.x, y: STUB }], [wall]), JSON.stringify(run));
  assert(via.some((point) => point.x === 150 - AVOID_MARGIN), "it passes the block's west side");
  assert(keepsOut([{ x: STUB, y: 0 }, ...via.slice(0, 2)], [wall]));
});

Deno.test("avoid through: a waypoint on a straight run is a place to meet, with no stub", () => {
  const wall = box(300, -40, 40, 80);
  const waypoint = { x: 200, y: 0 };
  const via = avoidThrough({
    start: START,
    end: END,
    via: [],
    waypoints: [waypoint],
    obstacles: [wall],
  });
  const run = [START, ...via, END];
  assert(rightAngled(run));
  assert(passesThrough(run, waypoint));
  assert(keepsOut([{ x: STUB, y: 0 }, ...via, { x: END.x - STUB, y: 0 }], [wall]));
  assert(via.length >= 2, "the second stretch goes round");
});

Deno.test("avoid through: a second stretch may leave its waypoint any way", () => {
  // The block stands right of the waypoint, so the stretch leaves it upward at once.
  const wall = box(215, -20, 120, 60);
  const waypoint = { x: 200, y: 0 };
  const via = avoidThrough({
    start: START,
    end: END,
    via: [],
    waypoints: [waypoint],
    obstacles: [wall],
  });
  const run = [START, ...via, END];
  assert(passesThrough(run, waypoint));
  assert(
    keepsOut([{ x: STUB, y: 0 }, ...via, { x: END.x - STUB, y: 0 }], [wall]) || via.length === 0,
  );
});

Deno.test("avoid through: with no waypoints it is the whole-line router", () => {
  const input = { start: START, end: END, via: [], obstacles: [box(150, -40, 100, 80)] };
  assertEquals(avoidThrough({ ...input, waypoints: [] }), avoidRoute(input));
});

Deno.test("avoid through: a route clear of every block is kept, and the same input twice gives the same answer", () => {
  const clear = {
    start: START,
    end: END,
    via: BENT,
    waypoints: [HERE],
    obstacles: [box(0, 500, 9, 9)],
  };
  assertEquals(avoidThrough(clear), BENT);
  const blocked = { ...clear, obstacles: [box(150, -40, 100, 80)] };
  assertEquals(avoidThrough(blocked), avoidThrough(blocked));
});

Deno.test("hostile: a waypoint off the route, out of order, or past the limit leaves the line as it was", () => {
  const base = { start: START, end: END, via: BENT, obstacles: [box(150, -40, 100, 80)] };
  assertEquals(avoidThrough({ ...base, waypoints: [{ x: 1, y: 77 }] }), BENT);
  assertEquals(avoidThrough({ ...base, waypoints: [{ x: 400, y: 200 }, HERE] }), BENT);
  const many = Array.from({ length: MAX_AVOID_WAYPOINTS + 1 }, () => HERE);
  assertEquals(avoidThrough({ ...base, waypoints: many }), BENT);
  assertEquals(avoidThrough({ ...base, waypoints: [{ x: NaN, y: 0 }] }), BENT);
  assertEquals(avoidThrough({ ...base, waypoints: [{ x: MAX_COORDINATE * 2, y: 0 }] }), BENT);
});

Deno.test("hostile: a waypoint inside a block leaves the stretches that end there as they were", () => {
  const wall = box(150, 150, 100, 100);
  const via = avoidThrough({
    start: START,
    end: END,
    via: BENT,
    waypoints: [HERE],
    obstacles: [wall],
  });
  assertEquals(via.slice(0, 2), BENT.slice(0, 2));
  assert(passesThrough([START, ...via, END], HERE));
});

Deno.test("hostile: waypoints repeated, on an end or on one another do not crash or loop", () => {
  const wall = box(150, -40, 100, 80);
  const started = performance.now();
  for (const waypoints of [[HERE, HERE], [START], [END], [HERE, { x: 200, y: 100 }]]) {
    const via = avoidThrough({ start: START, end: END, via: BENT, waypoints, obstacles: [wall] });
    assert(via.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)));
  }
  assertFasterThan(performance.now() - started, 500, "gives up quickly");
});
