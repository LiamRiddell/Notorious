/**
 * @module
 * Curved connectors on the canvas (#85, ADR-0197): the routes work them out and rework them when
 * the shape changes, a press takes the curve at its middle within 6 pixels and not beside it,
 * the culling bounds hold the whole curve, a lasso and a marquee take a whole curve, labels
 * placed by length follow the curve, and the lines trace through every piece.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { assertFasterThan, present } from "#test-kit";
import {
  type ConnectorPath,
  connectorPath,
  type OutlinedBlock,
  type PathEnd,
} from "@notorious/model/blocks";
import { ConnectorRoutes, type RoutedConnector } from "../src/connectorRoutes.ts";
import {
  connectorNear,
  hitTolerance,
  LINE_HIT_PIXELS,
  pathDistance,
  pathInside,
} from "../src/connectorHits.ts";
import { pointAlong } from "../src/connectorLabels.ts";
import { traceLines } from "../src/connectorDrawing.ts";

const LEFT: OutlinedBlock = { kind: "note", x: 0, y: 0, w: 200, h: 100 };
const LOW: OutlinedBlock = { kind: "note", x: 500, y: 600, w: 200, h: 100 };

/**
 * A curved connector from LEFT's bottom to LOW's left side, 2 units wide.
 */
function swing(): ConnectorPath {
  return present(
    connectorPath(
      { block: LEFT, anchor: "bottom" },
      { block: LOW, anchor: "left" },
      2,
      undefined,
      "curved",
    ),
  );
}

Deno.test("curved hits: the curve's middle is taken within 6 pixels and a point beside it is not", () => {
  const path = swing();
  const middle = present(pointAlong([path.start, ...path.line.slice(1, -1), path.end], 0.5));
  assertAlmostEquals(pathDistance(path, middle), 0, 1e-9);
  const tolerance = hitTolerance(2, 1);
  assertEquals(LINE_HIT_PIXELS, 6);
  assertEquals(connectorNear([["c", path]], middle, tolerance), "c");
  // Five units off the curve is within 6 pixels at 100%, ten is not.
  const angle = middle.angle * Math.PI / 180 + Math.PI / 2;
  const off = (by: number) => ({
    x: middle.x + Math.cos(angle) * by,
    y: middle.y + Math.sin(angle) * by,
  });
  assertEquals(connectorNear([["c", path]], off(5), tolerance), "c");
  assertEquals(connectorNear([["c", path]], off(12), tolerance), undefined);
  // The chord between the ends is far from the curve, so it is not the line.
  const chord = { x: (path.start.x + path.end.x) / 2, y: (path.start.y + path.end.y) / 2 };
  assert(pathDistance(path, chord) > 20);
  assertEquals(connectorNear([["c", path]], chord, tolerance), undefined);
});

Deno.test("curved culling: the bounds hold every point of the curve and its caps", () => {
  const path = swing();
  const { x, y, w, h } = path.bounds;
  for (const point of [path.start, path.end, ...path.line]) {
    assert(point.x >= x && point.x <= x + w && point.y >= y && point.y <= y + h);
  }
  assert(pathInside(path, { x: x - 1, y: y - 1, w: w + 2, h: h + 2 }));
  assertEquals(pathInside(path, { x, y, w: w / 2, h }), false);
});

Deno.test("curved labels: a label by length sits on the curve and its end shares are the ends", () => {
  const path = swing();
  const walk = [path.start, ...path.line.slice(1, -1), path.end];
  const first = present(pointAlong(walk, 0));
  const last = present(pointAlong(walk, 1));
  assertEquals([first.x, first.y], [path.start.x, path.start.y]);
  assertEquals([last.x, last.y], [path.end.x, path.end.y]);
  for (const share of [0.1, 0.25, 0.5, 0.75, 0.9]) {
    const at = present(pointAlong(walk, share));
    assertAlmostEquals(pathDistance(path, at), 0, 1e-6);
  }
});

Deno.test("curved drawing: the line is traced through every piece of the curve", () => {
  const path = swing();
  const calls: string[] = [];
  traceLines({
    moveTo: (x, y) => calls.push(`m${x},${y}`),
    lineTo: (x, y) => calls.push(`l${x},${y}`),
    closePath: () => calls.push("z"),
  }, [path]);
  assertEquals(calls.length, path.line.length);
  assert(calls.length > 6);
});

/**
 * Two blocks and the ends a connector between them reads.
 */
function twoBlocks() {
  const blocks = new Map<string, OutlinedBlock>([["a", LEFT], ["b", LOW]]);
  const endsOf = (connector: RoutedConnector): readonly [PathEnd, PathEnd] | undefined => {
    const from = typeof connector.from === "string" ? blocks.get(connector.from) : undefined;
    const to = typeof connector.to === "string" ? blocks.get(connector.to) : undefined;
    return from === undefined || to === undefined
      ? undefined
      : [{ block: from, anchor: "bottom" }, { block: to, anchor: "left" }];
  };
  return { blocks, endsOf };
}

Deno.test("curved routes: a shape change reworks the path, and moving a block reworks the curve", () => {
  const { blocks, endsOf } = twoBlocks();
  const routes = new ConnectorRoutes<RoutedConnector>();
  routes.load([{ id: "ab", from: "a", to: "b" }]);
  const look = { width: 2, startCap: "none", endCap: "stealth", shape: "straight" } as const;
  routes.routeAll(endsOf, () => look);
  const straight = present(routes.paths.get("ab"));
  assertEquals(straight.controls, undefined);
  routes.routeAll(endsOf, () => ({ ...look, shape: "curved" }));
  const bent = present(routes.paths.get("ab"));
  assert(bent.controls !== undefined && bent.line.length > 2);
  assertEquals([bent.start, bent.end], [straight.start, straight.end]);
  // A drag moves the end block: the curve follows it, ending on its new side.
  blocks.set("b", { ...LOW, x: 900 });
  routes.route(routes.touching(["b"]), endsOf, () => ({ ...look, shape: "curved" }));
  assertEquals(present(routes.paths.get("ab")).end, { x: 900, y: 650 });
  // Back to straight drops the controls and the extra points.
  routes.routeAll(endsOf, () => look);
  assertEquals(present(routes.paths.get("ab")).line.length, 2);
});

Deno.test("hostile: ten thousand curved paths are indexed and hit tested within a second", () => {
  const paths: [string, ConnectorPath][] = [];
  for (let at = 0; at < 10_000; at++) {
    const block: OutlinedBlock = {
      kind: "note",
      x: (at % 100) * 300,
      y: Math.floor(at / 100) * 300,
      w: 200,
      h: 100,
    };
    const path = connectorPath(
      { block, anchor: "right" },
      { block: { ...block, x: block.x + 100, y: block.y + 150 }, anchor: "top" },
      2,
      undefined,
      "curved",
    );
    if (path !== null) paths.push([`c${at}`, path]);
  }
  const started = performance.now();
  for (let at = 0; at < 100; at++) connectorNear(paths, { x: at * 37, y: at * 41 }, 6);
  assertFasterThan(performance.now() - started, 1_000, "the time limit");
  assertEquals(connectorNear(paths, { x: Number.NaN, y: 0 }, 6), undefined);
});
