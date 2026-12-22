/**
 * @module
 * Line jumps (#165, ADR-0224): where a crossing is, the arc over it, which crossings are left
 * plain, the pass that keeps each jumping connector's arcs current as the lines below it move,
 * and the limits that hold against hostile lines. The result is an arc or an honest plain line,
 * never a point that is not a number or a pass that never ends.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { assertFasterThan, NUMERIC_EDGES, present, PROTOTYPE_WORDS } from "#test-kit";
import {
  CONNECTOR_WIDTH,
  type ConnectorPath,
  DEFAULT_CAPS,
  type OutlinedBlock,
  pathBetween,
  type PathEnd,
} from "@notorious/model/blocks";
import { ConnectorRoutes, type RoutedConnector } from "../src/connectorRoutes.ts";
import {
  ARC_STEPS,
  arcPoints,
  ConnectorJumps,
  crossingAlong,
  jumpedLine,
  jumpRadius,
  type JumpScene,
  MAX_JUMPS,
  MAX_LINE_POINTS,
  MAX_LINES_BELOW,
} from "../src/connectorJumps.ts";
import { RectGrid } from "../src/rectGrid.ts";

const WIDTH = CONNECTOR_WIDTH;
const RADIUS = jumpRadius(WIDTH);

/**
 * A straight path between two points.
 */
function straight(startX: number, startY: number, endX: number, endY: number): ConnectorPath {
  const path = pathBetween({ x: startX, y: startY }, { x: endX, y: endY }, WIDTH);
  assert(path !== null);
  return path;
}

Deno.test("jumpRadius: 1.5 times the width plus 3", () => {
  assertEquals(jumpRadius(2), 6);
  assertEquals(jumpRadius(0), 3);
  assertEquals(jumpRadius(24), 39);
});

Deno.test("crossingAlong: a proper crossing, and none for parallel, apart or touching ends", () => {
  const origin = { x: 0, y: 0 };
  const east = { x: 100, y: 0 };
  assertEquals(crossingAlong(origin, east, { x: 40, y: -10 }, { x: 40, y: 10 }), 40);
  assertEquals(crossingAlong(origin, east, { x: 0, y: 5 }, { x: 100, y: 5 }), null);
  assertEquals(crossingAlong(origin, east, { x: 40, y: 5 }, { x: 40, y: 10 }), null);
  assertEquals(crossingAlong(origin, east, { x: 0, y: -10 }, { x: 0, y: 10 }), null);
  assertEquals(crossingAlong(origin, origin, { x: 0, y: -1 }, { x: 0, y: 1 }), null);
  // The start of the line below counts, its end does not: a corner is one crossing, not two.
  assertEquals(crossingAlong(origin, east, { x: 50, y: 0 }, { x: 50, y: 9 }), 50);
  assertEquals(crossingAlong(origin, east, { x: 50, y: 9 }, { x: 50, y: 0 }), null);
});

Deno.test("arcPoints: a semicircle one radius either side, bulging the same way both directions", () => {
  const forward = arcPoints({ x: 0, y: 0 }, { x: 100, y: 0 }, 40, RADIUS);
  const back = arcPoints({ x: 100, y: 0 }, { x: 0, y: 0 }, 60, RADIUS);
  assertEquals(forward.length, ARC_STEPS + 1);
  assertAlmostEquals(forward[0]?.x ?? NaN, 40 - RADIUS);
  assertAlmostEquals(forward.at(-1)?.x ?? NaN, 40 + RADIUS);
  const top = forward[ARC_STEPS / 2];
  assertAlmostEquals(top?.x ?? NaN, 40);
  assertAlmostEquals(top?.y ?? NaN, -RADIUS);
  assertAlmostEquals(back[ARC_STEPS / 2]?.y ?? NaN, -RADIUS);
  const down = arcPoints({ x: 0, y: 0 }, { x: 0, y: 100 }, 40, RADIUS);
  const up = arcPoints({ x: 0, y: 100 }, { x: 0, y: 0 }, 60, RADIUS);
  assertAlmostEquals(down[ARC_STEPS / 2]?.x ?? NaN, RADIUS);
  assertAlmostEquals(up[ARC_STEPS / 2]?.x ?? NaN, RADIUS);
});

Deno.test("jumpedLine: one arc where a line below crosses, none where it does not", () => {
  const line = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
  const cross = [{ x: 50, y: -20 }, { x: 50, y: 20 }];
  const result = jumpedLine(line, WIDTH, [cross], 10);
  assertEquals(result?.jumps, 1);
  assertEquals(result?.line.length, ARC_STEPS + 3);
  assertEquals(result?.line[0], { x: 0, y: 0 });
  assertEquals(result?.line.at(-1), { x: 100, y: 0 });
  assertEquals(jumpedLine(line, WIDTH, [], 10), null);
  assertEquals(jumpedLine(line, WIDTH, [[{ x: 50, y: 5 }, { x: 50, y: 20 }]], 10), null);
});

Deno.test("jumpedLine: an elbowed line jumps on each leg, keeping its corner", () => {
  const elbow = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];
  const below = [[{ x: 50, y: -10 }, { x: 50, y: 10 }], [{ x: 90, y: 50 }, { x: 110, y: 50 }]];
  const result = jumpedLine(elbow, WIDTH, below, 10);
  assertEquals(result?.jumps, 2);
  assert(result?.line.some((point) => point.x === 100 && point.y === 0));
});

Deno.test("jumpedLine: a crossing too near an end or a corner stays plain", () => {
  const line = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
  const near = (x: number) => [[{ x, y: -10 }, { x, y: 10 }]];
  assertEquals(jumpedLine(line, WIDTH, near(RADIUS - 0.1), 10), null);
  assertEquals(jumpedLine(line, WIDTH, near(100 - RADIUS + 0.1), 10), null);
  assertEquals(jumpedLine(line, WIDTH, near(RADIUS), 10)?.jumps, 1);
});

Deno.test("jumpedLine: crossings closer than two radii give one arc", () => {
  const line = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
  const two = [[{ x: 50, y: -10 }, { x: 50, y: 10 }], [{ x: 53, y: -10 }, { x: 53, y: 10 }]];
  assertEquals(jumpedLine(line, WIDTH, two, 10)?.jumps, 1);
});

Deno.test("jumpedLine: the limit caps the arcs and a limit of none gives a plain line", () => {
  const line = [{ x: 0, y: 0 }, { x: 1000, y: 0 }];
  const many = Array.from({ length: 20 }, (_, at) => [
    { x: 50 + at * 40, y: -10 },
    { x: 50 + at * 40, y: 10 },
  ]);
  assertEquals(jumpedLine(line, WIDTH, many, 20)?.jumps, 20);
  assertEquals(jumpedLine(line, WIDTH, many, 5)?.jumps, 5);
  for (const limit of [0, -1, Number.NaN]) assertEquals(jumpedLine(line, WIDTH, many, limit), null);
});

Deno.test("jumpedLine: hostile numbers give a plain line, never a point that is not a number", () => {
  const cross = [[{ x: 50, y: -20 }, { x: 50, y: 20 }]];
  for (const edge of NUMERIC_EDGES) {
    const result = jumpedLine([{ x: 0, y: 0 }, { x: edge, y: 0 }], WIDTH, cross, 10);
    for (const point of result?.line ?? []) assert(Number.isFinite(point.x + point.y), `${edge}`);
    const wide = jumpedLine([{ x: 0, y: 0 }, { x: 100, y: 0 }], edge, cross, 10);
    for (const point of wide?.line ?? []) assert(Number.isFinite(point.x + point.y), `${edge}`);
    const below = jumpedLine([{ x: 0, y: 0 }, { x: 100, y: 0 }], WIDTH, [[
      { x: 50, y: edge },
      { x: 50, y: 20 },
    ]], 10);
    for (const point of below?.line ?? []) assert(Number.isFinite(point.x + point.y), `${edge}`);
  }
  assertEquals(jumpedLine([], WIDTH, cross, 10), null);
  assertEquals(jumpedLine([{ x: 0, y: 0 }], WIDTH, cross, 10), null);
});

Deno.test("jumpedLine: a very long line and very many lines below are read in bounded time", () => {
  const long = Array.from({ length: 5000 }, (_, at) => ({ x: at * 20, y: at % 2 * 20 }));
  const below = Array.from({ length: 2000 }, (_, at) => long.slice(at % 50, at % 50 + 300));
  const started = performance.now();
  const result = jumpedLine(long, WIDTH, below, MAX_JUMPS);
  assertFasterThan(performance.now() - started, 2000, "the time limit");
  assert((result?.jumps ?? 0) <= MAX_JUMPS);
  assert(MAX_LINE_POINTS * MAX_LINES_BELOW * MAX_LINE_POINTS < 1e8);
});

Deno.test("jumpedLine: words that name inherited properties change nothing", () => {
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(Object.hasOwn(Object.prototype, "jumps"), false, word);
  }
  assertEquals(Object.hasOwn(Object.prototype, "jumps"), false);
});

/**
 * A scene of plain paths for the pass, in the order they are listed, with the connectors in
 * `jumpers` jumping.
 */
function sceneOf(
  lines: Record<string, ConnectorPath>,
  jumpers: string[],
  view = { x: -1000, y: -1000, w: 5000, h: 5000 },
) {
  const paths = new Map(Object.entries(lines));
  const grid = new RectGrid();
  for (const [id, path] of paths) grid.set(id, path.bounds);
  const drawn: string[] = [];
  const scene: JumpScene = {
    paths,
    draw: (id, path) => {
      drawn.push(id);
      paths.set(id, path);
    },
    grid,
    jumpers: new Set(jumpers),
    view,
  };
  return { scene, paths, grid, drawn };
}

Deno.test("ConnectorJumps: the upper of two crossing lines takes one arc, the lower stays plain", () => {
  const lower = straight(50, -100, 50, 100);
  const upper = straight(0, 0, 100, 0);
  const { scene, paths } = sceneOf({ lower, upper }, ["lower", "upper"]);
  const jumps = new ConnectorJumps();
  jumps.pass(scene, null);
  assertEquals(jumps.jumps, 1);
  assertEquals(paths.get("lower"), lower);
  assertEquals(paths.get("upper")?.line.length, ARC_STEPS + 3);
  assertEquals(paths.get("upper")?.start, upper.start);
});

Deno.test("ConnectorJumps: a line that does not jump keeps a plain crossing", () => {
  const { scene, paths } = sceneOf({
    lower: straight(50, -100, 50, 100),
    upper: straight(0, 0, 100, 0),
  }, []);
  new ConnectorJumps().pass(scene, null);
  assertEquals(paths.get("upper")?.line.length, 2);
});

Deno.test("ConnectorJumps: a line below moving away takes the arc off the one above", () => {
  const { scene, paths, grid } = sceneOf({
    lower: straight(50, -100, 50, 100),
    upper: straight(0, 0, 100, 0),
  }, ["upper"]);
  const jumps = new ConnectorJumps();
  jumps.pass(scene, null);
  assertEquals(jumps.jumps, 1);
  const moved = straight(500, -100, 500, 100);
  paths.set("lower", moved);
  grid.set("lower", moved.bounds);
  jumps.pass(scene, ["lower"]);
  assertEquals(jumps.jumps, 0);
  assertEquals(paths.get("upper")?.line.length, 2);
  paths.set("lower", straight(60, -100, 60, 100));
  grid.set("lower", paths.get("lower")?.bounds ?? moved.bounds);
  jumps.pass(scene, ["lower"]);
  assertEquals(jumps.jumps, 1);
});

Deno.test("ConnectorJumps: a line drawn above takes no part in the jumps of the one below", () => {
  const { scene, paths } = sceneOf({
    lower: straight(0, 0, 100, 0),
    upper: straight(50, -100, 50, 100),
  }, ["lower"]);
  new ConnectorJumps().pass(scene, null);
  assertEquals(paths.get("lower")?.line.length, 2);
});

Deno.test("ConnectorJumps: a dashed line and a jumper turned off draw plain", () => {
  const dashed: ConnectorPath = {
    ...straight(0, 0, 100, 0),
    runs: new Float64Array([0, 0, 10, 0]),
  };
  const { scene, paths } = sceneOf({ lower: straight(50, -100, 50, 100), dashed }, ["dashed"]);
  const jumps = new ConnectorJumps();
  jumps.pass(scene, null);
  assertEquals(paths.get("dashed"), dashed);
  assertEquals(jumps.jumps, 0);
});

Deno.test("ConnectorJumps: a jumper out of view waits, and arcs on its first frame in view", () => {
  const far = { x: 10_000, y: 10_000, w: 100, h: 100 };
  const { scene, paths } = sceneOf(
    {
      lower: straight(50, -100, 50, 100),
      upper: straight(0, 0, 100, 0),
    },
    ["upper"],
    far,
  );
  const jumps = new ConnectorJumps();
  jumps.pass(scene, null);
  assertEquals(jumps.jumps, 0);
  assertEquals(jumps.waiting, 1);
  const seen: JumpScene = { ...scene, view: { x: 0, y: -50, w: 200, h: 100 } };
  jumps.pass(seen, []);
  assertEquals(jumps.jumps, 1);
  assertEquals(jumps.waiting, 0);
  assertEquals(paths.get("upper")?.line.length, ARC_STEPS + 3);
});

Deno.test("ConnectorJumps: no more than MAX_JUMPS arcs on the board", () => {
  const lines: Record<string, ConnectorPath> = {};
  const jumpers: string[] = [];
  for (let at = 0; at < 60; at++) lines[`v${at}`] = straight(at * 40 + 20, -50, at * 40 + 20, 5000);
  for (let row = 0; row < 20; row++) {
    lines[`h${row}`] = straight(0, row * 40 + 20, 2400, row * 40 + 20);
    jumpers.push(`h${row}`);
  }
  const { scene } = sceneOf(lines, jumpers);
  const jumps = new ConnectorJumps();
  jumps.pass(scene, null);
  assertEquals(jumps.jumps, 600 > MAX_JUMPS ? MAX_JUMPS : 600);
});

Deno.test("ConnectorJumps: a removed line and a cleared pass leave nothing behind", () => {
  const { scene, paths } = sceneOf({
    lower: straight(50, -100, 50, 100),
    upper: straight(0, 0, 100, 0),
  }, ["upper"]);
  const jumps = new ConnectorJumps();
  jumps.pass(scene, null);
  paths.delete("upper");
  jumps.pass(scene, ["upper"]);
  assertEquals(jumps.jumps, 0);
  jumps.clear();
  assertEquals(jumps.waiting, 0);
});

Deno.test("acceptance: two crossing elbowed connectors with jumps draw one arc on the upper one (#165)", () => {
  const blocks = new Map<string, OutlinedBlock>([
    ["a", { kind: "note", x: 0, y: 0, w: 100, h: 100 }],
    ["b", { kind: "note", x: 400, y: 300, w: 100, h: 100 }],
    ["c", { kind: "note", x: 0, y: 200, w: 100, h: 100 }],
    ["d", { kind: "note", x: 500, y: 0, w: 100, h: 100 }],
  ]);
  const endsOf = (connector: RoutedConnector): readonly [PathEnd, PathEnd] | undefined => {
    const from = typeof connector.from === "string" ? blocks.get(connector.from) : undefined;
    const to = typeof connector.to === "string" ? blocks.get(connector.to) : undefined;
    return from === undefined || to === undefined
      ? undefined
      : [{ block: from, anchor: "auto" }, { block: to, anchor: "auto" }];
  };
  const routes = new ConnectorRoutes<RoutedConnector>();
  routes.load([{ id: "lower", from: "a", to: "b" }, { id: "upper", from: "c", to: "d" }]);
  routes.routeAll(endsOf, () => ({ ...DEFAULT_CAPS, width: 2, shape: "elbowed" }));
  const grid = new RectGrid();
  for (const [id, path] of routes.paths) grid.set(id, path.bounds);
  const plainUpper = present(routes.paths.get("upper"));
  const jumps = new ConnectorJumps();
  jumps.pass({
    paths: routes.paths,
    draw: (id, path) => routes.draw(id, path),
    grid,
    jumpers: new Set(["upper"]),
    view: { x: -100, y: -100, w: 800, h: 800 },
  }, null);
  assertEquals(jumps.jumps, 1);
  assertEquals(
    present(routes.paths.get("upper")).line.length,
    plainUpper.line.length + ARC_STEPS + 1,
  );
  // A route works the connector out afresh without the arc, as a reroute does.
  routes.route(["upper"], endsOf, () => ({ ...DEFAULT_CAPS, width: 2, shape: "elbowed" }));
  assertEquals(present(routes.paths.get("upper")).line.length, plainUpper.line.length);
});
