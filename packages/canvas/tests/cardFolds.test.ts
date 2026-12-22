/**
 * @module
 * Cards folding over `FOLD_MS` (#771): `foldEase` easing out and held to its ends, `folds` passing
 * only a visible change of a usable height, and `CardFolds` drawing a card part of the way,
 * carrying on from where it is drawn when folded again, and landing after `FOLD_MS`. Boundary: a
 * fold at its first and last moment, a clock stepping back. Hostile: ids named like inherited
 * properties, heights that are not numbers, thousands at once.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  CardFolds,
  FOLD_LEAST,
  FOLD_MS,
  type FoldBlock,
  type FoldContext,
  foldEase,
  foldersOf,
  folds,
  landingHeight,
  MOST_FOLDING,
} from "../src/cardFolds.ts";

Deno.test("folds: easing out from 0 to 1, held to its ends", () => {
  assertEquals([foldEase(0), foldEase(1)], [0, 1]);
  // ease-out-soft: cubic-bezier(0.33, 1, 0.68, 1) is past 87 percent of the way at half time.
  assertAlmostEquals(foldEase(0.5), 0.8722, 1e-3);
  assert(foldEase(0.25) > 0.25 && foldEase(0.75) > foldEase(0.5));
  assertEquals([foldEase(-1), foldEase(2), foldEase(Number.NaN)], [0, 1, 1]);
  assertEquals([foldEase(Number.NEGATIVE_INFINITY), foldEase(Number.POSITIVE_INFINITY)], [0, 1]);
});

Deno.test("folds: a change of height folds from FOLD_LEAST, and only for heights that mean something", () => {
  assert(folds(240, 56));
  assert(folds(56, 240));
  assert(folds(100, 100 + FOLD_LEAST));
  assert(!folds(100, 100 + FOLD_LEAST - 0.01));
  assert(!folds(56, 56));
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -56]) {
    assert(!folds(bad, 56), `from ${bad}`);
    assert(!folds(240, bad), `to ${bad}`);
  }
});

Deno.test("folds: a fold is drawn part of the way, then lands after FOLD_MS", () => {
  const folding = new CardFolds();
  folding.start("a", 240, 56, 1_000);
  assertEquals(folding.at("a", 1_000), 240);
  assertAlmostEquals(folding.at("a", 1_000 + FOLD_MS / 2) ?? 0, 240 + (56 - 240) * foldEase(0.5));
  assertEquals(folding.has("a"), true);
  const middle = folding.step(1_000 + FOLD_MS / 2);
  assertEquals([middle.heights.size, middle.landed], [1, []]);
  const end = folding.step(1_000 + FOLD_MS);
  assertEquals([end.heights.size, end.landed, folding.size], [0, ["a"], 0]);
  assertEquals(folding.at("a", 2_000), undefined);
});

Deno.test("folds: folded again mid-fold, the card carries on from the height it is drawn at", () => {
  const folding = new CardFolds();
  folding.start("a", 240, 56, 0);
  const drawn = folding.at("a", FOLD_MS / 2) ?? 0;
  folding.start("a", drawn, 240, FOLD_MS / 2);
  assertEquals(folding.at("a", FOLD_MS / 2), drawn);
  assertEquals(folding.size, 1);
  assertAlmostEquals(folding.at("a", FOLD_MS / 2 + FOLD_MS - 1) ?? 0, 240, 1);
});

Deno.test("folds: a clock that steps back never draws a card taller than it started, and drop and clear end folds", () => {
  const folding = new CardFolds();
  folding.start("a", 56, 240, 1_000);
  folding.start("b", 56, 240, 1_000);
  assertEquals(folding.at("a", 0), 56);
  assertEquals(folding.at("a", Number.NaN), 240);
  assertEquals(folding.drop("a"), true);
  assertEquals(folding.drop("a"), false);
  folding.clear();
  assertEquals([folding.size, folding.has("b")], [0, false]);
});

Deno.test("folds: hostile: ids named like inherited properties fold as any other, thousands at once land together", async () => {
  await expectPrototypeUntouched(() => {
    const folding = new CardFolds();
    for (const word of PROTOTYPE_WORDS) folding.start(word, 240, 56, 0);
    assertEquals(folding.size, PROTOTYPE_WORDS.length);
    assertEquals(folding.at("constructor", FOLD_MS / 2) !== undefined, true);
    assertEquals(folding.at("never-started", 0), undefined);
    for (let index = 0; index < 10_000; index++) folding.start(`b${index}`, 240, 56, 0);
    const landed = folding.step(FOLD_MS).landed;
    assertEquals([landed.length, folding.size], [10_000 + PROTOTYPE_WORDS.length, 0]);
    assert(MOST_FOLDING < 10_000);
    return Promise.resolve();
  });
});

/**
 * A card at the board's origin, 320 wide and 240 high, open unless `collapsed`.
 */
function card(id: string, collapsed = false, over: Partial<FoldBlock> = {}): FoldBlock {
  return { id, x: 0, y: 0, w: 320, h: 240, collapsed, ...over };
}

/**
 * The context of a screen over the first 1,000 units, drawing every card at its stored height.
 */
function context(over: Partial<FoldContext> = {}): FoldContext {
  return {
    drawnHeight: (before) => before.h,
    busy: () => false,
    view: { x: 0, y: 0, w: 1_000, h: 1_000 },
    still: false,
    ...over,
  };
}

Deno.test("folds: a card lands at its header when collapsed, never taller than itself, and at its height when open", () => {
  assertEquals(landingHeight(card("a", true)), 40);
  assertEquals(landingHeight(card("a", true, { h: 40 })), 40);
  assertEquals(landingHeight(card("a")), 240);
});

Deno.test("folds: a collapse and an expand on screen fold from the height drawn to the landing height", () => {
  const before = new Map([["a", card("a")], ["b", card("b", true)]]);
  // b is drawn at its stored 240 here, the height it lands at, so it has nowhere to fold from.
  const change = foldersOf([card("a", true), card("b")], (id) => before.get(id), context());
  assertEquals([...change], [["a", { from: 240, to: 40 }]]);
  // Drawn at its header, as a collapsed card is, b folds out to its stored height.
  const expand = foldersOf(
    [card("b")],
    (id) => before.get(id),
    context({ drawnHeight: () => 56 }),
  );
  assertEquals([...expand], [["b", { from: 56, to: 240 }]]);
});

Deno.test("folds: a card that did not change fold, is new, changed width, is busy, off screen or not drawn does not fold", () => {
  const before = new Map([["a", card("a")], ["w", card("w")], ["busy", card("busy")]]);
  const there = (id: string) => before.get(id);
  assertEquals(foldersOf([card("a")], there, context()).size, 0, "no change of fold");
  assertEquals(foldersOf([card("new", true)], there, context()).size, 0, "a new card");
  assertEquals(foldersOf([card("w", true, { w: 400 })], there, context()).size, 0, "resized");
  assertEquals(foldersOf([card("busy", true)], there, context({ busy: () => true })).size, 0);
  assertEquals(
    foldersOf([card("a", true, { x: 5_000 })], there, context()).size,
    0,
    "off screen",
  );
  assertEquals(
    foldersOf([card("a", true)], there, context({ drawnHeight: () => undefined })).size,
    0,
  );
  // Part of the card on screen is enough, in either direction.
  const edge = foldersOf([card("a", true, { y: 950 })], there, context());
  assertEquals(edge.size, 1);
});

Deno.test("folds: reduced motion folds nothing, and a change past MOST_FOLDING jumps", () => {
  const before = new Map([["a", card("a")]]);
  assertEquals(
    foldersOf([card("a", true)], (id) => before.get(id), context({ still: true })).size,
    0,
  );
  const many = Array.from({ length: MOST_FOLDING + 1 }, (_, index) => card(`m${index}`));
  const wasOpen = new Map(many.map((each) => [each.id, each]));
  const collapsed = many.map((each) => card(each.id, true));
  assertEquals(foldersOf(collapsed, (id) => wasOpen.get(id), context()).size, 0);
  assertEquals(
    foldersOf(collapsed.slice(0, MOST_FOLDING), (id) => wasOpen.get(id), context()).size,
    MOST_FOLDING,
  );
});

Deno.test("folds: hostile: cards named like inherited properties and heights that are not numbers", async () => {
  await expectPrototypeUntouched(() => {
    const open = PROTOTYPE_WORDS.map((id) => card(id));
    const before = new Map(open.map((each) => [each.id, each]));
    const change = foldersOf(
      open.map((each) => card(each.id, true)),
      (id) => before.get(id),
      context(),
    );
    assertEquals(change.size, PROTOTYPE_WORDS.length);
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -1, 0]) {
      const odd = foldersOf(
        [card("a", true)],
        () => card("a"),
        context({ drawnHeight: () => bad }),
      );
      assertEquals(odd.size, 0, `drawn at ${bad}`);
    }
    // A card whose stored height is nonsense lands nowhere, so it does not fold.
    assertEquals(
      foldersOf([card("a", false, { h: Number.NaN })], () => card("a", true), context()).size,
      0,
    );
    return Promise.resolve();
  });
});

Deno.test("folds: 10,000 cards changing at once cost one pass and fold none", () => {
  const cards = Array.from({ length: 10_000 }, (_, index) => card(`b${index}`));
  const before = new Map(cards.map((each) => [each.id, each]));
  const collapsed = cards.map((each) => card(each.id, true));
  const started = performance.now();
  const change = foldersOf(collapsed, (id) => before.get(id), context());
  const took = performance.now() - started;
  assertEquals(change.size, 0);
  assertFasterThan(took, 50, `took ${took} ms`);
});

Deno.test("folds: a board closed mid-fold leaves nothing folding, drawing or asking for a frame", () => {
  const folding = new CardFolds();
  for (let index = 0; index < 500; index++) folding.start(`c${index}`, 240, 56, 1_000);
  // Part way through, the scene closes and clears its folds: no card is left folding.
  assertEquals(folding.step(1_000 + FOLD_MS / 2).heights.size, 500);
  folding.clear();
  assertEquals(folding.size, 0);
  const after = folding.step(1_000 + FOLD_MS / 2);
  assertEquals([after.heights.size, after.landed.length], [0, 0]);
  assertEquals(folding.at("c0", 1_000 + FOLD_MS / 2), undefined);
  // Clearing again, and dropping what is not there, are harmless.
  folding.clear();
  assertEquals(folding.drop("c0"), false);
  // The scene asks for another frame only while a card still folds; none does now.
  assertEquals(folding.size > 0, false);
});
