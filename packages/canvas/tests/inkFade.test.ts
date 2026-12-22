/**
 * @module
 * The pen's line held when the pen lifts and faded out when the board recognizes it (#1827): the
 * line stays whole until the board answers, fades over `duration-swap` on `ease-standard` when it
 * became a shape, goes at once when it did not or under reduced motion, is let go when the board
 * never answers, and a new line starts whole; a clock that stops, steps back or is not a number
 * never leaves a line on the board.
 */
import { assert, assertAlmostEquals, assertEquals, assertFalse } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { INK_HOLD_MS, InkFade, type InkLayer, type InkMotion } from "../src/inkFade.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";

/**
 * A layer that counts how often it was cleared and drawn.
 */
function layerOf(): InkLayer & { cleared: number; filled: number } {
  const layer = {
    alpha: 1,
    cleared: 0,
    filled: 0,
    clear: () => {
      layer.cleared++;
    },
    poly: () => ({
      fill: () => {
        layer.filled++;
      },
    }),
  };
  return layer;
}

const MOTION: InkMotion = { swapMs: 200, standard: (progress) => progress };
const STILL: InkMotion = { swapMs: 0, standard: (progress) => progress };
const LOOK = { style: {}, theme: FALLBACK_THEME };
const LINE = [{ x: 0, y: 0, pressure: 0.5 }, { x: 80, y: 20, pressure: 0.5 }, {
  x: 160,
  y: 0,
  pressure: 0.5,
}];

Deno.test("ink fade: a line drawn is shown whole and a line held stays whole until answered", () => {
  const fade = new InkFade();
  const layer = layerOf();
  fade.preview(layer, LINE, LOOK, 0);
  assertEquals([layer.filled, layer.cleared, layer.alpha], [1, 1, 1]);
  assertFalse(fade.active);
  // The pen lifts: the line stays, nothing is cleared, and the frame loop is asked to go on.
  fade.preview(layer, null, LOOK, 10);
  assertEquals(layer.cleared, 1);
  assert(fade.active);
  assert(fade.frame(300, MOTION, layer));
  assertEquals(layer.alpha, 1);
});

Deno.test("ink fade: a recognized line fades out over a swap on the curve, then goes", () => {
  const fade = new InkFade();
  const layer = layerOf();
  fade.preview(layer, LINE, LOOK, 0);
  fade.preview(layer, null, LOOK, 10);
  assertFalse(fade.settle(true, 100, MOTION, layer));
  assert(fade.frame(100, MOTION, layer));
  assertAlmostEquals(layer.alpha, 1, 1e-9);
  assert(fade.frame(200, MOTION, layer));
  assertAlmostEquals(layer.alpha, 0.5, 1e-9);
  assert(fade.frame(299, MOTION, layer));
  assert(layer.alpha > 0 && layer.alpha < 0.01);
  // At the end it is cleared and whole again for the next line.
  assertFalse(fade.frame(300, MOTION, layer));
  assertEquals([layer.cleared, layer.alpha, fade.active], [2, 1, false]);
});

Deno.test("ink fade: a line the board did not recognize goes at once", () => {
  const fade = new InkFade();
  const layer = layerOf();
  fade.preview(layer, LINE, LOOK, 0);
  fade.preview(layer, null, LOOK, 10);
  assert(fade.settle(false, 20, MOTION, layer));
  assertEquals([layer.cleared, layer.alpha, fade.active], [2, 1, false]);
});

Deno.test("ink fade: under reduced motion a recognized line goes at once too", () => {
  const fade = new InkFade();
  const layer = layerOf();
  fade.preview(layer, LINE, LOOK, 0);
  fade.preview(layer, null, LOOK, 10);
  assert(fade.settle(true, 20, STILL, layer));
  assertEquals([layer.cleared, fade.active], [2, false]);
});

Deno.test("ink fade: a line the board never answers for is let go after the hold", () => {
  const fade = new InkFade();
  const layer = layerOf();
  fade.preview(layer, LINE, LOOK, 0);
  fade.preview(layer, null, LOOK, 100);
  assert(fade.frame(100 + INK_HOLD_MS - 1, MOTION, layer));
  assertFalse(fade.frame(100 + INK_HOLD_MS, MOTION, layer));
  assertEquals([layer.cleared, fade.active], [2, false]);
});

Deno.test("ink fade: a new line while one fades starts whole and the old one is let go", () => {
  const fade = new InkFade();
  const layer = layerOf();
  fade.preview(layer, LINE, LOOK, 0);
  fade.preview(layer, null, LOOK, 10);
  fade.settle(true, 20, MOTION, layer);
  fade.frame(120, MOTION, layer);
  assert(layer.alpha < 1);
  fade.preview(layer, LINE, LOOK, 130);
  assertEquals(layer.alpha, 1);
  assertFalse(fade.active);
  assertFalse(fade.frame(131, MOTION, layer));
  assertEquals(layer.alpha, 1);
});

Deno.test("ink fade: lifting the pen with no line drawn clears the layer and holds nothing", () => {
  const fade = new InkFade();
  const layer = layerOf();
  fade.preview(layer, null, LOOK, 0);
  assertEquals(layer.cleared, 1);
  assertFalse(fade.active);
  // An answer with nothing held changes nothing.
  assertFalse(fade.settle(true, 1, MOTION, layer));
  assertEquals(layer.cleared, 1);
});

Deno.test("ink fade: an answer that comes twice, or after the line went, does nothing", () => {
  const fade = new InkFade();
  const layer = layerOf();
  fade.preview(layer, LINE, LOOK, 0);
  fade.preview(layer, null, LOOK, 10);
  fade.settle(true, 20, MOTION, layer);
  assertFalse(fade.settle(false, 30, MOTION, layer));
  assert(fade.active, "the first answer still fades");
  fade.frame(500, MOTION, layer);
  assertFalse(fade.settle(false, 600, MOTION, layer));
  assertEquals(layer.cleared, 2);
});

Deno.test("hostile: a clock that is not a number, or steps back, never leaves a line on the board", () => {
  for (const bad of NUMERIC_EDGES.filter((edge) => !Number.isFinite(edge))) {
    const held = new InkFade();
    const heldLayer = layerOf();
    held.preview(heldLayer, LINE, LOOK, 0);
    held.preview(heldLayer, null, LOOK, 10);
    held.frame(bad, MOTION, heldLayer);
    assertFalse(held.active, `a held line at time ${bad}`);

    const fading = new InkFade();
    const fadingLayer = layerOf();
    fading.preview(fadingLayer, LINE, LOOK, 0);
    fading.preview(fadingLayer, null, LOOK, 10);
    fading.settle(true, 20, MOTION, fadingLayer);
    fading.frame(bad, MOTION, fadingLayer);
    assertFalse(fading.active, `a fading line at time ${bad}`);
    assertEquals(fadingLayer.alpha, 1);
  }
  // A clock that steps back holds the line whole, never brighter than whole.
  const back = new InkFade();
  const layer = layerOf();
  back.preview(layer, LINE, LOOK, 100);
  back.preview(layer, null, LOOK, 110);
  back.settle(true, 120, MOTION, layer);
  back.frame(50, MOTION, layer);
  assertEquals(layer.alpha, 1);
});

Deno.test("hostile: a curve that answers outside 0 to 1 or not a number stays between whole and gone", () => {
  for (const wild of [(): number => 7, (): number => -3, (): number => Number.NaN]) {
    const fade = new InkFade();
    const layer = layerOf();
    fade.preview(layer, LINE, LOOK, 0);
    fade.preview(layer, null, LOOK, 10);
    fade.settle(true, 20, { swapMs: 200, standard: wild }, layer);
    fade.frame(100, { swapMs: 200, standard: wild }, layer);
    assert(layer.alpha >= 0 && layer.alpha <= 1, `alpha ${layer.alpha}`);
  }
});

Deno.test("hostile: a line of no points or one point draws nothing and never throws", () => {
  const fade = new InkFade();
  const layer = layerOf();
  fade.preview(layer, [], LOOK, 0);
  fade.preview(layer, [{ x: 1, y: 1, pressure: 0.5 }], LOOK, 1);
  assertEquals(layer.cleared, 2);
});
