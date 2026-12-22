/**
 * @module
 * Elbowed connectors (#57): every route runs along the axes, leaves and enters each block
 * straight out of its side, keeps out of both blocks, takes the fewest bends, and is the same on
 * every call. The awkward cases (the same side, one block inside the other, overlapping blocks, a
 * one-unit block, ends on one point, coordinates near the limit, numbers that are not numbers,
 * turned blocks) give a route or an honest null, never a crash.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, present } from "#test-kit";
import {
  type ElbowEnd,
  type ElbowRoute,
  routeAmong,
  routeElbow,
  STUB,
} from "../src/blocks/elbowRoute.ts";
import {
  connectorEnds,
  connectorPath,
  CORNER_RADIUS,
  pathBetween,
  type PathPoint,
} from "../src/blocks/connectorPath.ts";
import type { OutlinedBlock } from "../src/blocks/shapeGeometry.ts";
import { MAX_COORDINATE } from "../module.ts";

/**
 * A note at a place and size.
 */
function noteAt(x: number, y: number, w = 200, h = 100, rotation?: number): OutlinedBlock {
  return { kind: "note", x, y, w, h, ...(rotation === undefined ? {} : { rotation }) };
}

/**
 * The end on a side of a box, leaving straight out of it.
 */
function sideEnd(
  box: { x: number; y: number; w: number; h: number },
  side: "top" | "right" | "bottom" | "left",
): ElbowEnd {
  const ways = {
    top: { point: { x: box.x + box.w / 2, y: box.y }, way: { x: 0, y: -1 } },
    right: { point: { x: box.x + box.w, y: box.y + box.h / 2 }, way: { x: 1, y: 0 } },
    bottom: { point: { x: box.x + box.w / 2, y: box.y + box.h }, way: { x: 0, y: 1 } },
    left: { point: { x: box.x, y: box.y + box.h / 2 }, way: { x: -1, y: 0 } },
  } as const;
  return { ...ways[side], box };
}

/**
 * Whether a segment runs through the inside of a box, its edges allowed.
 */
function through(from: PathPoint, to: PathPoint, box: ElbowEnd["box"]): boolean {
  if (box === null) return false;
  const left = box.x + 0.5;
  const right = box.x + box.w - 0.5;
  const top = box.y + 0.5;
  const bottom = box.y + box.h - 0.5;
  if (right <= left || bottom <= top) return false;
  return Math.max(from.x, to.x) > left && Math.min(from.x, to.x) < right &&
    Math.max(from.y, to.y) > top && Math.min(from.y, to.y) < bottom;
}

/**
 * Checks a route between two ends: from one to the other, every segment along an axis, never
 * turning back, out of each side and into the other, and through neither block.
 */
function assertRoute(route: ElbowRoute, start: ElbowEnd, end: ElbowEnd, keepOut = true): void {
  // From one end to the other, every piece along an axis and, where asked, clear of both blocks.
  const points = route.points;
  assertEquals(points[0], start.point);
  assertEquals(points.at(-1), end.point);
  assertEquals(route.bends, points.length - 2);
  for (let index = 1; index < points.length; index++) {
    const from = present(points[index - 1], "a point");
    const to = present(points[index], "a point");
    assert(from.x === to.x || from.y === to.y, `segment ${index} runs along an axis`);
    if (keepOut) {
      assert(!through(from, to, start.box), `segment ${index} keeps out of the start's block`);
      assert(!through(from, to, end.box), `segment ${index} keeps out of the end's block`);
    }
  }
  // Out of the start's side and into the end's.
  const first = present(points[1], "a second point");
  const last = present(points.at(-2), "a point before the end");
  if (start.way !== null) {
    assert(
      Math.sign(first.x - start.point.x) === start.way.x &&
        Math.sign(first.y - start.point.y) === start.way.y,
      "leaves straight out of its side",
    );
  }
  if (end.way !== null) {
    assert(
      Math.sign(last.x - end.point.x) === end.way.x &&
        Math.sign(last.y - end.point.y) === end.way.y,
      "arrives straight into its side",
    );
  }
}

/**
 * Whether a route keeps out of both its ends' blocks.
 */
function keepsOut(route: ElbowRoute, start: ElbowEnd, end: ElbowEnd): boolean {
  return route.points.every((to, index) => {
    const from = route.points[index - 1];
    return from === undefined || (!through(from, to, start.box) && !through(from, to, end.box));
  });
}

const BOX = { x: 0, y: 0, w: 200, h: 100 };

Deno.test("elbow route: facing sides in line run straight across", () => {
  const start = sideEnd(BOX, "right");
  const end = sideEnd({ x: 400, y: 0, w: 200, h: 100 }, "left");
  const route = present(routeElbow(start, end), "a route");
  assertRoute(route, start, end);
  assertEquals(route.bends, 0);
  assertEquals(route.length, 200);
});

Deno.test("elbow route: facing sides out of line step across with two bends", () => {
  const start = sideEnd(BOX, "right");
  const end = sideEnd({ x: 400, y: 300, w: 200, h: 100 }, "left");
  const route = present(routeElbow(start, end), "a route");
  assertRoute(route, start, end);
  assertEquals(route.bends, 2);
  // The step is halfway between the blocks.
  assertEquals(route.points[1]?.x, 300);
});

Deno.test("elbow route: every side pair gives a route that runs along the axes", () => {
  const sides = ["top", "right", "bottom", "left"] as const;
  const places = [
    { x: 500, y: 0, w: 200, h: 100 },
    { x: 500, y: 400, w: 200, h: 100 },
    { x: 0, y: 400, w: 200, h: 100 },
    { x: -500, y: -400, w: 200, h: 100 },
    { x: 50, y: 150, w: 100, h: 60 },
  ];
  for (const place of places) {
    for (const from of sides) {
      for (const to of sides) {
        const start = sideEnd(BOX, from);
        const end = sideEnd(place, to);
        const route = present(routeElbow(start, end), `${from} to ${to}`);
        assertRoute(route, start, end);
        assert(route.bends <= 4, `${from} to ${to} bends ${route.bends} times`);
      }
    }
  }
});

Deno.test("elbow route: the same side goes out, along and back in", () => {
  const start = sideEnd(BOX, "right");
  const end = sideEnd({ x: 0, y: 300, w: 200, h: 100 }, "right");
  const route = present(routeElbow(start, end), "a route");
  assertRoute(route, start, end);
  assertEquals(route.bends, 2);
  assertEquals(route.points[1]?.x, 200 + STUB);
});

Deno.test("elbow route: the same answer every time", () => {
  const start = sideEnd(BOX, "bottom");
  const end = sideEnd({ x: 300, y: -200, w: 120, h: 80 }, "top");
  const first = routeElbow(start, end);
  for (let run = 0; run < 5; run++) assertEquals(routeElbow(start, end), first);
});

Deno.test("elbow route: free ends leave whichever way takes the fewest bends", () => {
  const start: ElbowEnd = { point: { x: 0, y: 0 }, way: null, box: null };
  const end: ElbowEnd = { point: { x: 100, y: 0 }, way: null, box: null };
  assertEquals(present(routeElbow(start, end), "a route").bends, 0);
  const across: ElbowEnd = { point: { x: 100, y: 50 }, way: null, box: null };
  const route = present(routeElbow(start, across), "a route");
  assertRoute(route, start, across);
  assertEquals(route.bends, 1);
});

Deno.test("adversarial: one block inside the other still routes along the axes", () => {
  const outer = { x: 0, y: 0, w: 400, h: 400 };
  const inner = { x: 100, y: 100, w: 50, h: 50 };
  const start = sideEnd(outer, "right");
  const end = sideEnd(inner, "left");
  const route = present(routeElbow(start, end), "a route");
  // No route keeps out of a block it starts inside: it runs along the axes all the same.
  assertRoute(route, start, end, false);
});

Deno.test("adversarial: overlapping blocks, a one-unit block and ends on one point", () => {
  const overlapped = sideEnd({ x: 150, y: 50, w: 200, h: 100 }, "left");
  assertRoute(
    present(routeElbow(sideEnd(BOX, "right"), overlapped), "overlap"),
    sideEnd(BOX, "right"),
    overlapped,
    false,
  );
  const tiny = sideEnd({ x: 300, y: 300, w: 1, h: 1 }, "top");
  assertRoute(
    present(routeElbow(sideEnd(BOX, "bottom"), tiny), "tiny"),
    sideEnd(BOX, "bottom"),
    tiny,
  );
  const one: ElbowEnd = { point: { x: 5, y: 5 }, way: null, box: null };
  const route = present(routeElbow(one, one), "a route");
  assertEquals(route.length, 0);
});

Deno.test("adversarial: coordinates near the limit route; numbers that are not numbers do not", () => {
  const far = MAX_COORDINATE - 1_000;
  const start = sideEnd({ x: far, y: far, w: 200, h: 100 }, "right");
  const end = sideEnd({ x: -far, y: -far, w: 200, h: 100 }, "left");
  const route = present(routeElbow(start, end), "a route");
  assertRoute(route, start, end);
  assert(Number.isFinite(route.length));
  for (const value of NUMERIC_EDGES.filter((edge) => !Number.isFinite(edge))) {
    const bad: ElbowEnd = { point: { x: value, y: 0 }, way: null, box: null };
    assertEquals(routeElbow(bad, end), null, String(value));
    assertEquals(routeElbow(start, bad), null, String(value));
  }
});

Deno.test("elbowed connector: auto ends pick the facing sides with the fewest bends", () => {
  const ends = present(
    connectorEnds(
      { block: noteAt(0, 0), anchor: "auto" },
      { block: noteAt(400, 0), anchor: "auto" },
      "elbowed",
    ),
    "ends",
  );
  assertEquals(ends.start, { x: 200, y: 50 });
  assertEquals(ends.end, { x: 400, y: 50 });
  assertEquals(ends.via, []);
  const below = present(
    connectorEnds(
      { block: noteAt(0, 0), anchor: "auto" },
      { block: noteAt(300, 300), anchor: "auto" },
      "elbowed",
    ),
    "ends",
  );
  // One bend: out of a side and into the other block's facing side.
  assertEquals(below.via.length, 1);
});

Deno.test("elbowed connector: a turned block's side leaves the way the side faces now", () => {
  // A quarter turn clockwise puts the top side on the right.
  const turned = noteAt(0, 0, 200, 100, 90);
  const ends = present(
    connectorEnds({ block: turned, anchor: "top" }, { point: { x: 600, y: 50 } }, "elbowed"),
    "ends",
  );
  const next = ends.via[0] ?? ends.end;
  assert(next.x > ends.start.x, "leaves to the right");
  assertAlmostEquals(next.y, ends.start.y, 1e-9);
});

Deno.test("elbowed connector: corners are rounded and the arrowhead follows the last segment", () => {
  const path = present(
    pathBetween({ x: 0, y: 0 }, { x: 200, y: 200 }, 2, undefined, [{ x: 200, y: 0 }]),
    "a path",
  );
  assertEquals(path.via, [{ x: 200, y: 0 }]);
  assert(path.line.length > 3, "the corner is drawn as an arc");
  assert(!path.line.some((point) => point.x === 200 && point.y === 0), "the corner is cut");
  assert(
    path.line.every((point) => point.x <= 200 && point.y >= 0),
    "the arc stays inside the corner",
  );
  // The corner's arc starts CORNER_RADIUS before it.
  assertEquals(path.line[1], { x: 200 - CORNER_RADIUS, y: 0 });
  assertAlmostEquals(path.angle, Math.PI / 2, 1e-9);
  // A short piece rounds less than the radius.
  const tight = present(
    pathBetween({ x: 0, y: 0 }, { x: 4, y: 100 }, 2, undefined, [{ x: 4, y: 0 }]),
    "a tight path",
  );
  assertEquals(tight.line[1], { x: 2, y: 0 });
});

Deno.test("adversarial: a corner that is not a number draws no path", () => {
  for (const value of NUMERIC_EDGES.filter((edge) => !Number.isFinite(edge))) {
    assertEquals(
      pathBetween({ x: 0, y: 0 }, { x: 100, y: 100 }, 2, undefined, [{ x: value, y: 0 }]),
      null,
    );
  }
});

Deno.test("elbowed connector: a straight shape is what it was before shapes", () => {
  const from = { block: noteAt(0, 0), anchor: "auto" } as const;
  const to = { block: noteAt(300, 300), anchor: "auto" } as const;
  assertEquals(connectorPath(from, to, 2), connectorPath(from, to, 2, undefined, "straight"));
  assertEquals(present(connectorPath(from, to, 2), "a path").line.length, 2);
});

Deno.test("elbow route: choosing among sides finds the best of every pair, skipping none it needs", () => {
  // A fixed sequence of boards, so a failure names the same case every run.
  let seed = 7;
  const next = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  const sides = ["top", "right", "bottom", "left"] as const;
  for (let round = 0; round < 600; round++) {
    // Every other board is on a coarse grid, so sides and stubs line up exactly.
    const step = (value: number) => round % 2 === 0 ? value : Math.round(value / 100) * 100;
    const first = {
      x: 0,
      y: 0,
      w: step(40 + next() * 300) || 100,
      h: step(40 + next() * 300) || 100,
    };
    const second = {
      x: step((next() - 0.5) * 1600),
      y: step((next() - 0.5) * 1600),
      w: step(40 + next() * 300) || 100,
      h: step(40 + next() * 300) || 100,
    };
    const starts = sides.map((side) => sideEnd(first, side));
    const ends = sides.map((side) => sideEnd(second, side));
    const chosen = present(routeAmong(starts, ends), `round ${round}`);
    // A route keeping out of both blocks beats any that runs through one.
    let fewest = Infinity;
    let shortest = Infinity;
    let clear = false;
    for (const start of starts) {
      for (const end of ends) {
        // Two sides on one point have only a route of no length, which no line draws.
        if (start.point.x === end.point.x && start.point.y === end.point.y) continue;
        const route = present(routeElbow(start, end), `round ${round}`);
        const out = keepsOut(route, start, end);
        const wins = (out && !clear) ||
          (out === clear &&
            (route.bends < fewest || (route.bends === fewest && route.length < shortest)));
        if (wins) {
          fewest = route.bends;
          shortest = route.length;
          clear = out;
        }
      }
    }
    assertEquals(chosen.route.bends, fewest, `round ${round}: the fewest bends`);
    assertAlmostEquals(chosen.route.length, shortest, 1e-6, `round ${round}: the shortest`);
    assertRoute(chosen.route, chosen.start, chosen.end, false);
  }
});
