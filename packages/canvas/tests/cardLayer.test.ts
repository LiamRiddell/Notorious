import { connectorPath, NO_STYLE } from "@notorious/model/blocks";
import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import { NUMERIC_EDGES, present, PROTOTYPE_WORDS } from "#test-kit";
import {
  buriedLine,
  cardBelow,
  type DrawnCard,
  drawnHeight,
  FALLBACK_THEME,
  MAX_DRAWN_HEIGHT,
  reuseCard,
  sameCards,
  sameContent,
  sameDrawing,
  type SceneBlock,
} from "../module.ts";

const block = {
  id: "n1",
  kind: "note" as const,
  x: 0,
  y: 0,
  w: 320,
  h: 200,
  title: "",
  text: "",
  parent: null,
  collapsed: false,
  z: "",
  locked: false,
  lockedBy: null,
  style: NO_STYLE,
};

const card = (x = 0, selected = false): DrawnCard => ({
  block,
  rect: { x, y: 0, w: 320, h: 200 },
  results: [],
  selected,
});

Deno.test("card layer: the same cards in the same places are the same frame", () => {
  const results: DrawnCard["results"] = [];
  const one = { ...card(), results };
  assertEquals(sameCards([one], [{ ...one }]), true);
  assertEquals(sameCards([], []), true);
});

Deno.test("card layer: a moved, selected, changed, added or removed card is a new frame", () => {
  const base = card();
  assertEquals(sameCards([base], [card(10)]), false);
  assertEquals(sameCards([base], [card(0, true)]), false);
  assertEquals(sameCards([base], [{ ...base, block: { ...block, title: "New" } }]), false);
  assertEquals(sameCards([base], [{ ...base, results: [] }]), false, "new results");
  assertEquals(sameCards([base], [{ ...base, total: "2.30 km" }]), false, "a new Total");
  assertEquals(sameCards([base], [base, base]), false);
  assertEquals(sameCards([base], []), false);
});

Deno.test("card layer: a card whose scale or opacity changed is a new frame, with the same content", () => {
  const base = card();
  const lifted = { ...base, enter: { alpha: 1, scale: 1.01 } };
  // A card picked up or entering is placed again each frame it changes (#1820), but is not drawn
  // again by React: its content is the same.
  assertEquals(sameCards([base], [lifted]), false);
  assertEquals(sameCards([lifted], [{ ...lifted, enter: { alpha: 1, scale: 1.02 } }]), false);
  assertEquals(sameCards([lifted], [{ ...lifted, enter: { alpha: 0.5, scale: 1.01 } }]), false);
  assertEquals(sameCards([lifted], [{ ...lifted, enter: { alpha: 1, scale: 1.01 } }]), true);
  assertEquals(sameContent([base], [lifted]), true);
});

Deno.test("card layer: a reported height is used only when a card can have it", () => {
  assertEquals(drawnHeight(212.4), 212);
  assertEquals(drawnHeight(0), undefined);
  assertEquals(drawnHeight(-5), undefined);
  assertEquals(drawnHeight(Number.NaN), undefined);
  assertEquals(drawnHeight(Number.POSITIVE_INFINITY), undefined);
  assertEquals(drawnHeight(1e12), MAX_DRAWN_HEIGHT);
});

Deno.test("card layer: moved cards have the same content", () => {
  const base = card();
  assertEquals(sameContent([base], [{ ...base, rect: { ...base.rect, x: 5_000 } }]), true);
  assertEquals(sameContent([base], [{ ...base, rect: { ...base.rect, y: -9_000 } }]), true);
  assertEquals(sameContent([], []), true);
});

Deno.test("card layer: a resized, selected, changed, reordered or counted card is new content", () => {
  const base = card();
  const wider = { ...base, rect: { ...base.rect, w: 321 } };
  const taller = { ...base, rect: { ...base.rect, h: 201 } };
  const other = { ...base, block: { ...block, id: "n2" } };
  assertEquals(sameContent([base], [wider]), false);
  assertEquals(sameContent([base], [taller]), false);
  assertEquals(sameContent([base], [card(0, true)]), false);
  assertEquals(sameContent([base], [{ ...base, results: [] }]), false, "new results");
  assertEquals(sameContent([base], [{ ...base, block: { ...block } }]), false, "new block");
  assertEquals(sameContent([base, other], [other, base]), false, "order");
  assertEquals(sameContent([base], [base, base]), false);
  assertEquals(sameContent([base], []), false);
});

Deno.test("card layer: a NaN size is never the same content, so it is drawn again", () => {
  const sized = (w: number): DrawnCard => ({ ...card(), rect: { x: 0, y: 0, w, h: 200 } });
  const results: DrawnCard["results"] = [];
  for (const value of NUMERIC_EDGES) {
    const one = { ...sized(value), results }, other = { ...sized(value), results };
    assertEquals(sameContent([one], [other]), !Number.isNaN(value), String(value));
  }
});

Deno.test("card layer: ten thousand cards dragged together keep their content", () => {
  const results: DrawnCard["results"] = [];
  const before = Array.from({ length: 10_000 }, (_, index) => ({ ...card(index), results }));
  const after = before.map((one) => ({ ...one, rect: { ...one.rect, x: one.rect.x + 40 } }));
  assertEquals(sameContent(before, after), true);
  assertEquals(sameCards(before, after), false);
});

Deno.test("card layer: an unchanged card is handed back as the same object", () => {
  const previous = card();
  const next = { ...previous, rect: { ...previous.rect } };
  assertStrictEquals(reuseCard(previous, next), previous);
  assertStrictEquals(reuseCard(previous, previous), previous);
});

Deno.test("card layer: a card seen for the first time or changed in any way is the new one", () => {
  const previous = card();
  const changes: DrawnCard[] = [
    card(1),
    { ...previous, rect: { ...previous.rect, y: 1 } },
    { ...previous, rect: { ...previous.rect, w: 1 } },
    { ...previous, rect: { ...previous.rect, h: 1 } },
    card(0, true),
    { ...previous, results: [] },
    { ...previous, total: "2.30 km" },
    { ...previous, block: { ...block } },
  ];
  assertStrictEquals(reuseCard(undefined, previous), previous);
  for (const next of changes) assertStrictEquals(reuseCard(previous, next), next);
});

Deno.test("card layer: a card with non-finite or edge geometry is reused only when equal", () => {
  for (const value of NUMERIC_EDGES) {
    const previous: DrawnCard = { ...card(), rect: { x: value, y: value, w: value, h: value } };
    const next: DrawnCard = { ...previous, rect: { ...previous.rect } };
    const expected = Number.isNaN(value) ? next : previous;
    assertStrictEquals(reuseCard(previous, next), expected, String(value));
  }
});

/**
 * A block that throws when its position is read, to prove a drawing never depends on it.
 */
function blockWithoutPosition(overrides: Partial<SceneBlock> = {}): SceneBlock {
  const source = { ...block, ...overrides };
  return new Proxy(source, {
    get(target, property, receiver) {
      if (property === "x" || property === "y") throw new Error("position read");
      return Reflect.get(target, property, receiver);
    },
  });
}

const DRAWING_RESULTS: DrawnCard["results"] = [];

const drawing = (overrides: Partial<SceneBlock> = {}) => ({
  block: blockWithoutPosition(overrides),
  results: DRAWING_RESULTS,
  theme: FALLBACK_THEME,
  showText: true,
});

Deno.test("block drawing: a block that only moved draws the same, without reading where", () => {
  assertEquals(sameDrawing(drawing(), drawing()), true);
  const moved = { ...drawing(), block: { ...block, x: 9_000, y: -9_000, parent: "f1" } };
  assertEquals(sameDrawing({ ...drawing(), block }, moved), true);
});

Deno.test("block drawing: anything that changes the drawing draws again", () => {
  const base = drawing();
  const changes = [
    { ...base, results: {} },
    { ...base, theme: { ...FALLBACK_THEME } },
    { ...base, showText: false },
    drawing({ kind: "sticky" }),
    drawing({ w: 321 }),
    drawing({ h: 201 }),
    drawing({ title: "New" }),
    drawing({ text: "x" }),
    drawing({ collapsed: true }),
  ];
  for (const [index, change] of changes.entries()) {
    assertEquals(sameDrawing(base, change), false, `change ${index}`);
    assertEquals(sameDrawing(change, base), false, `change ${index} reversed`);
  }
});

Deno.test("block drawing: a NaN size always draws again and edge sizes compare by value", () => {
  for (const value of NUMERIC_EDGES) {
    const same = sameDrawing(drawing({ w: value, h: value }), drawing({ w: value, h: value }));
    assertEquals(same, !Number.isNaN(value), String(value));
  }
  assertEquals(sameDrawing(drawing({ w: 0 }), drawing({ w: -0 })), true);
});

Deno.test("block drawing: prototype words and long text are compared as plain text", () => {
  for (const word of PROTOTYPE_WORDS) {
    assert(sameDrawing(drawing({ title: word, text: word }), drawing({ title: word, text: word })));
    assertEquals(sameDrawing(drawing({ title: word }), drawing({ title: `${word} ` })), false);
  }
  const long = "x".repeat(1_000_000);
  assertEquals(sameDrawing(drawing({ text: long }), drawing({ text: `${long}` })), true);
  assertEquals(sameDrawing(drawing({ text: long }), drawing({ text: `${long}y` })), false);
});

/**
 * A card made from one of a few blocks, result lists, selections and rectangles. Given a
 * `base`, each field keeps the base's value three times in four, so random pairs often match
 * in some fields and differ in others.
 */
function variantCard(pick: () => number, base?: DrawnCard): DrawnCard {
  const choose = <T>(options: readonly T[], kept: T | undefined): T =>
    kept !== undefined && pick() < 0.75
      ? kept
      : present(options[Math.floor(pick() * options.length)], "an option");
  const numbers = [0, -0, 1, 320, Number.NaN];
  const rect = base?.rect;
  return {
    block: choose<SceneBlock>([block, { ...block, id: "n2" }], base?.block),
    results: choose<DrawnCard["results"]>([DRAWING_RESULTS, []], base?.results),
    selected: choose([false, true], base?.selected),
    rect: {
      x: choose(numbers, rect?.x),
      y: choose(numbers, rect?.y),
      w: choose(numbers, rect?.w),
      h: choose(numbers, rect?.h),
    },
  };
}

Deno.test("card layer: the same cards are the same content, and a reused card is the same", () => {
  let seed = 11;
  const pick = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let reused = 0;
  for (let round = 0; round < 5_000; round++) {
    const previous = variantCard(pick);
    const next = variantCard(pick, previous);
    const same = sameCards([previous], [next]);
    // Whatever moved nothing changed nothing; the other way does not hold for a drag.
    if (same) assertEquals(sameContent([previous], [next]), true);
    // A card is handed back exactly when the frame would be the same.
    assertStrictEquals(reuseCard(previous, next), same ? previous : next);
    if (same) reused++;
  }
  assert(reused > 100 && reused < 4_900, `both branches ran: ${reused} reused`);
});

Deno.test("card layer: a card replaced by a patch with equal fields is drawn again", () => {
  // A remote patch hands a new block object even when nothing on it changed; the layer is
  // given the new card so it never keeps a stale one, at the cost of one more draw.
  const previous = card();
  const patched = { ...previous, block: { ...block } };
  assertStrictEquals(reuseCard(previous, patched), patched);
  assertEquals(sameContent([previous], [patched]), false);
  // A frame whose cards were all removed by the patch is new content too.
  assertEquals(sameContent([previous], []), false);
});

Deno.test("card layer: a reported height at the largest card is kept, not rounded away", () => {
  assertEquals(drawnHeight(MAX_DRAWN_HEIGHT), MAX_DRAWN_HEIGHT);
  assertEquals(drawnHeight(MAX_DRAWN_HEIGHT + 0.4), MAX_DRAWN_HEIGHT);
  assertEquals(drawnHeight(Number.MAX_VALUE), MAX_DRAWN_HEIGHT);
  assertEquals(drawnHeight(Number.NEGATIVE_INFINITY), undefined);
  assertEquals(drawnHeight(-0), undefined);
  assertEquals(drawnHeight(1), 1);
  assertEquals(drawnHeight(1.5), 2);
});

// Regression, now fixed: drawnHeight (packages/canvas/src/cardLayer.ts:124-125) refuses 0 but rounds any
// height in (0, 0.5) down to 0, so drawnHeight(0.4), drawnHeight(Number.MIN_VALUE) and
// drawnHeight(1e-300) all return 0, a height no card can have. A card layer measuring a card
// mid animation (scaled almost to nothing) can report such a height. Scene.setDrawnHeight
// then stores 0 and indexes the card as a line, so it cannot be hit, outlined or dropped
// into where it is seen. The result must be a positive height or undefined.
Deno.test(
  "card layer: a reported height that rounds to nothing is refused, never 0",
  {},
  () => {
    for (const height of [0.4, 0.49, Number.MIN_VALUE, 1e-300]) {
      const result = drawnHeight(height);
      assert(result === undefined || result > 0, `${height} gave ${result}`);
    }
  },
);

Deno.test("card layer: a buried connector draws above the last card stacking under it", () => {
  const ids = ["a", "b", "c"];
  const stacks = [10, 20, 30];
  assertEquals(cardBelow(ids, stacks, 5.5), null, "under every card");
  assertEquals(cardBelow(ids, stacks, 10.5), "a");
  assertEquals(cardBelow(ids, stacks, 25.5), "b");
  assertEquals(cardBelow(ids, stacks, 99.5), "c");
  assertEquals(cardBelow([], [], 1), null);
  // Lists of different lengths read only as far as both go.
  assertEquals(cardBelow(ids, [10], 99), "a");
  for (const edge of NUMERIC_EDGES) {
    const below = cardBelow(ids, stacks, edge);
    assert(below === null || ids.includes(below), String(edge));
  }
  assertEquals(cardBelow(ids, stacks, Number.NaN), null, "a place that is no number");
});

Deno.test("card layer: 10,000 cards place a line by binary search", () => {
  const ids = Array.from({ length: 10_000 }, (_, at) => `card${at}`);
  const stacks = ids.map((_, at) => at * 2);
  assertEquals(cardBelow(ids, stacks, 9_001), "card4500");
});

Deno.test("card layer: burial reads a connector's key, ends and stepped rectangle", () => {
  const path = present(
    connectorPath({ point: { x: 3, y: 5 } }, { point: { x: 100, y: 5 } }, 2),
    "a path",
  );
  const connector = { id: "c", from: "a", to: { x: 1, y: 2 }, label: "", toAnchor: "top" as const };
  const read = buriedLine(connector, path);
  assertEquals(read.z, "", "no key reads as empty");
  assert(read.bounds.x <= path.bounds.x && read.bounds.x % 16 === 0, "widened to a step");
  assert(read.bounds.x + read.bounds.w >= path.bounds.x + path.bounds.w);
  assertEquals([read.from, read.to, read.fromAnchor, read.toAnchor], [
    "a",
    { x: 1, y: 2 },
    undefined,
    "top",
  ]);
  assertEquals(buriedLine({ ...connector, z: "V3" }, path).z, "V3");
});

Deno.test("card layer: a card whose Total came, changed or went draws again (ADR-0165)", () => {
  const results: DrawnCard["results"] = [];
  const summed = { ...card(), results, total: "2.30 km" };
  assertStrictEquals(reuseCard(summed, { ...summed }), summed, "the same Total");
  const { total: _dropped, ...none } = summed;
  for (const next of [none, { ...summed, total: "2.40 km" }, { ...summed, total: "" }]) {
    assertStrictEquals(reuseCard(summed, next), next);
    assertEquals(sameContent([summed], [next]), false);
    assertEquals(sameCards([summed], [next]), false);
  }
  // Moved with the same Total, only its place changed.
  const moved = { ...summed, rect: { ...summed.rect, x: summed.rect.x + 40 } };
  assertEquals(sameContent([summed], [moved]), true);
});
