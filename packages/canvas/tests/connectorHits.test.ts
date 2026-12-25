/**
 * @module
 * What a press, a hover and a marquee take of the connectors (#44): the reach of a line at 5, 6
 * and 7 pixels and for a thick line, the arrowhead taken anywhere on it, the nearest of two lines,
 * a marquee or a lasso's loop (#169) taking only a whole path, and points that are no number
 * taking nothing. Also the
 * overlay's marks: a hovered line a pixel wider and a selected one with its two end handles.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, present } from "#test-kit";
import { type ConnectorPath, connectorPath, LassoLoop } from "@notorious/model/blocks";
import {
  connectorNear,
  connectorNearIndexed,
  hitTolerance,
  LINE_HIT_PIXELS,
  pathDistance,
  pathInLoop,
  pathInside,
} from "../src/connectorHits.ts";
import { RectGrid } from "../src/rectGrid.ts";
import {
  drawConnectorMarks,
  type LineMarkLook,
  type MarkContext,
} from "../src/overlayConnectors.ts";
import { drawRestHandles, handleRadius, MOST_DROPS } from "../src/overlay/overlayShapes.ts";
import type { BendHandle } from "../src/bendHandles.ts";

/**
 * A level connector from x 200 to x 400 at y 50, 2 units wide.
 */
function level(): ConnectorPath {
  return present(
    connectorPath(
      { block: { kind: "note", x: 0, y: 0, w: 200, h: 100 }, anchor: "right" },
      { block: { kind: "note", x: 400, y: 0, w: 200, h: 100 }, anchor: "left" },
      2,
    ),
  );
}

Deno.test("connector hits: a line is taken within 6 pixels, or half its width and 4 when wider", () => {
  assertEquals(hitTolerance(2, 1), LINE_HIT_PIXELS);
  assertEquals(hitTolerance(2, 0.5), 12, "6 pixels are 12 units at half zoom");
  assertEquals(hitTolerance(24, 1), 16, "half of 24 and 4");
  for (const zoom of [0, -1, Number.NaN, Infinity]) assertEquals(hitTolerance(2, zoom), 0);
  const paths = new Map([["line", level()]]);
  assertEquals(connectorNear(paths, { x: 300, y: 55 }, hitTolerance(2, 1)), "line");
  assertEquals(connectorNear(paths, { x: 300, y: 56 }, hitTolerance(2, 1)), "line");
  assertEquals(connectorNear(paths, { x: 300, y: 57 }, hitTolerance(2, 1)), undefined);
});

Deno.test("connector hits: the arrowhead is taken anywhere, and the nearest line wins", () => {
  const path = level();
  assertEquals(pathDistance(path, { x: 395, y: 51 }), 0, "inside the head");
  const other = present(
    connectorPath(
      { block: { kind: "note", x: 0, y: 60, w: 200, h: 100 }, anchor: "right" },
      { block: { kind: "note", x: 400, y: 60, w: 200, h: 100 }, anchor: "left" },
      2,
    ),
  );
  const paths = new Map([["upper", path], ["lower", other]]);
  assertEquals(connectorNear(paths, { x: 300, y: 54 }, 10), "upper");
  assertEquals(connectorNear(paths, { x: 300, y: 106 }, 10), "lower");
});

Deno.test("connector hits: a marquee takes a path only when all of it is inside", () => {
  const path = level();
  assert(pathInside(path, { x: 190, y: 0, w: 220, h: 100 }));
  assert(!pathInside(path, { x: 250, y: 0, w: 200, h: 100 }), "half of it");
  assert(!pathInside(path, { x: 190, y: 0, w: 205, h: 100 }), "its arrowhead outside");
});

Deno.test("connector hits: a lasso's loop takes a path only when it holds all of it (#169)", () => {
  const path = level();
  const loopOf = (points: { x: number; y: number }[]) => present(LassoLoop.of(points));
  const around = loopOf([{ x: 190, y: 0 }, { x: 410, y: 0 }, { x: 410, y: 100 }, {
    x: 190,
    y: 100,
  }]);
  assert(pathInLoop(path, around));
  const short = loopOf([{ x: 190, y: 0 }, { x: 395, y: 0 }, { x: 395, y: 100 }, {
    x: 190,
    y: 100,
  }]);
  assert(!pathInLoop(path, short), "its arrowhead outside");
  // A notch from above cuts the line between its ends, which are both inside.
  const notched = loopOf([
    { x: 190, y: 0 },
    { x: 290, y: 0 },
    { x: 290, y: 80 },
    { x: 310, y: 80 },
    { x: 310, y: 0 },
    { x: 410, y: 0 },
    { x: 410, y: 100 },
    { x: 190, y: 100 },
  ]);
  assert(!pathInLoop(path, notched));
});

/**
 * A repeatable run of numbers in [0, 1).
 */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

/**
 * `count` connectors from random notes to ones within 600 units, on a board `span` units across, at widths from 1 to
 * 40, and a grid of their bounds in the order they were made.
 */
function board(count: number, span: number, seed: number) {
  const random = seeded(seed);
  const paths = new Map<string, ConnectorPath>();
  const grid = new RectGrid();
  for (let at = 0; at < count; at++) {
    const from = { kind: "note", x: random() * span, y: random() * span, w: 120, h: 80 };
    const to = {
      kind: "note",
      x: from.x + (random() - 0.5) * 1200,
      y: from.y + (random() - 0.5) * 1200,
      w: 120,
      h: 80,
    };
    const path = connectorPath(
      { block: from, anchor: "right" },
      { block: to, anchor: "left" },
      1 + Math.floor(random() * 40),
    );
    if (path === null) continue;
    paths.set(`c${at}`, path);
    grid.set(`c${at}`, path.bounds);
  }
  return { paths, grid, random };
}

Deno.test("indexed hits: the same connector as the walk over every path, at any zoom and reach", () => {
  const { paths, grid, random } = board(400, 3000, 7);
  for (const zoom of [0.05, 0.3, 1, 4]) {
    for (const finger of [0, 22 / zoom]) {
      const reach = (path: ConnectorPath) => Math.max(hitTolerance(path.width, zoom), finger);
      const widest = Math.max(...[...paths.values()].map(reach));
      for (let at = 0; at < 300; at++) {
        const point = { x: random() * 3200 - 100, y: random() * 3200 - 100 };
        assertEquals(
          connectorNearIndexed(paths, grid, point, reach, widest),
          connectorNear(paths, point, reach),
          `${zoom} ${finger} ${point.x} ${point.y}`,
        );
      }
    }
  }
});

Deno.test("indexed hits: a connector moved or removed between moves is followed", () => {
  const { paths, grid } = board(50, 1000, 3);
  const reach = (path: ConnectorPath) => hitTolerance(path.width, 1);
  const first = [...paths.entries()][0];
  assert(first !== undefined);
  const [id, path] = first;
  const onLine = { x: path.start.x, y: path.start.y };
  assert(connectorNearIndexed(paths, grid, onLine, reach, 40) !== undefined);
  // Gone from the paths but not yet from the grid: the point takes some other line or none.
  paths.delete(id);
  assertEquals(
    connectorNearIndexed(paths, grid, onLine, reach, 40),
    connectorNear(paths, onLine, reach),
  );
  // Moved far away: the old place takes nothing of it, the new place does.
  const moved = connectorPath(
    { block: { kind: "note", x: 90_000, y: 90_000, w: 120, h: 80 }, anchor: "right" },
    { block: { kind: "note", x: 91_000, y: 90_000, w: 120, h: 80 }, anchor: "left" },
    2,
  );
  assert(moved !== null);
  paths.set("moved", moved);
  grid.set("moved", moved.bounds);
  const there = { x: moved.start.x + 5, y: moved.start.y };
  assertEquals(connectorNearIndexed(paths, grid, there, reach, 40), "moved");
});

Deno.test("indexed hits: asking about an empty board point costs the same at 5,000 and 50,000 connectors", () => {
  const asked: number[] = [];
  for (const count of [5_000, 50_000]) {
    // The same density: a board that grows with the number of connectors.
    const { paths, grid } = board(count, Math.sqrt(count) * 300, 11);
    let calls = 0;
    const reach = (path: ConnectorPath) => {
      calls++;
      return hitTolerance(path.width, 1);
    };
    for (let at = 0; at < 50; at++) {
      connectorNearIndexed(paths, grid, { x: at * 97, y: at * 61 }, reach, 24);
    }
    asked.push(calls / 50);
    calls = 0;
    connectorNear(paths, { x: 10, y: 10 }, reach);
    assertEquals(calls, paths.size, "the walk asks every path");
  }
  const [small, large] = asked;
  assert(small !== undefined && large !== undefined);
  assert(large < 5 * Math.max(small, 1), `${small} paths asked a move, then ${large}`);
  assert(large < 200, `${large} paths asked a move`);
});

Deno.test("hostile: the indexed hit takes nothing for a point or reach that is no number", () => {
  const { paths, grid } = board(20, 500, 5);
  const reach = (path: ConnectorPath) => hitTolerance(path.width, 1);
  for (const value of NUMERIC_EDGES) {
    assertEquals(
      connectorNearIndexed(paths, grid, { x: value, y: 0 }, reach, 24),
      connectorNear(paths, { x: value, y: 0 }, reach),
    );
    assertEquals(
      connectorNearIndexed(paths, grid, { x: 100, y: 100 }, reach, value),
      connectorNear(paths, { x: 100, y: 100 }, reach),
      `reach ${value}`,
    );
  }
});

Deno.test("hostile: a point or a reach that is no number takes no line", () => {
  const paths = new Map([["line", level()]]);
  for (const value of NUMERIC_EDGES.filter((number) => !Number.isFinite(number))) {
    assertEquals(connectorNear(paths, { x: value, y: 50 }, 6), undefined);
    assertEquals(connectorNear(paths, { x: 300, y: 50 }, value), undefined);
  }
  assertEquals(connectorNear(paths, { x: 300, y: 50 }, 0), undefined);
  assertEquals(connectorNear(new Map(), { x: 300, y: 50 }, 6), undefined);
});

/**
 * What a drawn mark leaves in the recording context.
 */
interface Drawn {
  readonly widths: number[];
  readonly circles: number[];
  readonly edges: unknown[];
  readonly fills: unknown[];
  /**
   * The drop's blur at each fill, and at each stroke.
   */
  readonly blurs: { readonly fill: number[]; readonly stroke: number[] };
}

/**
 * A 2D context that records what it strokes and fills with and the circles it adds.
 */
function markContext(): MarkContext & Drawn {
  const context: MarkContext & Drawn = {
    widths: [],
    circles: [],
    edges: [],
    fills: [],
    blurs: { fill: [], stroke: [] },
    lineWidth: 0,
    lineCap: "round",
    strokeStyle: "",
    fillStyle: "",
    shadowColor: "",
    shadowBlur: 0,
    shadowOffsetY: 0,
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    closePath: () => {},
    // Only the size of a circle is kept: where it stands is the camera's, tested on its own.
    arc: (_x: number, _y: number, radius: number) => void context.circles.push(radius),
    stroke: () => {
      context.widths.push(context.lineWidth);
      context.edges.push(context.strokeStyle);
      context.blurs.stroke.push(context.shadowBlur);
    },
    fill: () => {
      context.fills.push(context.fillStyle);
      context.blurs.fill.push(context.shadowBlur);
    },
  };
  return context;
}

/**
 * A look no token gives, so a number or a color of the painter's own would show.
 */
const LOOK: LineMarkLook = {
  line: "blue",
  handle: { fill: "white", edge: "gray", size: 15, drop: "black" },
  stretchSize: 10,
  segmentLength: 20,
  edge: 3,
};

Deno.test("overlay connectors: a hovered line a pixel wider, a selected one with two end handles", () => {
  const camera = { x: 0, y: 0, zoom: 1 };
  const hovered = markContext();
  drawConnectorMarks(hovered, { selected: [], hovered: level() }, camera, LOOK);
  assertEquals([hovered.widths, hovered.circles], [[3], []]);
  const selected = markContext();
  drawConnectorMarks(selected, { selected: [level()], hovered: null }, camera, LOOK);
  assertEquals(selected.circles, [handleRadius(15), handleRadius(15)], "a block's handle size");
  assertEquals(selected.widths, [2, 1], "the line, then the handles' one pixel edge");
  assertEquals(selected.edges, ["blue", "gray"], "the handles' edge is a block's, not the line's");
  assertEquals(selected.fills.at(-1), "white");
  assertEquals([selected.blurs.fill.at(-1), selected.blurs.stroke.at(-1)], [2, 0]);
  // Far out the line is still a pixel wide, and its handles as large.
  const far = markContext();
  drawConnectorMarks(far, { selected: [level()], hovered: null }, { ...camera, zoom: 0.1 }, LOOK);
  assertEquals(far.widths[0], 1);
  assertEquals(far.circles, selected.circles);
});

Deno.test("overlay connectors: a line locked in place is marked and has no end handles", () => {
  const context = markContext(), path = level();
  const camera = { x: 0, y: 0, zoom: 1 };
  drawConnectorMarks(context, { selected: [path], hovered: null, locked: [path] }, camera, LOOK);
  assertEquals([context.widths, context.circles], [[2], []]);
});

Deno.test("overlay connectors: a waypoint's handle is an end's, a stretch's marks take the look's sizes", () => {
  const at = { x: 300, y: 50 };
  const drawn = (bend: BendHandle) => {
    const context = markContext();
    const bends = [bend];
    drawConnectorMarks(
      context,
      { selected: [], hovered: null, bends },
      { x: 0, y: 0, zoom: 1 },
      LOOK,
    );
    return context;
  };
  const waypoint = drawn({ kind: "waypoint", index: 0, at });
  assertEquals([waypoint.circles, waypoint.widths, waypoint.edges], [[7], [1], ["gray"]]);
  const stretch = drawn({ kind: "stretch", index: 0, at });
  assertEquals([stretch.circles, stretch.widths], [[3.5], [3]], "ten across with its edge");
  assertEquals([stretch.fills, stretch.edges], [["blue"], ["white"]]);
  const segment = drawn({ kind: "segment", index: 0, at, axis: "y" });
  assertEquals([segment.widths, segment.edges], [[10, 4], ["white", "blue"]]);
});

Deno.test("handles at rest: a drop under as many as a block has, none under more", () => {
  const blurOf = (handles: number) => {
    const context = markContext();
    const centers = Array.from({ length: handles * 2 }, (_, at) => at);
    drawRestHandles(context, centers, LOOK.handle);
    assertEquals(context.circles.length, handles);
    assertEquals(context.widths, [1], "one path, edged once");
    return context.blurs.fill;
  };
  assertEquals(blurOf(MOST_DROPS), [2]);
  assertEquals(blurOf(MOST_DROPS + 1), [0]);
});

Deno.test("hostile: a handle whose middle is no number is not drawn, and does not cost the rest", () => {
  for (const value of NUMERIC_EDGES.filter((number) => !Number.isFinite(number))) {
    const none = markContext();
    drawRestHandles(none, [value, 5, 5, value], LOOK.handle);
    assertEquals([none.circles, none.fills, none.widths], [[], [], []]);
    const one = markContext();
    drawRestHandles(one, [value, 5, 5, 5], LOOK.handle);
    assertEquals([one.circles.length, one.widths.length], [1, 1]);
  }
  // A list cut short in the middle of a pair, and an empty one.
  for (const centers of [[], [1]]) {
    const context = markContext();
    drawRestHandles(context, centers, LOOK.handle);
    assertEquals([context.circles, context.widths], [[], []]);
  }
});
