import { assert, assertEquals } from "@std/assert";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  present,
  PROTOTYPE_WORDS,
} from "#test-kit";
import { arrangeMoves, keysBetween } from "@notorious/model/blocks";
import {
  CELL_SIZE,
  gridCells,
  MAX_LEVELS,
  SpatialIndex,
  type Stacking,
  stackLevel,
} from "../src/spatialIndex.ts";
import { overlaps } from "../src/camera.ts";

Deno.test("spatial index: finds the blocks a rectangle touches", () => {
  const index = new SpatialIndex();
  index.set("a", { x: 0, y: 0, w: 100, h: 100 });
  index.set("b", { x: 5_000, y: 5_000, w: 100, h: 100 });
  assertEquals([...index.query({ x: -10, y: -10, w: 50, h: 50 })], ["a"]);
  assertEquals([...index.query({ x: 4_000, y: 4_000, w: 2_000, h: 2_000 })], ["b"]);
  assertEquals(index.size, 2);
});

Deno.test("spatial index: the block on top is hit, cards over frames", () => {
  const index = new SpatialIndex();
  index.set("frame", { x: 0, y: 0, w: 1_000, h: 1_000 }, 0);
  index.set("first", { x: 10, y: 10, w: 100, h: 100 });
  index.set("second", { x: 50, y: 50, w: 100, h: 100 });
  assertEquals(index.hit({ x: 60, y: 60 }), "second");
  assertEquals(index.hit({ x: 20, y: 20 }), "first");
  assertEquals(index.hit({ x: 900, y: 900 }), "frame");
  assertEquals(index.hit({ x: -1, y: -1 }), undefined);
  // Moving a block keeps its place in the order.
  index.set("first", { x: 50, y: 50, w: 100, h: 100 });
  assertEquals(index.hit({ x: 60, y: 60 }), "second");
});

Deno.test("spatial index: a block that does not take a press passes it to the one under it", () => {
  const index = new SpatialIndex();
  // With no stacking keys, ids order the blocks: the oval, "b", is on top.
  index.set("a-under", { x: 0, y: 0, w: 100, h: 100 });
  index.set("b-oval", { x: 0, y: 0, w: 100, h: 100 });
  assertEquals(index.hit({ x: 2, y: 2 }), "b-oval");
  assertEquals(index.hit({ x: 2, y: 2 }, (id) => id !== "b-oval"), "a-under");
  assertEquals(index.hit({ x: 2, y: 2 }, () => false), undefined);
});

Deno.test("spatial index: a reach asks a block just outside the point, told it is outside (#1954)", () => {
  const index = new SpatialIndex();
  // A thin level line's box, 2 tall, and a card beside it.
  index.set("line", { x: 0, y: 0, w: 100, h: 2 });
  index.set("card", { x: 200, y: 0, w: 100, h: 100 });
  const asked: [string, boolean][] = [];
  const takes = (id: string, inside: boolean) => (asked.push([id, inside]), id === "line");
  assertEquals(index.hit({ x: 50, y: 5 }, takes, 4), "line");
  assertEquals(asked, [["line", false]]);
  assertEquals(index.hit({ x: 50, y: 7 }, takes, 4), undefined, "beyond the reach");
  assertEquals(index.hit({ x: 50, y: 5 }, takes), undefined, "no reach, no hit outside");
  assertEquals(index.hit({ x: 50, y: 5 }, undefined, 4), undefined, "no test, no hit outside");
  assertEquals(index.hit({ x: 210, y: 50 }, () => true, 4), "card");
  // A reach that is no size is no reach.
  for (const reach of [Number.NaN, -4, Number.POSITIVE_INFINITY]) {
    assertEquals(index.hit({ x: 50, y: 5 }, takes, reach), undefined, `${reach}`);
  }
});

Deno.test("spatial index: moving and removing keep the cells right", () => {
  const index = new SpatialIndex();
  index.set("a", { x: 0, y: 0, w: 10, h: 10 });
  index.set("a", { x: 3 * CELL_SIZE, y: 0, w: 10, h: 10 });
  assertEquals(index.hit({ x: 5, y: 5 }), undefined);
  assertEquals(index.hit({ x: 3 * CELL_SIZE + 5, y: 5 }), "a");
  index.delete("a");
  index.delete("never there");
  assertEquals(index.size, 0);
  assertEquals(index.query({ x: -1e9, y: -1e9, w: 2e9, h: 2e9 }).size, 0);
});

Deno.test("spatial index: a huge frame is found without filling the grid", () => {
  const index = new SpatialIndex();
  index.set("huge", { x: -1e6, y: -1e6, w: 2e6, h: 2e6 }, 0);
  assertEquals(index.hit({ x: 0, y: 0 }), "huge");
  assertEquals([...index.query({ x: 5, y: 5, w: 1, h: 1 })], ["huge"]);
});

Deno.test("spatial index: agrees with a plain scan on a random board", () => {
  const index = new SpatialIndex();
  const rects = new Map<string, { x: number; y: number; w: number; h: number }>();
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let block = 0; block < 2_000; block++) {
    const rect = {
      x: random() * 20_000 - 10_000,
      y: random() * 20_000 - 10_000,
      w: 50 + random() * 600,
      h: 50 + random() * 400,
    };
    rects.set(`b${block}`, rect);
    index.set(`b${block}`, rect);
  }
  // Every probe must find exactly what a plain scan of every block finds.
  for (let probe = 0; probe < 50; probe++) {
    const area = {
      x: random() * 20_000 - 10_000,
      y: random() * 20_000 - 10_000,
      w: random() * 3_000,
      h: random() * 3_000,
    };
    const expected = [...rects].filter(([, rect]) => overlaps(rect, area)).map(([id]) => id).sort();
    assertEquals([...index.query(area)].sort(), expected);
  }
});

Deno.test("spatial index: prototype words are ordinary ids", () => {
  const index = new SpatialIndex();
  for (const word of PROTOTYPE_WORDS) index.set(word, { x: 0, y: 0, w: 1, h: 1 });
  assertEquals(index.size, new Set(PROTOTYPE_WORDS).size);
  assertEquals(Reflect.get({}, "polluted"), undefined);
});

/**
 * A stacking with a key and no frame.
 */
function keyed(z: string, parent: string | null = null): Stacking {
  return { z, parent };
}

/**
 * The stacking number of a block the test just indexed.
 */
function stackOf(index: SpatialIndex, id: string): number {
  return present(index.stack(id), `the stack of ${id}`);
}

Deno.test("spatial index: blocks stack by their keys, ties by id, frames under cards", () => {
  const index = new SpatialIndex();
  assertEquals(index.stack("a"), undefined);
  index.set("a", { x: 0, y: 0, w: 10, h: 10 }, 1, keyed("W"));
  index.set("b", { x: 0, y: 0, w: 10, h: 10 }, 1, keyed("V"));
  index.set("c", { x: 0, y: 0, w: 10, h: 10 }, 0, keyed("z"));
  index.set("d", { x: 0, y: 0, w: 10, h: 10 }, 1, keyed("V"));
  assertEquals(index.drawOrder(), ["c", "b", "d", "a"]);
  assertEquals(index.hit({ x: 5, y: 5 }), "a");
  assert(stackOf(index, "c") < stackOf(index, "b"), "a frame under every card");
});

Deno.test("spatial index: a block keeps its place through moves and layer changes", () => {
  const index = new SpatialIndex();
  index.set("under", { x: 0, y: 0, w: 100, h: 100 }, 1, keyed("a"));
  index.set("over", { x: 0, y: 0, w: 100, h: 100 }, 1, keyed("b"));
  const under = index.stack("under");
  // Far across the grid, back again, and into a huge rectangle kept off the grid.
  index.set("under", { x: 40 * CELL_SIZE, y: -40 * CELL_SIZE, w: 10, h: 10 }, 1, keyed("a"));
  index.set("under", { x: -1e6, y: -1e6, w: 2e6, h: 2e6 }, 1, keyed("a"));
  index.set("under", { x: 0, y: 0, w: 100, h: 100 }, 0, keyed("a"));
  index.set("under", { x: 0, y: 0, w: 100, h: 100 }, 1, keyed("a"));
  assertEquals(index.stack("under"), under);
  assertEquals(index.hit({ x: 50, y: 50 }), "over");
});

Deno.test("spatial index: a block's new key moves it, and a removed one is forgotten", () => {
  const index = new SpatialIndex();
  index.set("a", { x: 0, y: 0, w: 100, h: 100 }, 1, keyed("a"));
  index.set("b", { x: 0, y: 0, w: 100, h: 100 }, 1, keyed("b"));
  assertEquals(index.hit({ x: 50, y: 50 }), "b");
  index.set("a", { x: 0, y: 0, w: 100, h: 100 }, 1, keyed("c"));
  assertEquals(index.hit({ x: 50, y: 50 }), "a");
  index.delete("a");
  assertEquals(index.stack("a"), undefined);
  assertEquals(index.hit({ x: 50, y: 50 }), "b");
  index.set("a", { x: 0, y: 0, w: 100, h: 100 }, 1, keyed("Z"));
  assertEquals(index.hit({ x: 50, y: 50 }), "b");
});

Deno.test("spatial index: one key changed among 10,000 cards ranks only that card", () => {
  const index = new SpatialIndex();
  const keys = keysBetween(null, null, 10_000) ?? [];
  keys.forEach((z, at) => index.set(`b${at}`, { x: at, y: 0, w: 10, h: 10 }, 1, keyed(z)));
  const before = index.reranks;
  const others = keys.map((_, at) => index.stack(`b${at}`));
  // The lowest card goes to the top: one binary search, no other rank changes.
  const top = present(keys.at(-1), "the top key");
  index.set("b0", { x: 0, y: 0, w: 10, h: 10 }, 1, keyed(`${top}V`));
  assertEquals(index.reranks, before);
  assertEquals(index.drawOrder().at(-1), "b0");
  keys.forEach((_, at) => {
    if (at > 0) assertEquals(index.stack(`b${at}`), others[at], `b${at} kept its rank`);
  });
});

Deno.test("spatial index: a gap that runs out ranks the layer again, in the same order", () => {
  const index = new SpatialIndex();
  index.set("low", { x: 0, y: 0, w: 10, h: 10 }, 1, keyed("1"));
  index.set("high", { x: 0, y: 0, w: 10, h: 10 }, 1, keyed("2"));
  // Sixty keys, each just above the last, all between the two: the ranks between halve.
  let below = "1";
  for (let step = 0; step < 60; step++) {
    below = `${below}V`;
    index.set(`k${step}`, { x: 0, y: 0, w: 10, h: 10 }, 1, keyed(below));
  }
  assert(index.reranks > 0, "the layer was ranked again");
  const order = index.drawOrder();
  assertEquals(order[0], "low");
  assertEquals(order.at(-1), "high");
  assertEquals(order.slice(1, -1), Array.from({ length: 60 }, (_, step) => `k${step}`));
});

Deno.test("spatial index: clear forgets every block, cell and huge block", () => {
  const index = new SpatialIndex();
  index.set("small", { x: 0, y: 0, w: 10, h: 10 });
  index.set("spread", { x: -CELL_SIZE, y: -CELL_SIZE, w: 3 * CELL_SIZE, h: 3 * CELL_SIZE });
  index.set("huge", { x: -1e6, y: -1e6, w: 2e6, h: 2e6 }, 0);
  index.clear();
  assertEquals(index.size, 0);
  for (const id of ["small", "spread", "huge"]) {
    assertEquals(index.stack(id), undefined);
    assertEquals(index.rect(id), undefined);
  }
  assertEquals(index.hit({ x: 5, y: 5 }), undefined);
  assertEquals(index.query({ x: 0, y: 0, w: 1, h: 1 }).size, 0);
  assertEquals(index.query({ x: -1e9, y: -1e9, w: 2e9, h: 2e9 }).size, 0);
  index.clear();
  assertEquals(index.size, 0);
});

Deno.test("spatial index: a cleared index works like a new one", () => {
  const index = new SpatialIndex();
  index.set("old", { x: 0, y: 0, w: 100, h: 100 });
  index.clear();
  index.set("b", { x: 0, y: 0, w: 100, h: 100 }, 1, keyed("V"));
  index.set("a", { x: 0, y: 0, w: 100, h: 100 }, 1, keyed("W"));
  assertEquals(index.size, 2);
  assertEquals(index.hit({ x: 50, y: 50 }), "a");
  assert(stackOf(index, "a") > stackOf(index, "b"));
  assertEquals([...index.query({ x: 0, y: 0, w: 1, h: 1 })].sort(), ["a", "b"]);
  // A block that was there before the clear is gone, not reported from a stale cell.
  assertEquals(index.query({ x: 0, y: 0, w: 1, h: 1 }).has("old"), false);
  index.delete("old");
  assertEquals(index.size, 2);
});

Deno.test("spatial index: clearing a large board leaves nothing behind", () => {
  const index = new SpatialIndex();
  for (let block = 0; block < 10_000; block++) {
    index.set(`b${block}`, {
      x: (block % 100) * 300,
      y: Math.floor(block / 100) * 300,
      w: 200,
      h: 200,
    });
  }
  assertEquals(index.size, 10_000);
  index.clear();
  assertEquals(index.size, 0);
  assertEquals(index.query({ x: -1, y: -1, w: 40_000, h: 40_000 }).size, 0);
});

Deno.test("spatial index: order and clear treat prototype words as ordinary ids", async () => {
  await expectPrototypeUntouched(() => {
    const index = new SpatialIndex();
    assertEquals(index.stack("__proto__"), undefined);
    assertEquals(index.stack("constructor"), undefined);
    for (const word of PROTOTYPE_WORDS) {
      index.set(word, { x: 0, y: 0, w: 1, h: 1 }, 1, keyed("V", "__proto__"));
    }
    const orders = PROTOTYPE_WORDS.map((word) => index.stack(word));
    assertEquals(new Set(orders).size, new Set(PROTOTYPE_WORDS).size);
    index.clear();
    for (const word of PROTOTYPE_WORDS) assertEquals(index.stack(word), undefined);
  });
});

/**
 * The edge numbers a block can be indexed at without hanging the grid; the infinities are
 * covered by the ignored BUG test below.
 */
const INDEXABLE_EDGES = NUMERIC_EDGES.filter((value) =>
  Number.isFinite(value) || Number.isNaN(value)
);

Deno.test("spatial index: blocks at finite and NaN edge numbers keep an order and are cleared", () => {
  const index = new SpatialIndex();
  INDEXABLE_EDGES.forEach((value, position) => {
    index.set(`edge${position}`, { x: value, y: value, w: value, h: value });
  });
  assertEquals(index.size, INDEXABLE_EDGES.length);
  for (const [position] of INDEXABLE_EDGES.entries()) {
    assertEquals(typeof index.stack(`edge${position}`), "number");
  }
  // A NaN rectangle is kept but found nowhere, rather than matching every query.
  const nanPosition = INDEXABLE_EDGES.findIndex((value) => Number.isNaN(value));
  assertEquals(index.query({ x: -1e6, y: -1e6, w: 2e6, h: 2e6 }).has(`edge${nanPosition}`), false);
  index.clear();
  assertEquals(index.size, 0);
  assertEquals(index.query({ x: -1e300, y: -1e300, w: 2e300, h: 2e300 }).size, 0);
});

// Regression, now fixed: SpatialIndex #cellsOf (packages/canvas/src/spatialIndex.ts:51-58) loops forever and
// runs the process out of memory for a rectangle at an infinite or very large coordinate.
// For x = Infinity (or -Infinity), left and right are both infinite, so their difference is
// NaN, the NaN cell count passes the "> MAX_CELLS_PER_BLOCK" check, and `column++` never
// moves past `right`. For a finite x at or past about 4.6e18 (2^53 cells of 512), left equals
// right and `column++` cannot change a number that large, so the loop never ends either.
// set(), query() and hit() all go through #cellsOf, so one block or one click at such a
// coordinate hangs the board instead of being refused. Running this test unignored exhausts
// the heap.
Deno.test(
  "spatial index: infinite and huge coordinates are refused, not looped over forever",
  {},
  () => {
    const index = new SpatialIndex();
    index.set("infinite", { x: Number.POSITIVE_INFINITY, y: 0, w: 1, h: 1 });
    index.set("negative", { x: Number.NEGATIVE_INFINITY, y: 0, w: 1, h: 1 });
    index.set("far", { x: 1e300, y: 0, w: 1, h: 1 });
    assertEquals(index.query({ x: 5e18, y: 0, w: 10, h: 10 }).size, 0);
    assertEquals(index.hit({ x: 1e19, y: 0 }), undefined);
    index.clear();
    assertEquals(index.size, 0);
  },
);

Deno.test("spatial index: an inner frame draws above its outer one whatever the keys", () => {
  const index = new SpatialIndex();
  // The card has the lowest key, the outer frame the highest: cards still draw over frames, and
  // the inner frame, three deep, over the frames holding it.
  index.set("card", { x: 200, y: 200, w: 100, h: 100 }, 1, keyed("0V"));
  index.set("outer", { x: 0, y: 0, w: 1_000, h: 1_000 }, 0, keyed("z"));
  index.set("middle", { x: 50, y: 50, w: 600, h: 600 }, 0, keyed("b", "outer"));
  index.set("inner", { x: 100, y: 100, w: 400, h: 400 }, 0, keyed("a", "middle"));
  index.set("beside", { x: 900, y: 900, w: 400, h: 400 }, 0, keyed("y"));
  assertEquals(index.hit({ x: 250, y: 250 }), "card");
  assertEquals(index.hit({ x: 150, y: 150 }), "inner");
  assertEquals(index.hit({ x: 60, y: 60 }), "middle");
  assertEquals(index.hit({ x: 20, y: 20 }), "outer");
  assertEquals(index.hit({ x: 950, y: 950 }), "outer");
  assertEquals(index.drawOrder(), ["beside", "outer", "middle", "inner", "card"]);
  // The outer frame moved keeps its place in the order.
  index.set("outer", { x: 50, y: 50, w: 1_000, h: 1_000 }, 0, keyed("z"));
  assertEquals(index.hit({ x: 150, y: 150 }), "inner");
  // The inner frame taken out of its frame stacks among the outermost by its key.
  index.set("inner", { x: 100, y: 100, w: 400, h: 400 }, 0, keyed("a"));
  assertEquals(index.drawOrder(), ["inner", "beside", "outer", "middle", "card"]);
});

Deno.test("spatial index: blocks touching on a cell's edge are both found there", () => {
  const index = new SpatialIndex();
  index.set("left", { x: 0, y: 0, w: CELL_SIZE, h: 10 }, 1, keyed("a"));
  index.set("right", { x: CELL_SIZE, y: 0, w: 10, h: 10 }, 1, keyed("b"));
  index.set("dot", { x: CELL_SIZE, y: 5, w: 0, h: 0 }, 1, keyed("c"));
  const touching = index.query({ x: CELL_SIZE, y: 5, w: 0, h: 0 });
  assertEquals([...touching].sort(), ["dot", "left", "right"]);
  assertEquals(index.hit({ x: CELL_SIZE, y: 5 }), "dot");
  assertEquals(index.hit({ x: CELL_SIZE, y: 0 }), "right");
  assertEquals(index.hit({ x: CELL_SIZE + 10.000001, y: 0 }), undefined);
});

/**
 * A plain list of blocks, the answer the grid must agree with.
 */
interface PlainEntry {
  readonly rect: { x: number; y: number; w: number; h: number };
  readonly layer: number;
}

/**
 * The topmost block of `entries` under a point, by a scan of every block.
 */
function plainHit(entries: ReadonlyMap<string, PlainEntry>, point: { x: number; y: number }) {
  let best: [string, PlainEntry] | undefined;
  for (const [id, entry] of entries) {
    const { x, y, w, h } = entry.rect;
    if (point.x < x || point.x > x + w || point.y < y || point.y > y + h) continue;
    // With no keys and no frames inside frames, the higher layer wins, then the larger id.
    const above = best === undefined || entry.layer > best[1].layer ||
      (entry.layer === best[1].layer && id > best[0]);
    if (above) best = [id, entry];
  }
  return best?.[0];
}

Deno.test("spatial index: adds, moves, removals and clears agree with a plain scan", () => {
  const index = new SpatialIndex();
  const plain = new Map<string, PlainEntry>();
  let seed = 3;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  // Coordinates on half cells hit the cells' edges; some blocks are huge or have no size.
  const coordinate = () => Math.round(random() * 16 - 8) * (CELL_SIZE / 2);
  const size = () => [0, 1, CELL_SIZE / 2, CELL_SIZE, 40 * CELL_SIZE][Math.floor(random() * 5)];
  for (let step = 0; step < 3_000; step++) {
    const id = present(PROTOTYPE_WORDS[Math.floor(random() * PROTOTYPE_WORDS.length)]);
    const roll = random();
    if (roll < 0.6) {
      const rect = { x: coordinate(), y: coordinate(), w: size() ?? 0, h: size() ?? 0 };
      const layer = random() < 0.2 ? 0 : 1;
      index.set(id, rect, layer);
      plain.set(id, { rect, layer });
    } else if (roll < 0.98) {
      index.delete(id);
      plain.delete(id);
    } else {
      index.clear();
      plain.clear();
    }
    const point = { x: coordinate(), y: coordinate() };
    assertEquals(index.hit(point), plainHit(plain, point), `step ${step}`);
    const area = { x: coordinate(), y: coordinate(), w: size() ?? 0, h: size() ?? 0 };
    const expected = [...plain].filter(([, entry]) => overlaps(entry.rect, area));
    assertEquals([...index.query(area)].sort(), expected.map(([key]) => key).sort());
    assertEquals(index.size, plain.size);
  }
});

// Regression, now fixed: SpatialIndex #cellsOf (packages/canvas/src/spatialIndex.ts:50-60) lists no cells for
// a rectangle of negative width or height (`right` is left of `left`), and set() does not
// put it in the large-block list either, so the grid never returns it. query() of an area
// too big for the grid (:131-135) scans every entry with overlaps() instead and does return
// it. The same block is then found when the board is zoomed out and missing when zoomed
// in. Reproduction: set("negative", { x: 0, y: 0, w: -10, h: -10 }); query({ x: -20, y: -20,
// w: 30, h: 30 }) is empty while query({ x: -1e6, y: -1e6, w: 2e6, h: 2e6 }) holds
// "negative". Either answer can be right, but both must be the same.
Deno.test(
  "spatial index: a block of negative size is found the same at every zoom",
  {},
  () => {
    const index = new SpatialIndex();
    index.set("negative", { x: 0, y: 0, w: -10, h: -10 });
    const near = index.query({ x: -20, y: -20, w: 30, h: 30 }).has("negative");
    const far = index.query({ x: -1e6, y: -1e6, w: 2e6, h: 2e6 }).has("negative");
    assertEquals(near, far);
  },
);

Deno.test("spatial index: the arrange rules read it to tell whether a row would move anything", () => {
  const index = new SpatialIndex();
  index.set("frame", { x: 0, y: 0, w: 1_000, h: 1_000 }, 0, keyed("V1"));
  index.set("low", { x: 0, y: 0, w: 100, h: 100 }, 1, keyed("V1"));
  index.set("apart", { x: 5_000, y: 0, w: 100, h: 100 }, 1, keyed("V2"));
  index.set("high", { x: 50, y: 50, w: 100, h: 100 }, 1, keyed("V3"));
  const source = index.arrangeSource();
  assertEquals(arrangeMoves(source, ["high"], [], "front"), false, "already at the front");
  assertEquals(arrangeMoves(source, ["low"], [], "front"), true);
  assertEquals(arrangeMoves(source, ["low"], [], "backward"), false, "nothing below overlaps");
  assertEquals(arrangeMoves(source, ["apart"], [], "forward"), false, "nothing above overlaps");
  assertEquals(arrangeMoves(source, ["low"], [], "forward"), true, "high overlaps it");
  assertEquals(arrangeMoves(source, ["frame"], [], "back"), false, "the only frame");
  assertEquals(source.locate("connector", "low"), undefined, "connectors are not indexed");
  assertEquals(source.band(0).map((entry) => entry.id), ["frame"]);
  assertEquals(arrangeMoves(source, ["__proto__"], [], "front"), false);
});

Deno.test("spatial index: a connector stacks half a rank above the highest card under it", () => {
  const index = new SpatialIndex();
  index.set("frame", { x: 0, y: 0, w: 1_000, h: 1_000 }, 0, { z: "V1", parent: null });
  index.set("low", { x: 0, y: 0, w: 10, h: 10 }, 1, { z: "V2", parent: null });
  index.set("high", { x: 0, y: 0, w: 10, h: 10 }, 1, { z: "V4", parent: null });
  const low = present(index.stack("low"), "low");
  const high = present(index.stack("high"), "high");
  const between = index.stackBetween({ id: "line", item: "connector", z: "V3" });
  assertEquals(between, low + 0.5);
  assert(between < high);
  assertEquals(index.stackBetween({ id: "line", item: "connector", z: "V9" }), high + 0.5);
  // Under every card, it is still above every frame.
  const bottom = index.stackBetween({ id: "line", item: "connector", z: "" });
  assert(bottom > present(index.stack("frame"), "frame"));
  assert(bottom < low);
  // With the card's own id and key, the connector is above it.
  assertEquals(index.stackBetween({ id: "low", item: "connector", z: "V2" }), low + 0.5);
});

Deno.test("spatial index: a block's key, rectangle, layer and frame band are read", () => {
  const index = new SpatialIndex();
  index.set("frame", { x: 0, y: 0, w: 100, h: 100 }, 0, { z: "V1", parent: null, level: 2 });
  index.set("card", { x: 1, y: 2, w: 3, h: 4 }, 1, { z: "V2", parent: null });
  assertEquals(index.card("card"), {
    z: "V2",
    rect: { x: 1, y: 2, w: 3, h: 4 },
    level: 0,
    frame: false,
  });
  assertEquals(index.card("frame"), {
    z: "V1",
    rect: { x: 0, y: 0, w: 100, h: 100 },
    level: 2,
    frame: true,
  });
  assertEquals(index.card("missing"), undefined);
  for (const word of PROTOTYPE_WORDS) assertEquals(index.card(word), undefined);
});

Deno.test("spatial index: a higher board layer stacks over every block of a lower one", () => {
  const index = new SpatialIndex();
  const rect = { x: 0, y: 0, w: 100, h: 100 };
  // The card on the bottom layer has the highest key; the frame on the top layer the lowest.
  index.set("low-card", rect, 1, { z: "z", parent: null, level: 0 });
  index.set("high-frame", rect, 0, { z: "0", parent: null, level: 1 });
  index.set("high-card", rect, 1, { z: "A", parent: null, level: 1 });
  index.set("middle-card", rect, 1, { z: "B", parent: null });
  assertEquals(index.drawOrder(), ["middle-card", "low-card", "high-frame", "high-card"]);
  assertEquals(index.hit({ x: 5, y: 5 }), "high-card");
  // Moving a card to another layer keeps its key's rank and changes only its layer.
  index.set("low-card", rect, 1, { z: "z", parent: null, level: 2 });
  assertEquals(index.drawOrder(), ["middle-card", "high-frame", "high-card", "low-card"]);
  assertEquals(index.hit({ x: 5, y: 5 }), "low-card");
  assertEquals(index.reranks, 0);
});

Deno.test("spatial index: a connector stacks among the cards of its own board layer", () => {
  const index = new SpatialIndex();
  const rect = { x: 0, y: 0, w: 10, h: 10 };
  index.set("bottom", rect, 1, { z: "V2", parent: null, level: 0 });
  index.set("top-frame", rect, 0, { z: "V1", parent: null, level: 1 });
  index.set("top", rect, 1, { z: "V4", parent: null, level: 1 });
  const top = present(index.stack("top"), "top");
  const frame = present(index.stack("top-frame"), "top-frame");
  const bottom = present(index.stack("bottom"), "bottom");
  // On the top layer: above its frame, under its card, above every block of the bottom layer.
  const onTop = index.stackBetween({ id: "line", item: "connector", z: "V3" }, 1);
  assert(onTop > frame && onTop < top && onTop > bottom);
  // On the bottom layer: above the bottom card, under every block of the top layer.
  const onBottom = index.stackBetween({ id: "line", item: "connector", z: "V9" });
  assert(onBottom > bottom && onBottom < frame);
});

Deno.test("spatial index: 10,000 blocks on 200 layers stack by layer, then key, quickly", () => {
  const index = new SpatialIndex();
  const keys = present(keysBetween(null, null, 10_000), "keys");
  const started = performance.now();
  // Keys run up the board while layers run down it, so only the layers order the blocks.
  for (let at = 0; at < 10_000; at++) {
    const level = MAX_LEVELS - 1 - Math.floor(at / 50);
    const z = present(keys[at], "key");
    index.set(`b${at}`, { x: at, y: 0, w: 10, h: 10 }, 1, { z, parent: null, level });
  }
  const order = index.drawOrder();
  assertFasterThan(performance.now() - started, 1_000, "set and ordered in under a second");
  assertEquals(order.length, 10_000);
  assertEquals(order[0], "b9950");
  assertEquals(order.at(-1), "b49");
  const stacks = order.map((id) => present(index.stack(id), id));
  assert(stacks.every((stack, at) => at === 0 || stack > (stacks[at - 1] ?? 0)));
});

Deno.test("spatial index: board layer places past the last, or not whole numbers, are honest", () => {
  assertEquals(stackLevel(undefined), 0);
  assertEquals(stackLevel(3.7), 3);
  assertEquals(stackLevel(MAX_LEVELS + 50), MAX_LEVELS - 1);
  for (const value of NUMERIC_EDGES) {
    const level = stackLevel(value);
    assert(Number.isInteger(level) && level >= 0 && level < MAX_LEVELS, `${value}`);
  }
  // The highest place keeps a connector's half rank exact.
  const index = new SpatialIndex();
  index.set("card", { x: 0, y: 0, w: 1, h: 1 }, 1, { z: "V", parent: null, level: 1e9 });
  const stack = present(index.stack("card"), "card");
  assert(stack < 2 ** 52);
  const between = index.stackBetween({ id: "line", item: "connector", z: "W" }, MAX_LEVELS - 1);
  assertEquals(between - stack, 0.5);
});

Deno.test("spatial index: the grid lists the cells a rectangle covers, or none past 64", () => {
  assertEquals(gridCells({ x: 0, y: 0, w: 10, h: 10 }), ["0,0"]);
  assertEquals(gridCells({ x: -1, y: 0, w: 2, h: 0 }), ["-1,0", "0,0"]);
  assertEquals(gridCells({ x: 0, y: 0, w: CELL_SIZE * 8, h: CELL_SIZE * 8 }), null);
  for (const edge of NUMERIC_EDGES) {
    const cells = gridCells({ x: edge, y: 0, w: 1, h: 1 });
    assert(cells === null || cells.length >= 1);
  }
  assertEquals(gridCells({ x: 0, y: 0, w: -10, h: 1 }), null, "a size below zero");
});
