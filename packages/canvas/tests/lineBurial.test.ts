/**
 * @module
 * Tests for burial (#187, ADR-0125): which connectors a card stacked above them covers, kept as
 * cards and connectors change, with ordinary, boundary and hostile inputs.
 */
import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  PROTOTYPE_WORDS,
} from "#test-kit";
import type { Rect } from "../src/camera.ts";
import {
  BURIAL_STEP,
  type BurialSource,
  type BuriedLine,
  buryingCard,
  endsPassedOver,
  LineBurial,
  sameLine,
  stacksAbove,
  steppedBounds,
} from "../src/lineBurial.ts";
import { SpatialIndex } from "../src/spatialIndex.ts";

/**
 * A connector from block `from` to block `to`, keyed `z`, covering `bounds`.
 */
function line(id: string, z: string, bounds: Rect, from = "left", to = "right"): BuriedLine {
  return { id, z, bounds, from, to };
}

/**
 * A board of cards and frames, read through a spatial index as the scene reads its own.
 */
function boardOf(
  cards: Readonly<
    Record<string, { readonly z: string; readonly rect: Rect; readonly frame?: true }>
  >,
): { readonly index: SpatialIndex; readonly source: BurialSource } {
  const index = new SpatialIndex();
  for (const [id, card] of Object.entries(cards)) {
    index.set(id, card.rect, card.frame === true ? 0 : 1, { z: card.z, parent: null });
  }
  return {
    index,
    source: { cardsIn: (area) => index.query(area), card: (id) => index.card(id) },
  };
}

/**
 * A line across the middle of the board, from x 0 to 400 at y 100, its rectangle as tall as its
 * width.
 */
const ACROSS: Rect = { x: 0, y: 98, w: 400, h: 4 };

Deno.test("burial: a card above a connector, over its line, buries it; one under does not", () => {
  const { source } = boardOf({
    left: { z: "V1", rect: { x: -100, y: 50, w: 100, h: 100 } },
    right: { z: "V2", rect: { x: 400, y: 50, w: 100, h: 100 } },
    under: { z: "V3", rect: { x: 100, y: 50, w: 50, h: 100 } },
    over: { z: "V5", rect: { x: 200, y: 50, w: 50, h: 100 } },
  });
  assertEquals(buryingCard(line("c", "V4", ACROSS), source), "over");
  // Above every card, nothing buries it.
  assertEquals(buryingCard(line("c", "V6", ACROSS), source), undefined);
  // Under every card, the first card above found over it does.
  assert(buryingCard(line("c", "", ACROSS), source) !== undefined);
});

Deno.test("burial: the blocks a connector ends on never bury it, unless an end is pinned inside", () => {
  const { source } = boardOf({
    left: { z: "V5", rect: { x: -100, y: 50, w: 102, h: 100 } },
    right: { z: "V6", rect: { x: 398, y: 50, w: 100, h: 100 } },
  });
  const plain = line("c", "V1", ACROSS);
  assertEquals(buryingCard(plain, source), undefined, "its ends stop at the outlines");
  assertEquals([...endsPassedOver(plain)].sort(), ["left", "right"]);
  // A side anchor still ends on the outline.
  assertEquals(buryingCard({ ...plain, toAnchor: "left" }, source), undefined);
  // An exact point may lie inside the block: that block may bury the line.
  const pinned = { ...plain, toAnchor: { x: 0.5, y: 0.5 } };
  assertEquals(buryingCard(pinned, source), "right");
  assertEquals([...endsPassedOver(pinned)], ["left"]);
  // A free end names no block.
  const free = { ...plain, from: { x: 0, y: 100 } };
  assertEquals([...endsPassedOver(free)], ["right"]);
  assertEquals(buryingCard(free, source), "left");
});

Deno.test("burial: a block on a higher board layer buries a connector, one lower never does", () => {
  const index = new SpatialIndex();
  const over = { x: 100, y: 0, w: 200, h: 200 };
  index.set("high-frame", over, 0, { z: "0", parent: null, level: 1 });
  index.set("low-card", over, 1, { z: "z", parent: null, level: 0 });
  const source: BurialSource = {
    cardsIn: (area) => index.query(area),
    card: (id) => index.card(id),
  };
  // On the bottom layer: the top layer's frame covers it, whatever the keys.
  assertEquals(buryingCard({ ...line("c", "V", ACROSS), level: 0 }, source), "high-frame");
  // On the top layer: the bottom layer's card, keyed above it, does not.
  assertEquals(buryingCard({ ...line("c", "V", ACROSS), level: 1 }, source), undefined);
  // On a layer of its own above both: nothing covers it.
  assertEquals(buryingCard({ ...line("c", "", ACROSS), level: 5 }, source), undefined);
});

Deno.test("burial: a block stacks above a connector by layer, then band, then key", () => {
  const rect = { x: 0, y: 0, w: 1, h: 1 };
  const base = line("c", "V", rect);
  assertEquals(stacksAbove("x", { z: "", rect, level: 2 }, { ...base, level: 1 }), true);
  assertEquals(stacksAbove("x", { z: "z", rect, level: 0 }, { ...base, level: 1 }), false);
  assertEquals(stacksAbove("x", { z: "z", rect, frame: true }, base), false);
  assertEquals(stacksAbove("x", { z: "z", rect }, base), true);
  assertEquals(stacksAbove("x", { z: "A", rect }, base), false);
});

Deno.test("burial: two readings on different board layers are not the same", () => {
  const one = line("c", "V", ACROSS);
  assertEquals(sameLine(one, { ...one, level: 0 }), true);
  assertEquals(sameLine(one, { ...one, level: 1 }), false);
});

Deno.test("burial: frames never bury a connector, which stacks above every frame", () => {
  const { source } = boardOf({
    region: { z: "z", rect: { x: -500, y: -500, w: 2_000, h: 2_000 }, frame: true },
  });
  assertEquals(buryingCard(line("c", "", ACROSS), source), undefined);
});

Deno.test("burial: equal keys are ordered by id, and a block under a connector of its own id", () => {
  const { source } = boardOf({
    apple: { z: "V3", rect: { x: 100, y: 0, w: 50, h: 200 } },
    mango: { z: "V3", rect: { x: 200, y: 0, w: 50, h: 200 } },
  });
  // "mango" sorts after "cherry": with the same key the card is above.
  assertEquals(buryingCard(line("cherry", "V3", ACROSS), source), "mango");
  // "apple" and "mango" both sort before "zebra".
  assertEquals(buryingCard(line("zebra", "V3", ACROSS), source), undefined);
  // A card and a connector both "apple" with one key: the block is under.
  const same = boardOf({ apple: { z: "V3", rect: { x: 100, y: 0, w: 50, h: 200 } } });
  assertEquals(buryingCard(line("apple", "V3", ACROSS), same.source), undefined);
});

Deno.test("burial: a card only near the line, outside its rectangle, buries nothing", () => {
  const { source } = boardOf({ near: { z: "V9", rect: { x: 100, y: 110, w: 50, h: 50 } } });
  assertEquals(buryingCard(line("c", "V1", ACROSS), source), undefined);
});

Deno.test("burial: a rectangle is widened out to whole steps, never smaller", () => {
  assertEquals(BURIAL_STEP, 16);
  assertEquals(steppedBounds({ x: 1, y: 17, w: 30, h: 1 }), { x: 0, y: 16, w: 32, h: 16 });
  assertEquals(steppedBounds({ x: -1, y: -17, w: 2, h: 2 }), { x: -16, y: -32, w: 32, h: 32 });
  assertEquals(steppedBounds({ x: 32, y: 32, w: 0, h: 0 }), { x: 32, y: 32, w: 0, h: 0 });
  for (const edge of NUMERIC_EDGES) {
    const rect = { x: edge, y: 0, w: 10, h: 10 };
    const stepped = steppedBounds(rect);
    if (Number.isFinite(edge) && Math.abs(edge) < 2 ** 50) {
      assert(stepped.x <= rect.x && stepped.x + stepped.w >= rect.x + rect.w, `covers ${edge}`);
    }
  }
  // A line a fraction wider at a new zoom keeps its stepped rectangle.
  const thin = steppedBounds({ x: 10, y: 99, w: 380, h: 2 });
  const wider = steppedBounds({ x: 9.7, y: 98.7, w: 380.6, h: 2.6 });
  assertEquals(thin, wider);
});

Deno.test("burial: two readings are the same only with one key, ends and rectangle", () => {
  const one = line("c", "V1", ACROSS);
  assert(sameLine(one, { ...one, bounds: { ...ACROSS } }));
  assert(!sameLine(one, { ...one, z: "V2" }));
  assert(!sameLine(one, { ...one, to: "elsewhere" }));
  assert(!sameLine(one, { ...one, toAnchor: "top" }));
  assert(!sameLine(one, { ...one, bounds: { ...ACROSS, w: 401 } }));
});

Deno.test("burial: answers are kept until the line or a card over it changes", () => {
  const board = boardOf({ over: { z: "V5", rect: { x: 200, y: 50, w: 50, h: 100 } } });
  const burial = new LineBurial();
  burial.put(line("c", "V1", ACROSS));
  assert(burial.buried("c", board.source));
  assert(burial.buried("c", board.source));
  assertEquals(burial.tests, 1, "asked twice, tested once");
  // The same reading again keeps the answer.
  burial.put(line("c", "V1", { ...ACROSS }));
  assert(burial.buried("c", board.source));
  assertEquals(burial.tests, 1);
  // Brought to the front, the line is tested again and freed.
  burial.put(line("c", "V9", ACROSS));
  assertEquals(burial.buried("c", board.source), false);
  assertEquals(burial.tests, 2);
});

Deno.test("burial: a card moved over a line buries it; moved away or removed, frees it", () => {
  const board = boardOf({ card: { z: "V5", rect: { x: 1_000, y: 1_000, w: 50, h: 50 } } });
  const burial = new LineBurial();
  burial.put(line("c", "V1", ACROSS));
  burial.put(line("far", "V1", { x: 9_000, y: 9_000, w: 10, h: 10 }));
  assertEquals(burial.buried("c", board.source), false);
  assertEquals(burial.buried("far", board.source), false);
  burial.takeStale();
  // Over the line: only the line under it is tested again.
  board.index.set("card", { x: 100, y: 50, w: 50, h: 100 }, 1, { z: "V5", parent: null });
  burial.cardChanged("card", board.index.card("card")?.rect);
  assertEquals([...burial.takeStale()], ["c"]);
  assert(burial.buried("c", board.source));
  assertEquals(burial.buried("far", board.source), false);
  // Away again: the card that buried it has it tested again, though the line is not under it.
  board.index.set("card", { x: 5_000, y: 5_000, w: 50, h: 50 }, 1, { z: "V5", parent: null });
  burial.cardChanged("card", board.index.card("card")?.rect);
  assertEquals(burial.buried("c", board.source), false);
  // Over it once more, then removed.
  board.index.set("card", { x: 100, y: 50, w: 50, h: 100 }, 1, { z: "V5", parent: null });
  burial.cardChanged("card", board.index.card("card")?.rect);
  assert(burial.buried("c", board.source));
  board.index.delete("card");
  burial.cardChanged("card", undefined);
  assertEquals(burial.buried("c", board.source), false);
});

Deno.test("burial: lines let go of, kept only, and cleared answer false", () => {
  const board = boardOf({ over: { z: "V5", rect: { x: 0, y: 0, w: 500, h: 500 } } });
  const burial = new LineBurial();
  burial.put(line("a", "V1", ACROSS));
  burial.put(line("b", "V1", ACROSS));
  assert(burial.buried("a", board.source));
  burial.keepOnly(new Set(["b"]));
  assertEquals(burial.buried("a", board.source), false, "let go of");
  assert(burial.buried("b", board.source));
  burial.remove("b");
  burial.remove("never there");
  assertEquals(burial.buried("b", board.source), false);
  burial.put(line("c", "V1", ACROSS));
  burial.clear();
  assertEquals(burial.buried("c", board.source), false);
  assertEquals(burial.takeStale().size, 0, "a cleared burial owes nothing");
});

Deno.test("burial: prototype words as ids are ordinary ids, and Object.prototype is untouched", async () => {
  await expectPrototypeUntouched(() => {
    const cards: Record<string, { z: string; rect: Rect }> = {};
    for (const word of PROTOTYPE_WORDS) cards[`${word}-card`] = { z: "V9", rect: ACROSS };
    const board = boardOf(cards);
    const burial = new LineBurial();
    for (const word of PROTOTYPE_WORDS) burial.put(line(word, "V1", ACROSS, word, word));
    for (const word of PROTOTYPE_WORDS) {
      assert(burial.buried(word, board.source), word);
      burial.cardChanged(word, undefined);
    }
    assertEquals(burial.buried("hasOwnProperty", board.source), true);
  });
});

Deno.test("burial: rectangles that are not numbers, or cover the whole board, are honest", () => {
  const board = boardOf({ over: { z: "V5", rect: { x: 0, y: 0, w: 100, h: 100 } } });
  const burial = new LineBurial();
  for (const [at, edge] of NUMERIC_EDGES.entries()) {
    burial.put(line(`edge${at}`, "V1", { x: edge, y: edge, w: edge, h: edge }));
  }
  // A line as wide as the board is kept apart from the grid and still found.
  burial.put(line("huge", "V1", { x: -1e12, y: -1e12, w: 2e12, h: 2e12 }));
  assert(burial.buried("huge", board.source));
  for (const [at] of NUMERIC_EDGES.entries()) {
    assertStrictEquals(typeof burial.buried(`edge${at}`, board.source), "boolean");
  }
  burial.cardChanged("over", { x: Number.NaN, y: 0, w: 1, h: 1 });
  burial.cardChanged("over", { x: -1e12, y: -1e12, w: 2e12, h: 2e12 });
});

Deno.test("burial: a card changed among 10,000 lines tests only the lines near it", () => {
  const board = boardOf({ card: { z: "V5", rect: { x: 0, y: 0, w: 50, h: 50 } } });
  const burial = new LineBurial();
  for (let index = 0; index < 10_000; index++) {
    const x = (index % 100) * 600;
    const y = Math.floor(index / 100) * 600;
    burial.put(line(`line${index}`, "V1", { x, y, w: 300, h: 4 }));
  }
  for (let index = 0; index < 10_000; index++) burial.buried(`line${index}`, board.source);
  assertEquals(burial.tests, 10_000);
  const started = performance.now();
  burial.cardChanged("card", { x: 0, y: 0, w: 50, h: 50 });
  for (let index = 0; index < 10_000; index++) burial.buried(`line${index}`, board.source);
  assertEquals(burial.tests, 10_001, "one line under the card tested again");
  assertFasterThan(performance.now() - started, 50, "a change near one line stays quick");
});
