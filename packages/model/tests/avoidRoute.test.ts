/**
 * @module
 * Elbowed connectors that go around blocks (#522): a route that already keeps out of every block
 * is left alone, one through a block is moved off it at right angles with the fewest turns, and
 * the answer is the same on every call. The hostile cases (an end inside a block, a box walled
 * in on every side, overlapping blocks, numbers that are no numbers or past the limit, thousands
 * of blocks) give a route or the elbow route unchanged, never a crash, a hang or a route through
 * a block it could have kept out of.
 */
import { assert, assertEquals } from "@std/assert";
import {
  AVOID_MARGIN,
  avoidRoute,
  MAX_CONSIDERED,
  MAX_COORDINATE,
  MAX_OBSTACLES,
  readObstacles,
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
 * Whether a run of points keeps out of the inside of a box grown by the margin.
 */
function keepsOut(points: readonly RoutePoint[], boxes: readonly RouteBox[]): boolean {
  for (let at = 1; at < points.length; at++) {
    const from = points[at - 1];
    const to = points[at];
    if (from === undefined || to === undefined) continue;
    for (const each of boxes) {
      const west = each.x - AVOID_MARGIN;
      const east = each.x + each.w + AVOID_MARGIN;
      const north = each.y - AVOID_MARGIN;
      const south = each.y + each.h + AVOID_MARGIN;
      const left = Math.min(from.x, to.x);
      const right = Math.max(from.x, to.x);
      const top = Math.min(from.y, to.y);
      const bottom = Math.max(from.y, to.y);
      if (left < east && right > west && top < south && bottom > north) return false;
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

const START = { x: 0, y: 0 };
const END = { x: 400, y: 0 };

Deno.test("avoid route: a route clear of every block is returned as it was", () => {
  const via = [{ x: 200, y: 0 }];
  assertEquals(
    avoidRoute({ start: START, end: END, via, obstacles: [box(100, 100, 50, 50)] }),
    via,
  );
  const same = avoidRoute({ start: START, end: END, via: [], obstacles: [] });
  assertEquals(same, []);
});

Deno.test("avoid route: a block on the line is gone around at right angles", () => {
  const wall = box(150, -40, 100, 80);
  const via = avoidRoute({ start: START, end: END, via: [], obstacles: [wall] });
  assert(via.length >= 2, "it bends round the block");
  const run = [START, ...via, END];
  assert(rightAngled(run), JSON.stringify(run));
  const between = [{ x: STUB, y: 0 }, ...via, { x: END.x - STUB, y: 0 }];
  assert(keepsOut(between, [wall]), JSON.stringify(run));
  // Two turns up and two back down: no more bends than going over it takes.
  assertEquals(via.length, 4);
});

Deno.test("avoid route: the same input gives the same route in any order of the boxes", () => {
  const boxes = [box(150, -40, 100, 80), box(150, -200, 100, 120), box(260, 60, 60, 60)];
  const one = avoidRoute({ start: START, end: END, via: [], obstacles: boxes });
  const other = avoidRoute({
    start: START,
    end: END,
    via: [],
    obstacles: [...boxes].reverse(),
  });
  assertEquals(one, other);
  assertEquals(avoidRoute({ start: START, end: END, via: [], obstacles: boxes }), one);
});

Deno.test("avoid route: a stack of blocks is gone round by the shorter side", () => {
  // Blocks fill the way above, so the route goes below.
  const boxes = [box(150, -300, 100, 290), box(150, -40, 100, 80)];
  const via = avoidRoute({ start: START, end: END, via: [], obstacles: boxes });
  const run = [START, ...via, END];
  assert(rightAngled(run));
  assert(via.some((point) => point.y > 40), "it runs below");
  assert(keepsOut([{ x: STUB, y: 0 }, ...via, { x: END.x - STUB, y: 0 }], boxes));
});

Deno.test("avoid route: a gap too narrow for the margin is not squeezed through", () => {
  // Two blocks 20 units apart; the margin (12 each side) closes the gap, so the route goes round.
  const boxes = [box(150, -200, 100, 190), box(150, 10, 100, 190)];
  const via = avoidRoute({ start: START, end: END, via: [], obstacles: boxes });
  const run = [START, ...via, END];
  assert(keepsOut([{ x: STUB, y: 0 }, ...via, { x: END.x - STUB, y: 0 }], boxes));
  assert(rightAngled(run));
  assert(via.length > 0);
});

Deno.test("hostile: an end inside a block leaves the route as it was", () => {
  const via = [{ x: 200, y: 0 }];
  const around = box(-20, -20, 60, 40);
  assertEquals(
    avoidRoute({ start: START, end: END, via, obstacles: [around, box(150, -40, 100, 80)] }),
    via,
  );
});

Deno.test("hostile: an end walled in on every side is left as it was, not looped on", () => {
  const ring = [
    box(300, -100, 20, 200),
    box(480, -100, 20, 200),
    box(300, -100, 200, 20),
    box(300, 80, 200, 20),
  ];
  const started = performance.now();
  const answer = avoidRoute({ start: START, end: { x: 400, y: 0 }, via: [], obstacles: ring });
  assertEquals(answer, []);
  assertFasterThan(performance.now() - started, 250, "gives up quickly");
});

Deno.test("hostile: blocks that overlap each other are one wall", () => {
  const boxes = [box(150, -40, 100, 80), box(180, -60, 100, 80), box(150, -40, 100, 80)];
  const via = avoidRoute({ start: START, end: END, via: [], obstacles: boxes });
  assert(keepsOut([{ x: STUB, y: 0 }, ...via, { x: END.x - STUB, y: 0 }], boxes));
});

Deno.test("hostile: numbers that are no numbers or past the limit leave the route as it was", () => {
  const via = [{ x: 200, y: 0 }];
  const wall = box(150, -40, 100, 80);
  for (const bad of [NaN, Infinity, -Infinity, MAX_COORDINATE * 2, 1e300]) {
    assertEquals(
      avoidRoute({ start: { x: bad, y: 0 }, end: END, via, obstacles: [wall] }),
      via,
      `start ${bad}`,
    );
    assertEquals(
      avoidRoute({ start: START, end: END, via: [{ x: 200, y: bad }], obstacles: [wall] }).length,
      1,
      `corner ${bad}`,
    );
    // A box with a bad number is not read at all, so the route stays clear of what is left.
    assertEquals(
      avoidRoute({ start: START, end: END, via, obstacles: [box(bad, 0, 10, 10)] }),
      via,
      `box ${bad}`,
    );
    assertEquals(readObstacles([box(0, 0, bad, 10), box(0, 0, 10, bad)], START, END), []);
  }
  // Boxes with no area are not read.
  assertEquals(readObstacles([box(0, 0, 0, 10), box(0, 0, 10, -5)], START, END), []);
});

Deno.test("hostile: coordinates near the limit are routed without losing the corners", () => {
  const far = MAX_COORDINATE - 1000;
  const start = { x: far, y: far };
  const end = { x: far + 400, y: far };
  const wall = box(far + 150, far - 40, 100, 80);
  const via = avoidRoute({ start, end, via: [], obstacles: [wall] });
  assert(rightAngled([start, ...via, end]));
  assert(via.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)));
});

Deno.test("hostile: thousands of blocks are read as at most the nearest few", () => {
  const crowd: RouteBox[] = [];
  for (let at = 0; at < 3000; at++) {
    crowd.push(box((at % 60) * 80 + 1000, Math.floor(at / 60) * 80, 40, 40));
  }
  const read = readObstacles(crowd, START, END);
  assertEquals(read.length, MAX_OBSTACLES);
  // The nearest to the line's middle come first, and the order is the same on another call.
  assertEquals(readObstacles([...crowd].reverse(), START, END), read);
  const started = performance.now();
  const via = avoidRoute({
    start: START,
    end: END,
    via: [],
    obstacles: [...crowd, box(150, -40, 100, 80)],
  });
  assertFasterThan(performance.now() - started, 250, "bounded work");
  assert(rightAngled([START, ...via, END]));
  // Past the cap a route is left as it was.
  const many = Array.from({ length: MAX_CONSIDERED + 1 }, (_, at) => box(at * 50, 500, 10, 10));
  assertEquals(avoidRoute({ start: START, end: END, via: [{ x: 200, y: 0 }], obstacles: many }), [
    { x: 200, y: 0 },
  ]);
});

Deno.test("hostile: ends closer than a stub, or a slanting route, are left as they were", () => {
  const wall = box(5, -40, 10, 80);
  assertEquals(
    avoidRoute({ start: START, end: { x: 20, y: 0 }, via: [], obstacles: [wall] }),
    [],
  );
  const slanted = [{ x: 100, y: 50 }];
  assertEquals(
    avoidRoute({ start: START, end: END, via: slanted, obstacles: [box(100, 0, 50, 50)] }),
    slanted,
  );
  assertEquals(
    avoidRoute({ start: START, end: START, via: [], obstacles: [box(-5, -5, 10, 10)] }),
    [],
  );
});

Deno.test("hostile: a prototype-shaped box list entry is not read as a box", () => {
  const weird = JSON.parse('{"__proto__": {"x": 1}, "x": 150, "y": -40, "w": 100, "h": 80}');
  const via = avoidRoute({ start: START, end: END, via: [], obstacles: [weird] });
  assert(rightAngled([START, ...via, END]));
});
