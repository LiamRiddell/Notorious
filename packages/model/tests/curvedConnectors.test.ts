/**
 * @module
 * Curved connectors (#85, ADR-0197): the control rule (40% of the distance between the ends, at
 * least 24 units, out of each side), the curve cut into a line within 0.3 units of the true
 * curve, every pair of sides, ends on top of each other, an end on its own block's opposite side,
 * free ends, turned blocks, caps along the curve's tangent, a fragment and JSON Canvas carrying
 * the shape, and hostile numbers and words.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { assertFasterThan, NUMERIC_EDGES, present, PROTOTYPE_WORDS } from "#test-kit";
import {
  CONNECTOR_WIDTH,
  type ConnectorAnchor,
  connectorEnds,
  type ConnectorPath,
  connectorPath,
  CONTROL_SHARE,
  curveControls,
  curvePoint,
  flattenCurve,
  MAX_PIECES,
  MIN_CONTROL,
  MIN_PIECES,
  type OutlinedBlock,
  pathBetween,
  piecesFor,
} from "../blocks.ts";
import { Board, boardToJsonCanvas, fragmentOf, importJsonCanvas, readFragment } from "../module.ts";
import { plainFragmentSource } from "../fragment.ts";

const LEFT: OutlinedBlock = { kind: "note", x: 0, y: 0, w: 200, h: 100 };
const RIGHT: OutlinedBlock = { kind: "note", x: 400, y: 0, w: 200, h: 100 };
const SIDES = ["top", "right", "bottom", "left"] as const;

/**
 * A curved path between LEFT and RIGHT at the anchors given.
 */
function curved(from: ConnectorAnchor, to: ConnectorAnchor): ConnectorPath {
  return present(
    connectorPath(
      { block: LEFT, anchor: from },
      { block: RIGHT, anchor: to },
      CONNECTOR_WIDTH,
      undefined,
      "curved",
    ),
  );
}

/**
 * The distance of a point from a polyline's nearest vertex-to-vertex piece.
 */
function distanceFrom(line: readonly { x: number; y: number }[], x: number, y: number): number {
  let nearest = Infinity;
  for (let at = 1; at < line.length; at++) {
    const one = line[at - 1];
    const other = line[at];
    if (one === undefined || other === undefined) continue;
    const dx = other.x - one.x;
    const dy = other.y - one.y;
    const along = Math.max(
      0,
      Math.min(1, ((x - one.x) * dx + (y - one.y) * dy) / (dx * dx + dy * dy || 1)),
    );
    nearest = Math.min(nearest, Math.hypot(x - one.x - dx * along, y - one.y - dy * along));
  }
  return nearest;
}

Deno.test("curve controls: 40% of the distance out of each end, at least 24", () => {
  const far = curveControls({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1000, y: 0 }, { x: -1, y: 0 });
  assertEquals(far, [{ x: 1000 * CONTROL_SHARE, y: 0 }, { x: 1000 - 1000 * CONTROL_SHARE, y: 0 }]);
  const near = curveControls({ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 10, y: 0 }, { x: 0, y: 1 });
  assertEquals(near, [{ x: 0, y: MIN_CONTROL }, { x: 10, y: MIN_CONTROL }]);
  // A free end leaves toward the other end.
  assertEquals(
    curveControls({ x: 0, y: 0 }, null, { x: 100, y: 0 }, null),
    [{ x: MIN_CONTROL * 1 + 16, y: 0 }, { x: 100 - 40, y: 0 }],
  );
});

Deno.test("curve controls: no distance and numbers that are not finite give none", () => {
  const way = { x: 1, y: 0 };
  assertEquals(curveControls({ x: 5, y: 5 }, way, { x: 5, y: 5 }, way), null);
  for (const value of NUMERIC_EDGES) {
    const controls = curveControls({ x: 0, y: 0 }, way, { x: value, y: 3 }, way);
    if (controls !== null) {
      assert(controls.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)));
    }
  }
  assertEquals(curveControls({ x: 0, y: 0 }, way, { x: Number.NaN, y: 0 }, way), null);
  assertEquals(curveControls({ x: -1e308, y: 0 }, way, { x: 1e308, y: 0 }, way), null);
});

Deno.test("curve flattening: ends exact, pieces within bounds, within 0.3 units of the curve", () => {
  const start = { x: 0, y: 0 };
  const end = { x: 900, y: 600 };
  const controls = present(curveControls(start, { x: 1, y: 0 }, end, { x: 0, y: -1 }));
  const line = flattenCurve(start, controls, end);
  assertEquals(line[0], start);
  assertEquals(line.at(-1), end);
  assert(line.length - 1 >= MIN_PIECES && line.length - 1 <= MAX_PIECES);
  for (let step = 0; step <= 400; step++) {
    const on = curvePoint(start, controls, end, step / 400);
    assert(distanceFrom(line, on.x, on.y) <= 0.3 + 1e-9, `step ${step}`);
  }
  // A short, gentle curve takes the fewest pieces; a hostile one the most.
  assertEquals(
    piecesFor({ x: 0, y: 0 }, [{ x: 1, y: 0 }, { x: 2, y: 0 }], { x: 3, y: 0 }),
    MIN_PIECES,
  );
  assertEquals(
    piecesFor({ x: 0, y: 0 }, [{ x: 1e300, y: 1e300 }, { x: -1e300, y: 0 }], { x: 3, y: 0 }),
    MAX_PIECES,
  );
  assertEquals(
    piecesFor({ x: 0, y: 0 }, [{ x: Number.NaN, y: 0 }, { x: 0, y: 0 }], { x: 3, y: 0 }),
    MAX_PIECES,
  );
});

Deno.test("curved connector: every pair of sides leaves and arrives perpendicular to its side", () => {
  const ways = {
    top: { x: 0, y: -1 },
    right: { x: 1, y: 0 },
    bottom: { x: 0, y: 1 },
    left: { x: -1, y: 0 },
  };
  for (const from of SIDES) {
    for (const to of SIDES) {
      const path = curved(from, to);
      const controls = present(path.controls);
      const out = ways[from];
      const back = ways[to];
      const reach = Math.max(
        MIN_CONTROL,
        CONTROL_SHARE * Math.hypot(
          path.end.x - path.start.x,
          path.end.y - path.start.y,
        ),
      );
      assertAlmostEquals(controls[0].x, path.start.x + out.x * reach, 1e-9, `${from} ${to}`);
      assertAlmostEquals(controls[0].y, path.start.y + out.y * reach, 1e-9, `${from} ${to}`);
      assertAlmostEquals(controls[1].x, path.end.x + back.x * reach, 1e-9, `${from} ${to}`);
      assertAlmostEquals(controls[1].y, path.end.y + back.y * reach, 1e-9, `${from} ${to}`);
      // The line is the curve, so it has more than two points and is all finite.
      assert(path.line.length > 2);
      assert(path.line.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)));
      assertEquals(path.via, []);
    }
  }
});

Deno.test("curved connector: the arrowhead follows the curve's tangent at the end", () => {
  const path = curved("bottom", "left");
  // Arriving at the left side of RIGHT from the left: running along +x.
  assertAlmostEquals(path.angle, 0, 1e-9);
  const down = curved("right", "top");
  assertAlmostEquals(down.angle, Math.PI / 2, 1e-9);
  assertEquals(down.caps.length, 1);
});

Deno.test("curved connector: auto ends leave the side that faces the other block", () => {
  const path = curved("auto", "auto");
  const controls = present(path.controls);
  assert(controls[0].x > path.start.x && controls[1].x < path.end.x);
  const below = present(connectorPath(
    { block: LEFT, anchor: "auto" },
    { block: { kind: "note", x: 0, y: 500, w: 200, h: 100 }, anchor: "auto" },
    2,
    undefined,
    "curved",
  ));
  assert(present(below.controls)[0].y > below.start.y);
});

Deno.test("curved connector: an exact anchor leaves the side it is nearest", () => {
  const path = curved({ x: 0.5, y: 1 }, { x: 0, y: 0.5 });
  const controls = present(path.controls);
  assert(controls[0].y > path.start.y, "out of the bottom");
  assert(controls[1].x < path.end.x, "into the left");
});

Deno.test("curved connector: ends on top of each other make no path, and a shared side still curves", () => {
  assertEquals(
    connectorPath(
      { point: { x: 5, y: 5 } },
      { point: { x: 5, y: 5 } },
      2,
      undefined,
      "curved",
    ),
    null,
  );
  // Two auto ends on overlapping blocks draw nothing, as for a straight line.
  const over: OutlinedBlock = { kind: "note", x: 50, y: 20, w: 200, h: 100 };
  assertEquals(
    connectorPath(
      { block: LEFT, anchor: "auto" },
      { block: over, anchor: "auto" },
      2,
      undefined,
      "curved",
    ),
    null,
  );
  // The same side of two blocks loops round, finite and with a tangent out of that side.
  const same = curved("top", "top");
  assert(present(same.controls)[0].y < same.start.y);
  assert(same.bounds.y < Math.min(same.start.y, same.end.y));
});

Deno.test("curved connector: an end on its own block's opposite side loops back", () => {
  const block: OutlinedBlock = { kind: "note", x: 0, y: 0, w: 200, h: 100 };
  const path = present(connectorPath(
    { block, anchor: "right" },
    { block, anchor: "left" },
    2,
    undefined,
    "curved",
  ));
  // It leaves the right side to the right and arrives at the left side from the left.
  assert(path.line.some((point) => point.x > 200));
  assert(path.line.some((point) => point.x < 0));
  assert(path.line.every((point) => Number.isFinite(point.x)));
});

Deno.test("curved connector: an anchor inside the other block still gives a finite curve", () => {
  const inside: OutlinedBlock = { kind: "note", x: 20, y: 10, w: 100, h: 50 };
  const path = present(connectorPath(
    { block: LEFT, anchor: "right" },
    { block: inside, anchor: { x: 0.5, y: 0.5 } },
    2,
    undefined,
    "curved",
  ));
  assert(path.line.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)));
});

Deno.test("curved connector: a free end leaves toward the other end, both free is near straight", () => {
  const path = present(connectorPath(
    { point: { x: 0, y: 0 } },
    { point: { x: 300, y: 0 } },
    2,
    undefined,
    "curved",
  ));
  assert(path.line.every((point) => Math.abs(point.y) < 1e-9));
  const half = present(connectorPath(
    { block: LEFT, anchor: "bottom" },
    { point: { x: 500, y: 400 } },
    2,
    undefined,
    "curved",
  ));
  assert(present(half.controls)[0].y > half.start.y);
});

Deno.test("curved connector: a turned block's sides turn with it", () => {
  const turned: OutlinedBlock = { ...LEFT, rotation: 90 };
  const path = present(connectorPath(
    { block: turned, anchor: "top" },
    { block: RIGHT, anchor: "left" },
    2,
    undefined,
    "curved",
  ));
  // The top of a block turned a quarter clockwise faces right.
  const controls = present(path.controls);
  assertAlmostEquals(controls[0].y, path.start.y, 1e-6);
  assert(controls[0].x > path.start.x);
});

Deno.test("curved connector: the width changes the caps and keeps the curve's ends and controls", () => {
  const ends = present(
    connectorEnds(
      { block: LEFT, anchor: "right" },
      { block: RIGHT, anchor: "left" },
      "curved",
    ),
  );
  const thin = present(pathBetween(ends.start, ends.end, 2, undefined, ends.via, ends.controls));
  const thick = present(pathBetween(ends.start, ends.end, 12, undefined, ends.via, ends.controls));
  assertEquals(thin.controls, thick.controls);
  assert(thick.lineEnd.x < thin.lineEnd.x, "a bigger arrowhead stops the line sooner");
  // A solid, a dashed and a dotted line all read the same curve.
  const dashed = present(
    pathBetween(
      ends.start,
      ends.end,
      2,
      { startCap: "none", endCap: "none", stroke: "dashed" },
      ends.via,
      ends.controls,
    ),
  );
  assert(dashed.runs !== null && dashed.runs.length >= 8);
});

Deno.test("hostile: curved paths with numbers that are not finite or enormous never throw or leak NaN", () => {
  for (const value of NUMERIC_EDGES) {
    const path = connectorPath(
      { point: { x: value, y: 0 } },
      { point: { x: 0, y: value } },
      2,
      undefined,
      "curved",
    );
    if (path !== null) {
      assert(path.line.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)));
      assert(Number.isFinite(path.bounds.w) && Number.isFinite(path.angle));
    }
    const block = connectorPath(
      { block: { ...LEFT, w: value }, anchor: "right" },
      { block: RIGHT, anchor: "left" },
      2,
      undefined,
      "curved",
    );
    if (block !== null) assert(block.line.every((point) => Number.isFinite(point.x)));
  }
  assertEquals(
    pathBetween({ x: 0, y: 0 }, { x: 10, y: 0 }, 2, undefined, [], [{ x: Number.NaN, y: 0 }, {
      x: 1,
      y: 1,
    }]),
    null,
  );
  // A block with no width: the division by it is guarded.
  const flat = connectorPath(
    { block: { ...LEFT, w: 0 }, anchor: "auto" },
    { block: RIGHT, anchor: "auto" },
    2,
    undefined,
    "curved",
  );
  if (flat !== null) assert(flat.line.every((point) => Number.isFinite(point.y)));
});

Deno.test("hostile: ten thousand curves in one board are cut in bounded work", () => {
  const started = performance.now();
  let points = 0;
  for (let at = 0; at < 10_000; at++) {
    const block: OutlinedBlock = { kind: "note", x: at * 300, y: (at % 7) * 500, w: 200, h: 100 };
    const path = connectorPath(
      { block, anchor: "right" },
      { block: { ...block, x: block.x + 4000 }, anchor: "left" },
      2,
      undefined,
      "curved",
    );
    points += path?.line.length ?? 0;
  }
  assert(points <= 10_000 * (MAX_PIECES + 1));
  assertFasterThan(performance.now() - started, 5_000, "no hang");
});

Deno.test("hostile: prototype words and look-alikes in a curved style are read as text and change nothing", () => {
  const before = Object.getOwnPropertyNames(Object.prototype).join();
  for (const word of PROTOTYPE_WORDS) {
    const board = Board.create();
    board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 200, h: 100 });
    board.addBlock({ id: "b", kind: "note", x: 400, y: 0, w: 200, h: 100 });
    board.addConnector("ab", "a", "b", word, undefined, { style: { shape: "curved" } });
    board.commit();
    assertEquals(board.connector("ab")?.style, { shape: "curved" });
    for (const shape of [word, `${word}curved`, "curved ", "Curved", "сurved", "curve​d"]) {
      let refused = false;
      try {
        board.setConnectorStyle("ab", { shape });
      } catch {
        refused = true;
      }
      assert(refused, shape);
    }
    assertEquals(board.connector("ab")?.style, { shape: "curved" });
  }
  assertEquals(Object.getOwnPropertyNames(Object.prototype).join(), before);
});

Deno.test("curved shape: stored, copied in a fragment and written to JSON Canvas with its sides", () => {
  // A board of two notes joined from the bottom of one to the left of the other, curved.
  const board = Board.create();
  board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 200, h: 100 });
  board.addBlock({ id: "b", kind: "note", x: 400, y: 0, w: 200, h: 100 });
  board.addConnector("ab", "a", "b", "", undefined, {
    fromAnchor: "bottom",
    toAnchor: "left",
    style: { shape: "curved" },
  });
  board.commit();
  assertEquals(board.connector("ab")?.style, { shape: "curved" });
  const made = fragmentOf(
    plainFragmentSource([...board.blocks().values()], [...board.connectors().values()]),
    ["a", "b"],
    null,
  );
  assert(made.ok);
  assertEquals(made.fragment.connectors[0]?.style, { shape: "curved" });
  const read = readFragment(JSON.parse(JSON.stringify(made.fragment)));
  assert(read.ok);
  assertEquals(read.fragment.connectors[0]?.style, { shape: "curved" });
  const file = JSON.parse(boardToJsonCanvas({
    name: "Board",
    blocks: [...board.blocks().values()],
    connectors: [...board.connectors().values()],
    results: new Map(),
  }));
  const edge = file.edges[0];
  assertEquals([edge.fromSide, edge.toSide], ["bottom", "left"]);
  assertEquals(edge.notoriousLine, { shape: "curved" });
  const imported = importJsonCanvas(JSON.stringify(file));
  assert(imported.ok);
  assertEquals(imported.connectors[0]?.style, { shape: "curved" });
});
