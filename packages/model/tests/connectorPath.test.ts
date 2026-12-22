/**
 * @module
 * Where a connector runs (#41, ADR-0083): each anchor kind's end, `auto` ends meeting center to
 * center or aiming at the other end's fixed point, free ends, the arrowhead and the line stopping
 * at its base, the width kept at one pixel far out, and the paths that are none: no length,
 * overlapping `auto` blocks, numbers that are not finite.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, present } from "#test-kit";
import {
  arrowLength,
  CONNECTOR_WIDTH,
  connectorEnds,
  type ConnectorPath,
  connectorPath,
  drawnWidth,
  fixedPoint,
  outlineAttach,
  type OutlinedBlock,
  pathBetween,
  type PathPoint,
  type PathRect,
} from "../blocks.ts";
import { MAX_COORDINATE } from "../module.ts";

const LEFT: OutlinedBlock = { kind: "note", x: 0, y: 0, w: 200, h: 100 };
const RIGHT: OutlinedBlock = { kind: "note", x: 400, y: 0, w: 200, h: 100 };

/**
 * A note's block at a place and size, as a path reads it.
 */
function noteAt(x: number, y: number, w: number, h: number): OutlinedBlock {
  return { kind: "note", x, y, w, h };
}

/**
 * Whether a point lies on a rectangle's edge, within a hundredth of a unit.
 */
function onEdge(point: PathPoint, rect: PathRect): boolean {
  const near = (one: number, other: number) => Math.abs(one - other) < 0.01;
  const inX = point.x >= rect.x - 0.01 && point.x <= rect.x + rect.w + 0.01;
  const inY = point.y >= rect.y - 0.01 && point.y <= rect.y + rect.h + 0.01;
  return (inX && (near(point.y, rect.y) || near(point.y, rect.y + rect.h))) ||
    (inY && (near(point.x, rect.x) || near(point.x, rect.x + rect.w)));
}

/**
 * The path between LEFT and RIGHT with the anchors given.
 */
function between(
  fromAnchor: Parameters<typeof fixedPoint>[1],
  toAnchor: Parameters<typeof fixedPoint>[1],
): ConnectorPath {
  return present(
    connectorPath(
      { block: LEFT, anchor: fromAnchor },
      { block: RIGHT, anchor: toAnchor },
      CONNECTOR_WIDTH,
    ),
    "the path",
  );
}

Deno.test("connector path: side anchors end at the middle of their sides", () => {
  assertEquals(fixedPoint(LEFT, "top"), { x: 100, y: 0 });
  assertEquals(fixedPoint(LEFT, "right"), { x: 200, y: 50 });
  assertEquals(fixedPoint(LEFT, "bottom"), { x: 100, y: 100 });
  assertEquals(fixedPoint(LEFT, "left"), { x: 0, y: 50 });
  assertEquals(fixedPoint(LEFT, { x: 0.25, y: 1 }), { x: 50, y: 100 });
  assertEquals(fixedPoint(LEFT, "auto"), null);
  const path = between("bottom", "top");
  assertEquals([path.start, path.end], [{ x: 100, y: 100 }, { x: 500, y: 0 }]);
});

Deno.test("connector path: two auto ends meet center to center on both edges", () => {
  const path = between("auto", "auto");
  assertEquals([path.start, path.end], [{ x: 200, y: 50 }, { x: 400, y: 50 }]);
  // Diagonal: each end is where the line between the middles leaves its block.
  const below = noteAt(600, 600, 100, 100);
  const diagonal = present(
    connectorPath({ block: LEFT, anchor: "auto" }, { block: below, anchor: "auto" }, 2),
  );
  assert(onEdge(diagonal.start, LEFT), "the start is on the first block's edge");
  assert(onEdge(diagonal.end, below), "the end is on the second block's edge");
  const slope = (650 - 50) / (650 - 100);
  assertAlmostEquals(
    (diagonal.end.y - diagonal.start.y) / (diagonal.end.x - diagonal.start.x),
    slope,
  );
});

Deno.test("connector path: an auto end aims at the other end's fixed point", () => {
  const path = between("auto", "bottom");
  assertEquals(path.end, { x: 500, y: 100 });
  assert(onEdge(path.start, LEFT));
  // The start lies on the line from the first block's middle to that point.
  const cross = (path.start.x - 100) * (100 - 50) - (path.start.y - 50) * (500 - 100);
  assertAlmostEquals(cross, 0, 1e-6);
});

Deno.test("connector path: a free end is where it is given, and an auto end aims at it", () => {
  const path = present(
    connectorPath({ block: LEFT, anchor: "auto" }, { point: { x: 100, y: 500 } }, 2),
  );
  assertEquals([path.start, path.end], [{ x: 100, y: 100 }, { x: 100, y: 500 }]);
});

Deno.test("connector path: the stealth arrowhead sits at the end and the line stops in it", () => {
  const path = between("right", "left");
  const [tip, left, notch, right] = path.caps[0]?.solid[0] ?? [];
  assert(tip !== undefined && left !== undefined && right !== undefined, "an arrowhead");
  assert(notch !== undefined && notch.x > left.x && notch.x < tip.x, "notched at its back");
  assertEquals(path.caps.length, 1, "no cap at the start by default");
  assertEquals(path.lineStart, path.start);
  const length = arrowLength(CONNECTOR_WIDTH);
  assertEquals(tip, path.end);
  assertAlmostEquals(left.x, 400 - length);
  assertAlmostEquals(right.x, 400 - length);
  assertAlmostEquals(Math.abs(left.y - right.y), length * 0.8);
  assert(path.lineEnd.x < path.end.x && path.lineEnd.x > 400 - length, "inside the head");
  assertAlmostEquals(path.angle, 0);
  assert(path.bounds.x <= 200 && path.bounds.x + path.bounds.w >= 400, "the bounds hold it");
  // A head wider than the line, whatever the width.
  for (const width of [1, 2, 8, 24, 400]) assert(arrowLength(width) * 0.8 > width);
});

Deno.test("connector path: a short connector keeps half its length for the line", () => {
  const near = noteAt(204, 0, 200, 100);
  const path = present(
    connectorPath({ block: LEFT, anchor: "right" }, { block: near, anchor: "left" }, 2),
  );
  assertAlmostEquals(path.caps[0]?.solid[0]?.[1]?.x ?? Number.NaN, 202);
});

Deno.test("connector path: far out a line is never thinner than a pixel on screen", () => {
  assertEquals(drawnWidth(2, 1), 2);
  assertEquals(drawnWidth(2, 0.5), 2);
  assertEquals(drawnWidth(2, 0.1), 10);
  assertEquals(drawnWidth(2, 0.01), 100);
  for (const zoom of [0, -1, Number.NaN, Infinity]) assertEquals(drawnWidth(2, zoom), 2);
});

Deno.test("edge: overlapping auto blocks, no length and a 1 unit block", () => {
  const overlapping = noteAt(150, 20, 200, 100);
  assertEquals(
    connectorPath({ block: LEFT, anchor: "auto" }, { block: overlapping, anchor: "auto" }, 2),
    null,
  );
  // With a side named, an overlap still draws.
  assert(
    connectorPath({ block: LEFT, anchor: "left" }, { block: overlapping, anchor: "right" }, 2) !==
      null,
  );
  assertEquals(
    connectorPath({ block: LEFT, anchor: "right" }, { point: { x: 200, y: 50 } }, 2),
    null,
  );
  assertEquals(
    connectorPath({ block: LEFT, anchor: "auto" }, { block: LEFT, anchor: "auto" }, 2),
    null,
  );
  const dot = noteAt(1000, 1000, 1, 1);
  const path = present(
    connectorPath({ block: LEFT, anchor: "auto" }, { block: dot, anchor: "auto" }, 2),
  );
  assert(onEdge(path.end, dot), "the end is on the 1 unit block");
  assert(onEdge(outlineAttach(dot, { x: 1000.5, y: 1000.5 }), dot), "aimed at its middle");
});

Deno.test("edge: blocks at the edge of the board and numbers that are none", () => {
  // Corner to corner across the whole board, every point stays a number.
  const far = MAX_COORDINATE - 200;
  const path = present(
    connectorPath(
      { block: noteAt(-MAX_COORDINATE, -MAX_COORDINATE, 200, 100), anchor: "auto" },
      { block: noteAt(far, far, 200, 100), anchor: "auto" },
      2,
    ),
  );
  assert(
    [path.start, path.end, ...path.caps.flatMap((cap) => cap.solid.flat())].every((point) =>
      Number.isFinite(point.x) && Number.isFinite(point.y)
    ),
  );
  for (const value of NUMERIC_EDGES.filter((number) => !Number.isFinite(number))) {
    const bad: OutlinedBlock = { ...RIGHT, x: value };
    assertEquals(
      connectorPath({ block: LEFT, anchor: "auto" }, { block: bad, anchor: "auto" }, 2),
      null,
    );
    assertEquals(
      connectorPath({ block: LEFT, anchor: "auto" }, { point: { x: 1, y: value } }, 2),
      null,
    );
    assertEquals(
      connectorPath({ block: LEFT, anchor: "left" }, { block: RIGHT, anchor: "right" }, value),
      null,
    );
  }
  for (const width of [0, -2]) {
    assertEquals(
      connectorPath({ block: LEFT, anchor: "left" }, { block: RIGHT, anchor: "right" }, width),
      null,
    );
  }
});

Deno.test("connector path: ends sit on a shape's outline, not its box", () => {
  const circle: OutlinedBlock = {
    kind: "shape",
    x: 400,
    y: 0,
    w: 100,
    h: 100,
    style: { shape: "circle" },
  };
  const triangle: OutlinedBlock = { ...circle, style: { shape: "triangle" } };
  // Center to center along a diagonal, the end is on the circle, inside its box's corner.
  const diagonal = present(
    connectorPath(
      { block: noteAt(0, 300, 100, 100), anchor: "auto" },
      { block: circle, anchor: "auto" },
      2,
    ),
  );
  const fromMiddle = Math.hypot(diagonal.end.x - 450, diagonal.end.y - 50);
  assertAlmostEquals(fromMiddle, 50, 1.5);
  // A triangle's left side's middle is where the line left from its middle leaves the outline.
  const left = present(fixedPoint(triangle, "left"));
  assert(left.x > 400 && left.x < 450, `inside the box, on the slope: ${left.x}`);
  assertAlmostEquals(left.y, 50, 0.01);
  // Its top is the apex, the box's top middle.
  const top = present(fixedPoint(triangle, "top"));
  assertAlmostEquals(top.x, 450, 0.01);
  assertAlmostEquals(top.y, 0, 0.01);
  // An exact point inside a circle's box is moved onto the outline.
  const corner = present(fixedPoint(circle, { x: 1, y: 0 }));
  assertAlmostEquals(Math.hypot(corner.x - 450, corner.y - 50), 50, 1.5);
});

Deno.test("connector path: a box's ends are where its outline's would be, worked out directly", () => {
  // A note's box and a rectangle shape's outline are the same, one worked out on the box.
  const box = noteAt(0, 0, 200, 100);
  const shape: OutlinedBlock = { ...box, kind: "shape", style: { shape: "rectangle" } };
  const others = [noteAt(500, 40, 50, 50), noteAt(-400, 300, 80, 80), noteAt(90, -300, 20, 20)];
  const anchors = ["auto", "top", "right", "bottom", "left", { x: 0.3, y: 0.6 }] as const;
  for (const other of others) {
    for (const anchor of anchors) {
      const direct = present(
        connectorPath({ block: box, anchor }, { block: other, anchor: "auto" }, 2),
      );
      const traced = present(
        connectorPath({ block: shape, anchor }, { block: other, anchor: "auto" }, 2),
      );
      assertAlmostEquals(direct.start.x, traced.start.x, 1e-6);
      assertAlmostEquals(direct.start.y, traced.start.y, 1e-6);
      assertAlmostEquals(direct.end.x, traced.end.x, 1e-6);
      assertAlmostEquals(direct.end.y, traced.end.y, 1e-6);
    }
  }
});

Deno.test("connector path: its ends do not depend on the width, and the path is the ends' path", () => {
  const ends = present(
    connectorEnds({ block: LEFT, anchor: "auto" }, { block: RIGHT, anchor: "auto" }),
  );
  for (const width of [0.5, 2, 8, 400]) {
    const path = present(
      connectorPath({ block: LEFT, anchor: "auto" }, { block: RIGHT, anchor: "auto" }, width),
    );
    assertEquals(path.start, ends.start);
    assertEquals(path.end, ends.end);
    assertEquals(pathBetween(ends.start, ends.end, width), path);
  }
});

Deno.test("connector path: ends and a path between are refused for nonsense, never thrown", () => {
  assertEquals(
    connectorEnds({ block: LEFT, anchor: "auto" }, { block: { ...LEFT, x: 10 }, anchor: "auto" }),
    null,
  );
  assertEquals(pathBetween({ x: 0, y: 0 }, { x: 0, y: 0 }, 2), null);
  for (const value of NUMERIC_EDGES) {
    const path = pathBetween({ x: 0, y: 0 }, { x: value, y: 10 }, value);
    if (path !== null) assert([path.start.x, path.end.x, path.lineEnd.x].every(Number.isFinite));
    const ends = connectorEnds({ point: { x: value, y: 0 } }, { point: { x: 0, y: value } });
    if (ends !== null) assert(Number.isFinite(ends.start.x) && Number.isFinite(ends.end.y));
  }
  assertEquals(
    connectorPath({ block: LEFT, anchor: "auto" }, { block: RIGHT, anchor: "auto" }, Number.NaN),
    null,
  );
  assertEquals(
    connectorPath({ block: LEFT, anchor: "auto" }, { block: RIGHT, anchor: "auto" }, -2),
    null,
  );
});
