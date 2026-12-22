/**
 * @module
 * Tests for the blocks a dragged connector crosses (#519): the inside test of one segment, the
 * route walked against a real spatial index, the order, the cap and the count left out, and the
 * hostile inputs a drag could meet: points that are no number, a route a million units long,
 * blocks named after properties every object has, and a board of 10,000 blocks.
 */
import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS, reportsOf } from "#test-kit";
import type { PathPoint } from "@notorious/model/blocks";
import type { Rect } from "../src/camera.ts";
import {
  blocksCrossed,
  MAX_CROSSED_BLOCKS,
  MAX_ROUTE_COORDINATE,
  MAX_ROUTE_PIECES,
  MAX_ROUTE_POINTS,
  segmentEntry,
} from "../src/connectorCrossings.ts";
import { CELL_SIZE, SpatialIndex } from "../src/spatialIndex.ts";

const BOX: Rect = { x: 100, y: 100, w: 100, h: 50 };

const at = (x: number, y: number): PathPoint => ({ x, y });

function indexOf(boxes: Record<string, Rect>): SpatialIndex {
  const index = new SpatialIndex();
  for (const [id, box] of Object.entries(boxes)) index.set(id, box);
  return index;
}

Deno.test("segment entry: a segment through the box enters where it meets the left edge", () => {
  assertEquals(segmentEntry(at(0, 125), at(300, 125), BOX), 100 / 300);
  assertEquals(segmentEntry(at(300, 125), at(0, 125), BOX), 100 / 300);
  assertEquals(segmentEntry(at(150, 0), at(150, 300), BOX), 100 / 300);
});

Deno.test("segment entry: a segment that starts or ends inside enters at its start or not at the end", () => {
  assertEquals(segmentEntry(at(150, 125), at(500, 125), BOX), 0);
  assertEquals(segmentEntry(at(0, 125), at(150, 125), BOX), 100 / 150);
});

Deno.test("segment entry: a diagonal across the box enters, one through a corner does not", () => {
  assert(segmentEntry(at(50, 50), at(250, 200), BOX) !== undefined);
  // From above-right of the top left corner (100, 100) to below-left of it: only the corner.
  assertEquals(segmentEntry(at(120, 80), at(80, 120), BOX), undefined);
  assertEquals(segmentEntry(at(0, 0), at(100, 100), BOX), undefined);
});

Deno.test("segment entry: along an edge, touching an edge or a corner, and missing all enter nothing", () => {
  assertEquals(segmentEntry(at(0, 100), at(300, 100), BOX), undefined);
  assertEquals(segmentEntry(at(0, 150), at(300, 150), BOX), undefined);
  assertEquals(segmentEntry(at(100, 0), at(100, 300), BOX), undefined);
  assertEquals(segmentEntry(at(200, 0), at(200, 300), BOX), undefined);
  assertEquals(segmentEntry(at(0, 125), at(100, 125), BOX), undefined);
  assertEquals(segmentEntry(at(0, 0), at(300, 0), BOX), undefined);
  assertEquals(segmentEntry(at(0, 99.999), at(300, 99.999), BOX), undefined);
});

Deno.test("segment entry: a segment with no length, a box with no area and bad numbers enter nothing", () => {
  assertEquals(segmentEntry(at(150, 125), at(150, 125), BOX), undefined);
  assertEquals(segmentEntry(at(0, 125), at(300, 125), { ...BOX, w: 0 }), undefined);
  assertEquals(segmentEntry(at(0, 125), at(300, 125), { ...BOX, h: -5 }), undefined);
  for (const edge of NUMERIC_EDGES) {
    if (Number.isFinite(edge)) continue;
    assertEquals(segmentEntry(at(edge, 125), at(300, 125), BOX), undefined);
    assertEquals(segmentEntry(at(0, 125), at(300, edge), BOX), undefined);
    assertEquals(segmentEntry(at(0, 125), at(300, 125), { ...BOX, x: edge }), undefined);
    assertEquals(segmentEntry(at(0, 125), at(300, 125), { ...BOX, w: edge }), undefined);
  }
});

Deno.test("segment entry: negative zero and the tiniest steps behave as their value", () => {
  assertEquals(segmentEntry(at(-0, 125), at(0, 125), BOX), undefined);
  assertEquals(segmentEntry(at(99, 125), at(99 + Number.MIN_VALUE, 125), BOX), undefined);
  assert(segmentEntry(at(99.99999, 125), at(100.00001, 125), BOX) !== undefined);
  // A segment spanning two huge opposite points still reads without overflowing.
  assertEquals(segmentEntry(at(-1e308, 125), at(1e308, 125), BOX), undefined);
});

Deno.test("blocks crossed: a line across three blocks names them in the order it meets them", () => {
  const index = indexOf({
    third: { x: 800, y: 0, w: 100, h: 100 },
    first: { x: 100, y: 0, w: 100, h: 100 },
    second: { x: 400, y: 0, w: 100, h: 100 },
    off: { x: 400, y: 500, w: 100, h: 100 },
  });
  assertEquals(blocksCrossed([at(0, 50), at(1000, 50)], index), {
    ids: ["first", "second", "third"],
    leftOut: 0,
  });
  assertEquals(blocksCrossed([at(1000, 50), at(0, 50)], index).ids, ["third", "second", "first"]);
});

Deno.test("blocks crossed: an elbowed route is followed round its corners", () => {
  const index = indexOf({
    first: { x: 200, y: -50, w: 100, h: 100 },
    second: { x: 500, y: 300, w: 100, h: 100 },
    inside: { x: 300, y: 100, w: 50, h: 50 },
  });
  const route = [at(0, 0), at(550, 0), at(550, 500)];
  assertEquals(blocksCrossed(route, index).ids, ["first", "second"]);
});

Deno.test("blocks crossed: the two end blocks are passed over", () => {
  const index = indexOf({
    from: { x: 0, y: 0, w: 100, h: 100 },
    middle: { x: 300, y: 0, w: 100, h: 100 },
    to: { x: 600, y: 0, w: 100, h: 100 },
  });
  const route = [at(50, 50), at(650, 50)];
  assertEquals(blocksCrossed(route, index).ids, ["from", "middle", "to"]);
  assertEquals(blocksCrossed(route, index, ["from", "to"]).ids, ["middle"]);
  assertEquals(blocksCrossed(route, index, ["nothing here", "middle"]).ids, ["from", "to"]);
});

Deno.test("blocks crossed: a block crossed twice is named once, at its first meeting", () => {
  const index = indexOf({
    loop: { x: 100, y: 100, w: 100, h: 100 },
    late: { x: 100, y: 300, w: 50, h: 50 },
  });
  const route = [at(0, 150), at(300, 150), at(300, 325), at(0, 325), at(0, 150), at(150, 150)];
  assertEquals(blocksCrossed(route, index).ids, ["loop", "late"]);
});

Deno.test("blocks crossed: the cap keeps the first along the route and counts the rest", () => {
  const boxes: Record<string, Rect> = {};
  for (let column = 0; column < 50; column++) {
    boxes[`block-${String(column).padStart(2, "0")}`] = { x: column * 200, y: 0, w: 100, h: 100 };
  }
  const index = indexOf(boxes);
  const route = [at(-10, 50), at(10_000, 50)];

  const whole = blocksCrossed(route, index);
  assertEquals(whole.ids.length, MAX_CROSSED_BLOCKS);
  assertEquals(whole.ids[0], "block-00");
  assertEquals(whole.ids[MAX_CROSSED_BLOCKS - 1], "block-31");
  assertEquals(whole.leftOut, 50 - MAX_CROSSED_BLOCKS);

  assertEquals(blocksCrossed(route, index, [], 3), {
    ids: ["block-00", "block-01", "block-02"],
    leftOut: 47,
  });
  assertEquals(blocksCrossed(route, index, [], 0), { ids: [], leftOut: 50 });
  // A limit that is not a whole number from 0 up, or is past the cap, reads as the cap.
  for (const limit of [-1, 1.5, NaN, Infinity, 1e9, Number.MAX_VALUE]) {
    assertEquals(blocksCrossed(route, index, [], limit).ids.length, MAX_CROSSED_BLOCKS);
  }
  assertEquals(
    Reflect.apply(blocksCrossed, null, [route, index, [], "3"]).ids.length,
    MAX_CROSSED_BLOCKS,
  );
});

Deno.test("blocks crossed: blocks met at the same distance come in id order, whatever order they were added", () => {
  const forward = indexOf({
    later: { x: 100, y: 0, w: 100, h: 100 },
    earlier: { x: 100, y: 200, w: 100, h: 100 },
  });
  const backward = indexOf({
    earlier: { x: 100, y: 200, w: 100, h: 100 },
    later: { x: 100, y: 0, w: 100, h: 100 },
  });
  const route = [at(150, -100), at(150, 400)];
  assertEquals(blocksCrossed(route, forward).ids, ["later", "earlier"]);
  assertEquals(blocksCrossed(route, backward), blocksCrossed(route, forward));
  const tied = indexOf({ z: { x: 0, y: 0, w: 100, h: 100 }, y: { x: 0, y: 0, w: 100, h: 100 } });
  assertEquals(blocksCrossed([at(-10, 50), at(200, 50)], tied).ids, ["y", "z"]);
});

Deno.test("blocks crossed: edges, corners and zero-length lines highlight nothing", () => {
  const index = indexOf({ box: BOX });
  assertEquals(blocksCrossed([at(0, 100), at(500, 100)], index), { ids: [], leftOut: 0 });
  assertEquals(blocksCrossed([at(100, 0), at(100, 500)], index).ids, []);
  assertEquals(blocksCrossed([at(0, 0), at(100, 100)], index).ids, []);
  assertEquals(blocksCrossed([at(150, 125), at(150, 125)], index).ids, []);
  assertEquals(blocksCrossed([at(150, 125)], index).ids, []);
  assertEquals(blocksCrossed([], index).ids, []);
  assertEquals(blocksCrossed([at(150, 125), at(150, 125), at(500, 125)], index).ids, ["box"]);
});

Deno.test("blocks crossed: an empty index and blocks with no area are never named", () => {
  assertEquals(blocksCrossed([at(0, 0), at(500, 500)], new SpatialIndex()).ids, []);
  const index = indexOf({
    flat: { x: 100, y: 100, w: 0, h: 100 },
    line: { x: 0, y: 50, w: 500, h: 0 },
  });
  assertEquals(blocksCrossed([at(0, 50), at(500, 50)], index).ids, []);
  assertEquals(blocksCrossed([at(100, 0), at(100, 500)], index).ids, []);
});

Deno.test("blocks crossed: points that are no number or too far cross nothing and never throw", async () => {
  const index = indexOf({ box: BOX });
  for (const edge of NUMERIC_EDGES) {
    if (Number.isFinite(edge) && Math.abs(edge) <= MAX_ROUTE_COORDINATE) continue;
    assertEquals(blocksCrossed([at(edge, 125), at(300, 125)], index), { ids: [], leftOut: 0 });
    assertEquals(blocksCrossed([at(0, 125), at(300, edge)], index), { ids: [], leftOut: 0 });
    assertEquals(blocksCrossed([at(0, 125), at(150, 125), at(edge, edge)], index).ids, []);
  }
  const hostile: unknown[] = [null, undefined, 5, "route", {}, [null, null], [
    { x: "1", y: "2" },
    at(3, 4),
  ]];
  for (const route of hostile) {
    assertEquals(Reflect.apply(blocksCrossed, null, [route, index]), { ids: [], leftOut: 0 });
  }
  assertEquals(Reflect.apply(blocksCrossed, null, [[at(0, 125), at(300, 125)], index, "box"]).ids, [
    "box",
  ]);
  // An index that is not one (only JavaScript could pass it) answers none, and the failure goes
  // to the page's watchdog.
  const reports = await reportsOf(() =>
    assertEquals(Reflect.apply(blocksCrossed, null, [[at(0, 125), at(300, 125)], undefined]), {
      ids: [],
      leftOut: 0,
    })
  );
  assert(reports[0] instanceof TypeError);
});

Deno.test("blocks crossed: an index or a point that throws is an empty answer, and reported", async () => {
  const throwing = {
    query: () => {
      throw new RangeError("boom");
    },
    rect: () => undefined,
  };
  const point = {
    get x(): number {
      throw new TypeError("boom");
    },
    y: 1,
  };
  // Each failure goes to the page's watchdog, and the frame goes on with no crossing.
  const reports = await reportsOf(() => {
    assertEquals(blocksCrossed([at(0, 0), at(10, 10)], throwing), { ids: [], leftOut: 0 });
    assertEquals(blocksCrossed([point, at(10, 10)], indexOf({})), { ids: [], leftOut: 0 });
  });
  assert(reports[0] instanceof RangeError);
  assert(reports.at(-1) instanceof TypeError);
});

Deno.test("blocks crossed: a route past the piece budget crosses nothing, one just inside it is walked", () => {
  const index = indexOf({ box: { x: 1_000, y: -50, w: 100, h: 100 } });
  const reach = MAX_ROUTE_PIECES * CELL_SIZE * 2;
  assertEquals(blocksCrossed([at(0, 0), at(reach, 0)], index).ids, ["box"]);
  assertEquals(blocksCrossed([at(0, 0), at(reach + CELL_SIZE * 2, 0)], index).ids, []);
  assertEquals(blocksCrossed([at(0, 0), at(MAX_ROUTE_COORDINATE, 0)], index).ids, []);
});

Deno.test("blocks crossed: only the first MAX_ROUTE_POINTS points of a route are read", () => {
  const index = indexOf({ far: { x: 5_000, y: 0, w: 100, h: 100 } });
  const route: PathPoint[] = [];
  for (let step = 0; step < MAX_ROUTE_POINTS; step++) route.push(at(0, step % 2 === 0 ? 200 : 300));
  route.push(at(5_000, 50), at(5_200, 50));
  assertEquals(blocksCrossed(route, index).ids, []);
});

Deno.test("blocks crossed: a 10,000 block board answers a long diagonal within a frame", () => {
  const index = new SpatialIndex();
  for (let column = 0; column < 100; column++) {
    for (let row = 0; row < 100; row++) {
      index.set(`b${column}-${row}`, { x: column * 300, y: row * 300, w: 200, h: 200 });
    }
  }
  const route = [at(-100, -100), at(30_000, 30_000), at(30_000, -100)];
  blocksCrossed(route, index);
  const started = performance.now();
  let answer = blocksCrossed(route, index);
  for (let again = 0; again < 20; again++) answer = blocksCrossed(route, index);
  const each = (performance.now() - started) / 21;
  assertEquals(answer.ids.length, MAX_CROSSED_BLOCKS);
  assert(answer.leftOut > 0);
  assert(each < 8, `a call took ${each} ms`);
  // The same board, the same route: the same answer.
  assertEquals(blocksCrossed(route, index), answer);
});

Deno.test("blocks crossed: ids named like inherited properties come back as text and change nothing", async () => {
  await expectPrototypeUntouched(() => {
    const boxes: Record<string, Rect> = {};
    PROTOTYPE_WORDS.forEach((word, position) => {
      boxes[word] = { x: position * 200, y: 0, w: 100, h: 100 };
    });
    const index = new SpatialIndex();
    for (const [id, box] of Object.entries(boxes)) index.set(id, box);
    const route = [at(-10, 50), at(PROTOTYPE_WORDS.length * 200, 50)];
    const answer = blocksCrossed(route, index, ["__proto__", "constructor"]);
    const expected = PROTOTYPE_WORDS.filter((word) =>
      word !== "__proto__" && word !== "constructor"
    );
    assertEquals(answer.ids, expected.slice(0, MAX_CROSSED_BLOCKS));
    assertEquals(answer.leftOut, Math.max(0, expected.length - MAX_CROSSED_BLOCKS));
    assertEquals(blocksCrossed(route, index, PROTOTYPE_WORDS).ids, []);
  });
});

Deno.test("blocks crossed: a block moved in the index is judged where it is now", () => {
  const index = indexOf({ mover: { x: 100, y: 100, w: 100, h: 100 } });
  const route = [at(0, 150), at(500, 150)];
  assertEquals(blocksCrossed(route, index).ids, ["mover"]);
  index.set("mover", { x: 100, y: 600, w: 100, h: 100 });
  assertEquals(blocksCrossed(route, index).ids, []);
  index.delete("mover");
  assertEquals(blocksCrossed(route, index).ids, []);
});

Deno.test("blocks crossed: huge blocks and huge coordinates inside the limit are still judged", () => {
  const index = indexOf({
    frame: { x: -1e6, y: -1e6, w: 2e6, h: 2e6 },
    distant: { x: 1e11, y: 1e11, w: 10, h: 10 },
  });
  assertEquals(blocksCrossed([at(0, 0), at(100, 100)], index).ids, ["frame"]);
  assertStrictEquals(blocksCrossed([at(1e11, 1e11), at(1e11 + 5, 1e11 + 5)], index).ids.length, 1);
});
