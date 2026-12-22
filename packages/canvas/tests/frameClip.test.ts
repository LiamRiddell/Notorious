/**
 * @module
 * The rectangle arithmetic of frames clipping their contents (#134): the part two rectangles
 * share, whether one holds another, whether a clip leaves anything, the `clip-path` of a card
 * crossing an edge, and the card layer drawing a card again when its clip changes.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { type DrawnCard, reuseCard, sameCards, sameContent } from "../src/cardLayer.ts";
import {
  clipPathOf,
  encloses,
  intersection,
  NO_ROOM,
  sameClip,
  showsAny,
} from "../src/frameClip.ts";

const FRAME = { x: 0, y: 0, w: 400, h: 300 };

Deno.test("frame clip: the part two rectangles share", () => {
  assertEquals(intersection(FRAME, { x: 300, y: 100, w: 200, h: 100 }), {
    x: 300,
    y: 100,
    w: 100,
    h: 100,
  });
  assertEquals(intersection(FRAME, { x: 50, y: 50, w: 10, h: 10 }), { x: 50, y: 50, w: 10, h: 10 });
  // Touching edges share no area, and apart rectangles nothing.
  assertEquals(intersection(FRAME, { x: 400, y: 0, w: 100, h: 100 }), null);
  assertEquals(intersection(FRAME, { x: 900, y: 900, w: 10, h: 10 }), null);
  assertEquals(intersection(FRAME, { x: Number.NaN, y: 0, w: 10, h: 10 }), null);
});

Deno.test("frame clip: one rectangle holds another, edges included", () => {
  assert(encloses(FRAME, FRAME));
  assert(encloses(FRAME, { x: 10, y: 10, w: 100, h: 100 }));
  assertFalse(encloses(FRAME, { x: 350, y: 10, w: 100, h: 100 }));
  assertFalse(encloses(FRAME, { x: -1, y: 0, w: 10, h: 10 }));
});

Deno.test("frame clip: a clip leaves something to draw, or nothing", () => {
  assert(showsAny(null));
  assert(showsAny({ x: 0, y: 0, w: 1, h: 1 }));
  assertFalse(showsAny(NO_ROOM));
  assertFalse(showsAny({ x: 0, y: 0, w: 0, h: 10 }));
});

Deno.test("frame clip: the clip-path of a card crossing an edge, in its own units", () => {
  const card = { x: 300, y: 100, w: 200, h: 100 };
  assertEquals(clipPathOf(card, { x: 300, y: 100, w: 100, h: 100 }), "inset(0px 100px 0px 0px)");
  assertEquals(clipPathOf(card, { x: 350, y: 120, w: 100, h: 50 }), "inset(20px 50px 30px 50px)");
  // Nothing cut off, or no clip, writes none.
  assertEquals(clipPathOf(card, card), undefined);
  assertEquals(clipPathOf(card, undefined), undefined);
  // A clip that is no number hides the card rather than draw it whole.
  for (const value of NUMERIC_EDGES) {
    const path = clipPathOf(card, { x: value, y: 100, w: 100, h: 100 });
    assert(path === undefined || path.startsWith("inset("), `${value}: ${path}`);
  }
  assertEquals(clipPathOf(card, { x: Number.NaN, y: 0, w: 1, h: 1 }), "inset(50%)");
});

Deno.test("frame clip: two clips are the same, both absent included", () => {
  assert(sameClip(undefined, undefined));
  assert(sameClip({ x: 1, y: 2, w: 3, h: 4 }, { x: 1, y: 2, w: 3, h: 4 }));
  assertFalse(sameClip(undefined, { x: 1, y: 2, w: 3, h: 4 }));
  assertFalse(sameClip({ x: 1, y: 2, w: 3, h: 4 }, { x: 1, y: 2, w: 3, h: 5 }));
});

Deno.test("frame clip: the card layer draws a card again when its clip changes", () => {
  const block: SceneBlock = {
    id: "s1",
    kind: "sticky",
    x: 300,
    y: 100,
    w: 200,
    h: 100,
    title: "",
    text: "",
    parent: "f1",
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
  const whole: DrawnCard = { block, rect: block, results: [], selected: false };
  const cut: DrawnCard = { ...whole, clip: { x: 300, y: 100, w: 100, h: 100 } };
  assertEquals(reuseCard(whole, { ...whole }), whole);
  assertEquals(reuseCard(whole, cut), cut);
  assertFalse(sameCards([whole], [cut]));
  assertFalse(sameContent([whole], [cut]));
  assert(sameContent([cut], [{ ...cut }]));
});
