import { assert, assertEquals, assertNotStrictEquals, assertStrictEquals } from "@std/assert";
import { NUMERIC_EDGES, present, PROTOTYPE_WORDS } from "#test-kit";
import { connectorPath, type PathEnd } from "@notorious/model/blocks";
import {
  ConnectorRoutes,
  type RoutedConnector,
  type RouteSource,
  sameSource,
} from "../src/connectorRoutes.ts";
import {
  arrowsRestyled,
  ConnectorStrokes,
  linesRestyled,
  type StrokeLook,
  TILE,
  tileOf,
} from "../src/connectorStrokes.ts";

/**
 * A rectangle block as a path end reads it.
 */
function box(x: number, y: number, w = 100, h = 80) {
  return { kind: "note", x, y, w, h, style: {} };
}

/**
 * A connector between two blocks, as the routes read one.
 */
function joining(id: string, from: string, to: string): RoutedConnector {
  return { id, from, to };
}

/**
 * A board for the routes: blocks by id, the connectors' ends read from them with a count of
 * reads, and each connector's source (its block objects and a measured height) unless moving.
 */
function boardOf(places: Readonly<Record<string, readonly [number, number]>>) {
  const blocks = new Map(Object.entries(places).map(([id, [x, y]]) => [id, box(x, y)]));
  const heights = new Map<string, number>();
  const moving = new Set<string>();
  const counted = { reads: 0 };
  const endsOf = (connector: RoutedConnector): readonly [PathEnd, PathEnd] | undefined => {
    counted.reads++;
    const from = typeof connector.from === "string" ? blocks.get(connector.from) : undefined;
    const to = typeof connector.to === "string" ? blocks.get(connector.to) : undefined;
    return from === undefined || to === undefined
      ? undefined
      : [{ block: from, anchor: "auto" }, { block: to, anchor: "auto" }];
  };
  const end = (id: unknown) => ({
    block: typeof id === "string" ? blocks.get(id) ?? {} : {},
    w: undefined,
    h: typeof id === "string" ? heights.get(id) : undefined,
  });
  const sourceOf = (connector: RoutedConnector): RouteSource | null =>
    [connector.from, connector.to].some((id) => typeof id === "string" && moving.has(id))
      ? null
      : { connector, from: end(connector.from), to: end(connector.to) };
  return { blocks, heights, moving, counted, endsOf, sourceOf };
}

Deno.test("connector routes: a connector whose blocks did not change keeps its ends", () => {
  const board = boardOf({ a: [0, 0], b: [400, 0] });
  const routes = new ConnectorRoutes<RoutedConnector>();
  routes.put(joining("c1", "a", "b"));
  routes.routeAll(board.endsOf, 2, board.sourceOf);
  const first = routes.paths.get("c1");
  routes.routeAll(board.endsOf, 2, board.sourceOf);
  assertStrictEquals(routes.paths.get("c1"), first);
  assertEquals(routes.worked, 1);
  assertEquals(board.counted.reads, 1);
  const left = present(board.blocks.get("a")), right = present(board.blocks.get("b"));
  const fresh = connectorPath({ block: left, anchor: "auto" }, { block: right, anchor: "auto" }, 2);
  assertEquals(first, fresh);
});

Deno.test("connector routes: a new width puts new arrowheads on the kept ends", () => {
  const board = boardOf({ a: [0, 0], b: [400, 0] });
  const routes = new ConnectorRoutes<RoutedConnector>();
  routes.put(joining("c1", "a", "b"));
  routes.routeAll(board.endsOf, 2, board.sourceOf);
  const at2 = present(routes.paths.get("c1"));
  routes.routeAll(board.endsOf, 8, board.sourceOf);
  const at8 = present(routes.paths.get("c1"));
  assertEquals(board.counted.reads, 1, "no outline walked again for a width");
  assertNotStrictEquals(at8, at2);
  // The ends are the very same points, so pixel lines need not be drawn again.
  assertStrictEquals(at8.start, at2.start);
  assertStrictEquals(at8.end, at2.end);
});

Deno.test("connector routes: a moved block, a new connector or a measured height works it out again", () => {
  const board = boardOf({ a: [0, 0], b: [400, 0] });
  const routes = new ConnectorRoutes<RoutedConnector>();
  routes.put(joining("c1", "a", "b"));
  routes.routeAll(board.endsOf, 2, board.sourceOf);
  board.blocks.set("b", box(400, 300));
  routes.route(["c1"], board.endsOf, 2, board.sourceOf);
  routes.put(joining("c1", "a", "b"));
  routes.route(["c1"], board.endsOf, 2, board.sourceOf);
  board.heights.set("a", 120);
  routes.route(["c1"], board.endsOf, 2, board.sourceOf);
  assertEquals(routes.worked, 4);
});

Deno.test("connector routes: a moving connector, or one routed with no sources, is worked out each time", () => {
  const board = boardOf({ a: [0, 0], b: [400, 0] });
  const routes = new ConnectorRoutes<RoutedConnector>();
  routes.put(joining("c1", "a", "b"));
  board.moving.add("a");
  routes.route(["c1"], board.endsOf, 2, board.sourceOf);
  routes.route(["c1"], board.endsOf, 2, board.sourceOf);
  routes.route(["c1"], board.endsOf, 2);
  assertEquals(routes.worked, 3);
});

Deno.test("connector routes: a source filled again for each connector is copied, not kept", () => {
  const board = boardOf({ a: [0, 0], b: [400, 0], c: [0, 400] });
  const routes = new ConnectorRoutes<RoutedConnector>();
  routes.put(joining("one", "a", "b"));
  routes.put(joining("two", "a", "c"));
  const scratch: {
    connector: object;
    readonly from: { block: object; w: number | undefined; h: number | undefined };
    readonly to: { block: object; w: number | undefined; h: number | undefined };
  } = {
    connector: {},
    from: { block: {}, w: undefined, h: undefined },
    to: { block: {}, w: undefined, h: undefined },
  };
  const filled = (connector: RoutedConnector) => {
    const fresh = present(board.sourceOf(connector));
    scratch.connector = fresh.connector;
    scratch.from.block = fresh.from.block;
    scratch.to.block = fresh.to.block;
    return scratch;
  };
  routes.routeAll(board.endsOf, 2, filled);
  routes.routeAll(board.endsOf, 2, filled);
  assertEquals(routes.worked, 2);
});

Deno.test("connector routes: no ends, overlapping blocks and hostile numbers draw nothing", () => {
  const board = boardOf({ a: [0, 0], b: [10, 10] });
  const routes = new ConnectorRoutes<RoutedConnector>();
  routes.put(joining("over", "a", "b"));
  routes.put(joining("gone", "a", "nowhere"));
  routes.routeAll(board.endsOf, 2, board.sourceOf);
  assertEquals(routes.paths.size, 0);
  for (const value of NUMERIC_EDGES) {
    board.blocks.set("b", box(value, value, value, value));
    routes.route(["over"], board.endsOf, value, board.sourceOf);
    const path = routes.paths.get("over");
    if (path !== undefined) assert(Number.isFinite(path.start.x) && Number.isFinite(path.end.x));
  }
  for (const word of PROTOTYPE_WORDS) routes.put(joining(word, "a", "b"));
  routes.routeAll(board.endsOf, 2, board.sourceOf);
  for (const word of PROTOTYPE_WORDS) routes.remove(word);
  assertEquals(Object.prototype.hasOwnProperty.call(Object.prototype, "over"), false);
});

Deno.test("connector routes: sources compare by identity and measured size", () => {
  const block = {}, connector = {};
  const source = (from: object, h?: number): RouteSource => ({
    connector,
    from: { block: from, w: undefined, h },
    to: { block, w: undefined, h: undefined },
  });
  assert(sameSource(source(block), source(block)));
  assert(!sameSource(source(block), { ...source(block), connector: {} }));
  assert(!sameSource(source(block), source({})));
  assert(!sameSource(source(block, 10), source(block, 11)));
});

/**
 * A path from one point to another, through the model.
 */
function line(x: number, y: number, width = 2) {
  const path = connectorPath({ point: { x, y } }, { point: { x: x + 300, y } }, width);
  if (path === null) throw new Error("no path");
  return path;
}

const PIXEL: StrokeLook = { width: 4, pixel: true, arrows: false, color: 0x333333 };

Deno.test("connector strokes: a path goes in the tile of its start", () => {
  assertEquals(tileOf(line(0, 0)), "0,0");
  assertEquals(tileOf(line(TILE, -1)), "1,-1");
  assertEquals(tileOf(line(-TILE - 1, TILE * 3)), "-2,3");
  for (const value of NUMERIC_EDGES) {
    const path = { ...line(0, 0), start: { x: value, y: value } };
    const parts = tileOf(path).split(",").map(Number);
    assert(parts.length === 2 && parts.every(Number.isFinite), `${value}: ${tileOf(path)}`);
  }
});

Deno.test("connector strokes: only the tiles a changed path left or joined draw again", () => {
  const strokes = new ConnectorStrokes();
  for (let index = 0; index < 4; index++) strokes.set(`c${index}`, line(index * TILE, 0));
  strokes.paint(PIXEL);
  assertEquals(strokes.tiles, 4);
  assertEquals(strokes.redrawn, 4);
  strokes.clear();
  assertEquals(strokes.tiles, 0);
  // The same paths again draw nothing.
  const kept = new ConnectorStrokes();
  const paths = [0, 1, 2, 3].map((index) => line(index * TILE, 0));
  paths.forEach((path, index) => kept.set(`c${index}`, path));
  kept.paint(PIXEL);
  paths.forEach((path, index) => kept.set(`c${index}`, path));
  kept.paint(PIXEL);
  assertEquals(kept.redrawn, 4);
  // One path moves to another tile: the tile it joined draws again, and the one it left, now
  // empty, goes.
  kept.set("c0", line(TILE * 2 + 10, 10));
  kept.paint(PIXEL);
  assertEquals(kept.redrawn, 4 + 1);
  assertEquals(kept.tiles, 3);
  // One path changes within its tile: that tile alone draws again.
  kept.set("c3", line(TILE * 3 + 20, 20));
  kept.paint(PIXEL);
  assertEquals(kept.redrawn, 4 + 2);
});

Deno.test("connector strokes: pixel lines are not drawn again for a new width", () => {
  const board = boardOf({ a: [0, 0], b: [400, 0] });
  const routes = new ConnectorRoutes<RoutedConnector>();
  routes.put(joining("c", "a", "b"));
  const strokes = new ConnectorStrokes();
  routes.routeAll(board.endsOf, 2, board.sourceOf);
  strokes.set("c", routes.paths.get("c") ?? null);
  strokes.paint(PIXEL);
  // A new width makes a new path over the same ends: no arrowheads drawn, so nothing draws.
  routes.routeAll(board.endsOf, 3, board.sourceOf);
  strokes.set("c", routes.paths.get("c") ?? null);
  const before = strokes.redrawn;
  strokes.paint({ ...PIXEL, width: 3 });
  assertEquals(strokes.redrawn, before);
  // Arrowheads shown are drawn again at the new width, the lines still not.
  strokes.paint({ ...PIXEL, width: 3, arrows: true });
  assertEquals(strokes.redrawn, before + 1);
});

Deno.test("connector strokes: a look redraws what it changes", () => {
  const look = { width: 2, pixel: false, arrows: true, color: 1 };
  assert(linesRestyled(null, look) && arrowsRestyled(null, look));
  assert(!linesRestyled(look, { ...look }));
  assert(linesRestyled(look, { ...look, width: 3 }));
  assert(!linesRestyled({ ...look, pixel: true }, { ...look, pixel: true, width: 3 }));
  assert(linesRestyled(look, { ...look, color: 2 }));
  assert(arrowsRestyled(look, { ...look, width: 3 }));
  assert(!arrowsRestyled({ ...look, arrows: false }, { ...look, arrows: false, width: 3 }));
  assert(arrowsRestyled(look, { ...look, arrows: false }));
});

Deno.test("connector strokes: connectors no longer on the board go", () => {
  const strokes = new ConnectorStrokes();
  strokes.set("keep", line(0, 0));
  strokes.set("drop", line(TILE * 5, 0));
  strokes.paint(PIXEL);
  strokes.keepOnly(new Set(["keep"]));
  strokes.paint(PIXEL);
  assertEquals(strokes.tiles, 1);
  for (const word of PROTOTYPE_WORDS) strokes.set(word, line(0, 0));
  strokes.paint(PIXEL);
  strokes.keepOnly(new Set());
  strokes.paint(PIXEL);
  assertEquals(strokes.tiles, 0);
});
