/**
 * @module
 * A group across the 35% level of detail swap (#1838, open question 51): a group draws nothing of
 * its own at any distance, takes no press and casts no lift, so there is nothing for the swap to
 * move; its members swap, it does not.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { NO_STYLE } from "@notorious/model/blocks";
import { FALLBACK_THEME, type SceneBlock, type ShapePen } from "@notorious/canvas/plugin";
import { GROUP_DRAWING } from "../src/groupDrawing.ts";

/**
 * A group block with the stated size.
 */
function group(w: number, h: number): SceneBlock {
  return {
    id: "g1",
    kind: "group",
    x: 0,
    y: 0,
    w,
    h,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    style: NO_STYLE,
    z: "",
    locked: false,
    lockedBy: null,
  };
}

/**
 * A pen that counts every call made on it.
 */
function countingPen(): { readonly pen: ShapePen; readonly calls: () => number } {
  let calls = 0;
  const pen: ShapePen = {
    rect: () => (calls++, pen),
    roundRect: () => (calls++, pen),
    circle: () => (calls++, pen),
    ellipse: () => (calls++, pen),
    poly: () => (calls++, pen),
    moveTo: () => (calls++, pen),
    lineTo: () => (calls++, pen),
    fill: () => (calls++, pen),
    stroke: () => (calls++, pen),
  };
  return { pen, calls: () => calls };
}

Deno.test("group swap: it draws nothing far out or close, so the swap has nothing to move", () => {
  for (const far of [false, true]) {
    const { pen, calls } = countingPen();
    GROUP_DRAWING.drawShape(pen, group(400, 300), 300, FALLBACK_THEME, far);
    assertEquals(calls(), 0, `a group draws ${far ? "far" : "close"} marks`);
  }
});

Deno.test("group swap: it lays out no words and casts no lift", () => {
  const look = GROUP_DRAWING.textLook(group(400, 300), FALLBACK_THEME);
  assertEquals(look.title, null);
  assertEquals(look.body, null);
  assertEquals(GROUP_DRAWING.lift?.(group(400, 300), FALLBACK_THEME) ?? null, null);
});

Deno.test("group swap: it is never hit, at any size or reach", () => {
  for (const size of [0, 1, 1e9, Number.NaN, -5]) {
    for (const reach of [0, 6, Number.NaN]) {
      assert(GROUP_DRAWING.hits?.(group(size, size), { x: 0, y: 0 }, reach) === false);
    }
  }
});
