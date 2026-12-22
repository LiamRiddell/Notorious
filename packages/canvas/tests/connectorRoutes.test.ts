/**
 * @module
 * Where every connector runs as the board changes (#52): connectors indexed by the blocks they
 * end on, a gesture routing only the connectors of the blocks it moves while the rest keep their
 * paths, a block gone mid-drag taking its connectors' paths away, a connector moved to other
 * blocks leaving its old blocks' index, and 1,000 connectors on one block.
 */
import { assert, assertEquals } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import type { OutlinedBlock, PathEnd } from "@notorious/model/blocks";
import { ConnectorRoutes, type RoutedConnector } from "../src/connectorRoutes.ts";

/**
 * A board of blocks by id, each a 100 unit square, and a way to read a connector's ends from it.
 */
function boardOf(places: Readonly<Record<string, readonly [number, number]>>) {
  const blocks = new Map<string, OutlinedBlock>(
    Object.entries(places).map(([id, [x, y]]) => [id, { kind: "note", x, y, w: 100, h: 100 }]),
  );
  const endsOf = (connector: RoutedConnector): readonly [PathEnd, PathEnd] | undefined => {
    const from = typeof connector.from === "string" ? blocks.get(connector.from) : undefined;
    const to = typeof connector.to === "string" ? blocks.get(connector.to) : undefined;
    return from === undefined || to === undefined
      ? undefined
      : [{ block: from, anchor: "auto" }, { block: to, anchor: "auto" }];
  };
  return { blocks, endsOf };
}

Deno.test("connector routes: a gesture routes only the connectors of the blocks it moves", () => {
  const { blocks, endsOf } = boardOf({ a: [0, 0], b: [300, 0], c: [0, 300], d: [300, 300] });
  const routes = new ConnectorRoutes<RoutedConnector>();
  routes.load([
    { id: "ab", from: "a", to: "b" },
    { id: "cd", from: "c", to: "d" },
    { id: "ac", from: "a", to: "c" },
  ]);
  routes.routeAll(endsOf, 2);
  const still = present(routes.paths.get("cd"));
  assertEquals(routes.touching(["a"]), new Set(["ab", "ac"]));
  // B dragged past A to its left: only its connector is routed again, and its end flips sides.
  blocks.set("b", { kind: "note", x: -400, y: 0, w: 100, h: 100 });
  routes.route(routes.touching(["b"]), endsOf, 2);
  assertEquals(present(routes.paths.get("ab")).end, { x: -300, y: 50 }, "B's right side");
  assert(routes.paths.get("cd") === still, "an untouched connector keeps its path");
});

Deno.test("connector routes: a block gone mid-drag takes its connectors' paths away", () => {
  const { blocks, endsOf } = boardOf({ a: [0, 0], b: [300, 0] });
  const routes = new ConnectorRoutes<RoutedConnector>();
  routes.load([{ id: "ab", from: "a", to: "b" }]);
  routes.routeAll(endsOf, 2);
  blocks.delete("b");
  routes.route(routes.touching(["b"]), endsOf, 2);
  assertEquals(routes.paths.has("ab"), false);
  routes.remove("ab");
  assertEquals([routes.connectors.size, routes.touching(["a", "b"]).size], [0, 0]);
  // Routing a connector that is not there, or a prototype word, does nothing.
  routes.route(["ab", ...PROTOTYPE_WORDS], endsOf, 2);
  assertEquals(routes.paths.size, 0);
});

Deno.test("connector routes: a connector moved to other blocks leaves its old blocks", () => {
  const { endsOf } = boardOf({ a: [0, 0], b: [300, 0], c: [0, 300] });
  const routes = new ConnectorRoutes<RoutedConnector>();
  routes.put({ id: "line", from: "a", to: "b" });
  routes.put({ id: "line", from: "a", to: "c" });
  assertEquals(routes.touching(["b"]), new Set());
  assertEquals(routes.touching(["c"]), new Set(["line"]));
  routes.routeAll(endsOf, 2);
  assertEquals(present(routes.paths.get("line")).end, { x: 50, y: 300 });
});

Deno.test("connector routes: 1,000 connectors on one block all follow it", () => {
  const places: Record<string, readonly [number, number]> = { hub: [0, 0] };
  for (let i = 0; i < 1_000; i++) places[`n${i}`] = [(i % 40) * 200 - 4_000, 2_000 + i * 10];
  const { blocks, endsOf } = boardOf(places);
  const routes = new ConnectorRoutes<RoutedConnector>();
  routes.load(Array.from({ length: 1_000 }, (_, i) => ({ id: `c${i}`, from: "hub", to: `n${i}` })));
  routes.routeAll(endsOf, 2);
  blocks.set("hub", { kind: "note", x: 500, y: 500, w: 100, h: 100 });
  const live = routes.touching(["hub"]);
  assertEquals(live.size, 1_000);
  routes.route(live, endsOf, 2);
  for (const path of routes.paths.values()) {
    const start = path.start;
    const onHub = start.x >= 500 && start.x <= 600 && start.y >= 500 && start.y <= 600;
    assert(onHub, `${start.x},${start.y} on the hub where it is now`);
  }
});

Deno.test("connector routes: a shape switched to an oval moves its connector's end onto the oval", () => {
  // A rectangle at 0, 0 joined to a note down and to its right, so the end leaves near a corner.
  const blocks = new Map<string, OutlinedBlock>([
    ["s", { kind: "shape", x: 0, y: 0, w: 200, h: 120, style: {} }],
    ["n", { kind: "note", x: 400, y: 240, w: 100, h: 100 }],
  ]);
  const endsOf = (connector: RoutedConnector): readonly [PathEnd, PathEnd] | undefined => {
    const from = typeof connector.from === "string" ? blocks.get(connector.from) : undefined;
    const to = typeof connector.to === "string" ? blocks.get(connector.to) : undefined;
    return from === undefined || to === undefined
      ? undefined
      : [{ block: from, anchor: "auto" }, { block: to, anchor: "auto" }];
  };
  // The ends are kept while each block is the same object, as the board hands them over.
  const sourceOf = (connector: RoutedConnector) => ({
    connector,
    from: { block: present(blocks.get("s")), w: undefined, h: undefined },
    to: { block: present(blocks.get("n")), w: undefined, h: undefined },
  });
  const routes = new ConnectorRoutes<RoutedConnector>();
  routes.load([{ id: "line", from: "s", to: "n" }]);
  routes.routeAll(endsOf, 2, sourceOf);
  const onBox = present(routes.paths.get("line")).start;
  // On the rectangle the end sits on its box's edge.
  assert(Math.abs(onBox.x - 200) < 0.5 || Math.abs(onBox.y - 120) < 0.5, "on the box");
  // Switched, the shape is a new object with the same box, as a change hands it over.
  blocks.set("s", { kind: "shape", x: 0, y: 0, w: 200, h: 120, style: { shape: "circle" } });
  routes.routeAll(endsOf, 2, sourceOf);
  const onOval = present(routes.paths.get("line")).start;
  const across = (onOval.x - 100) / 100;
  const down = (onOval.y - 60) / 60;
  assert(Math.abs(across * across + down * down - 1) < 0.05, `on the oval, not ${onOval.x}`);
  assert(Math.hypot(onOval.x - onBox.x, onOval.y - onBox.y) > 10, "the end moved");
});

/**
 * Two notes with a third between them, and the routes that go from one to the other elbowed.
 */
function avoidBoard() {
  const { blocks, endsOf } = boardOf({ a: [0, 0], b: [500, 0], wall: [230, 0] });
  const routes = new ConnectorRoutes<RoutedConnector>();
  routes.load([{ id: "ab", from: "a", to: "b" }]);
  const asked: string[][] = [];
  routes.avoidWith((_area, skip) => {
    asked.push([...skip]);
    const wall = blocks.get("wall");
    return wall === undefined ? [] : [{ x: wall.x, y: wall.y, w: wall.w, h: wall.h }];
  });
  const look = (avoid: boolean) => () => ({
    width: 2,
    startCap: "none" as const,
    endCap: "stealth" as const,
    shape: "elbowed" as const,
    avoid,
  });
  return { blocks, endsOf, routes, asked, look };
}

Deno.test("connector routes: an elbowed line with avoid on goes around a block between its ends (#522)", () => {
  const { endsOf, routes, asked, look } = avoidBoard();
  routes.routeAll(endsOf, look(false));
  const straight = present(routes.paths.get("ab"));
  assertEquals(asked.length, 0, "off asks for no blocks");
  routes.route(["ab"], endsOf, look(true));
  const around = present(routes.paths.get("ab"));
  assertEquals(asked, [["a", "b"]], "its own two blocks are left to the router");
  assert(around.via.length > straight.via.length, "it bends round the block");
  // Turned off again, the line runs as it did.
  routes.route(["ab"], endsOf, look(false));
  assertEquals(present(routes.paths.get("ab")).via, straight.via);
});

Deno.test("connector routes: the same ends among the same blocks are searched once (#522)", () => {
  const { endsOf, routes, look, blocks } = avoidBoard();
  routes.routeAll(endsOf, look(true));
  const first = present(routes.paths.get("ab"));
  routes.routeAll(endsOf, look(true));
  assertEquals(present(routes.paths.get("ab")).via, first.via);
  // The block moves out of the way: the line is worked out again and runs straight.
  blocks.set("wall", { kind: "note", x: 230, y: 600, w: 100, h: 100 });
  routes.route(routes.avoiders(10), endsOf, look(true));
  assert(present(routes.paths.get("ab")).via.length < first.via.length);
  assertEquals(routes.avoiders(10), ["ab"]);
  routes.remove("ab");
  assertEquals(routes.avoiders(10), []);
});

Deno.test("hostile: avoiding with no blocks given, or a line too long, runs as the elbow router did", () => {
  const { endsOf, routes, look } = avoidBoard();
  routes.avoidWith(null);
  routes.routeAll(endsOf, look(false));
  const plain = present(routes.paths.get("ab")).via;
  routes.routeAll(endsOf, look(true));
  assertEquals(present(routes.paths.get("ab")).via, plain);
  const far = boardOf({ a: [0, 0], b: [40_000, 0] });
  const longer = new ConnectorRoutes<RoutedConnector>();
  longer.load([{ id: "ab", from: "a", to: "b" }]);
  let asked = 0;
  longer.avoidWith(() => {
    asked++;
    return [];
  });
  longer.routeAll(far.endsOf, look(true));
  assertEquals(asked, 0, "a line past the span asks for nothing");
  assert(longer.paths.has("ab"));
});

Deno.test("hostile: a straight line ignores avoid, and a hostile block list is not a crash", () => {
  const { endsOf, routes, look } = avoidBoard();
  routes.avoidWith(() => [
    { x: NaN, y: 0, w: 10, h: 10 },
    { x: 0, y: 0, w: Infinity, h: 10 },
    { x: 1e300, y: 0, w: 10, h: 10 },
  ]);
  routes.routeAll(endsOf, look(true));
  assert(routes.paths.has("ab"));
  routes.routeAll(endsOf, () => ({ ...look(true)(), shape: "straight" as const }));
  assertEquals(present(routes.paths.get("ab")).via, []);
});

Deno.test("connector routes: a line with waypoints goes round a block between two of them (#522)", () => {
  const { endsOf, look } = avoidBoard();
  const routes = new ConnectorRoutes<RoutedConnector>();
  // A waypoint beyond the wall, level with the blocks' middles: the first stretch runs into it.
  const wall = { x: 230, y: 0, w: 100, h: 100 };
  const crossesWall = (run: readonly { x: number; y: number }[]) =>
    run.some((to, at) => {
      const from = run[at - 1];
      return from !== undefined && Math.min(from.x, to.x) < wall.x + wall.w &&
        Math.max(from.x, to.x) > wall.x && Math.min(from.y, to.y) < wall.y + wall.h &&
        Math.max(from.y, to.y) > wall.y;
    });
  routes.load([{ id: "ab", from: "a", to: "b", waypoints: [{ x: 400, y: 50 }] }]);
  routes.avoidWith(() => [wall]);
  routes.routeAll(endsOf, look(false));
  const first = routes.paths.get("ab");
  const kept = present(first).via;
  routes.routeAll(endsOf, look(true));
  const path = present(routes.paths.get("ab"));
  const around = path.via;
  assert(crossesWall([present(first).start, ...kept, present(first).end]), "waypoints alone cross");
  const run = [path.start, ...around, path.end];
  assert(!crossesWall(run), JSON.stringify(run));
  assert(run.some((point) => point.x === 400 && point.y === 50), "it still meets the waypoint");
  // Without avoid the waypoints win exactly as before.
  routes.routeAll(endsOf, look(false));
  assertEquals(present(routes.paths.get("ab")).via, kept);
});

Deno.test("connector routes: a bend dragged mid-gesture is searched with the dragged waypoints (#522)", () => {
  const { endsOf, routes, look } = avoidBoard();
  routes.routeAll(endsOf, look(true));
  const before = present(routes.paths.get("ab")).via;
  routes.bend("ab", [{ x: 250, y: -150 }]);
  routes.route(["ab"], endsOf, look(true));
  assert(present(routes.paths.get("ab")).via.length > 0);
  routes.bend("ab", null);
  routes.route(["ab"], endsOf, look(true));
  assertEquals(present(routes.paths.get("ab")).via, before);
});

Deno.test("connector routes: a moved block works out again only the lines whose search area it meets (#522)", () => {
  const { endsOf, routes, look } = avoidBoard();
  routes.load([
    { id: "ab", from: "a", to: "b" },
    { id: "near", from: "a", to: "b" },
  ]);
  routes.avoidWith(() => []);
  routes.routeAll(endsOf, look(true));
  assertEquals(routes.avoidersNear([], 10), []);
  assertEquals(routes.avoidersNear([{ x: 250, y: 20, w: 40, h: 40 }], 10), ["ab", "near"]);
  assertEquals(routes.avoidersNear([{ x: 250, y: 20, w: 40, h: 40 }], 1), ["ab"]);
  assertEquals(routes.avoidersNear([{ x: 90_000, y: 90_000, w: 10, h: 10 }], 10), []);
  assertEquals(routes.avoidersNear([{ x: Number.NaN, y: 0, w: 10, h: 10 }], 10), []);
  routes.remove("near");
  assertEquals(routes.avoidersNear([{ x: 250, y: 20, w: 40, h: 40 }], 10), ["ab"]);
  routes.load([]);
  assertEquals(routes.avoidersNear([{ x: 250, y: 20, w: 40, h: 40 }], 10), []);
});

Deno.test("connector routes: a still route keeps an avoiding line without asking for blocks, and a width change still applies (#522)", () => {
  const { blocks, endsOf, routes, asked, look } = avoidBoard();
  const sourced = (connector: RoutedConnector) => {
    const from = blocks.get(String(connector.from));
    const to = blocks.get(String(connector.to));
    return from === undefined || to === undefined ? null : {
      connector,
      from: { block: from, w: undefined, h: undefined },
      to: { block: to, w: undefined, h: undefined },
    };
  };
  const wide = (width: number) => () => ({ ...look(true)(), width });
  routes.routeAll(endsOf, wide(2), sourced);
  const around = present(routes.paths.get("ab"));
  const searched = asked.length;
  routes.routeAll(endsOf, wide(4), sourced, true);
  assertEquals(asked.length, searched, "no block was asked for");
  assertEquals(present(routes.paths.get("ab")).via, around.via);
  // The wall moves away: a still route (nothing moved, it says) keeps the old route, any other
  // asks for the blocks again and straightens the line.
  blocks.set("wall", { kind: "note", x: 230, y: 600, w: 100, h: 100 });
  routes.routeAll(endsOf, wide(4), sourced, true);
  assertEquals(present(routes.paths.get("ab")).via, around.via, "still means nothing moved");
  routes.routeAll(endsOf, wide(4), sourced);
  assert(asked.length > searched);
  assert(present(routes.paths.get("ab")).via.length < around.via.length);
  // Turning avoid off is not served from the avoiding route, even in a still route.
  routes.avoidWith(null);
  routes.routeAll(endsOf, wide(2), sourced);
  routes.routeAll(endsOf, look(false), sourced, true);
  assert(present(routes.paths.get("ab")).via.length < around.via.length);
});
