/**
 * @module
 * Which blocks a rectangle takes (#162): the touch rule of the ordinary marquee, a frame only
 * when held whole, and the precise rule of a long press, 90 percent of a block's box, exactly 90
 * included; a block with no area, a rectangle with no area and values that cannot be measured.
 */
import { assert, assertAlmostEquals, assertEquals, assertFalse } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { AREA_MODES, areaTakes, coveredShare, holds, PRECISE_SHARE, touches } from "../blocks.ts";

const BLOCK = { x: 100, y: 100, w: 100, h: 100 };

Deno.test("area rules: touch takes a card it touches, edges included, and a frame held whole", () => {
  assert(areaTakes("touch", "touch", { x: 0, y: 0, w: 101, h: 101 }, BLOCK));
  assert(areaTakes("touch", "touch", { x: 0, y: 0, w: 100, h: 100 }, BLOCK), "an edge touches");
  assertFalse(areaTakes("touch", "touch", { x: 0, y: 0, w: 99, h: 99 }, BLOCK));
  assertFalse(areaTakes("touch", "contain", { x: 0, y: 0, w: 150, h: 150 }, BLOCK));
  assert(areaTakes("touch", "contain", { x: 100, y: 100, w: 100, h: 100 }, BLOCK));
  assert(touches({ x: 0, y: 0, w: 1, h: 1 }, { x: 1, y: 1, w: 1, h: 1 }));
  assert(holds(BLOCK, BLOCK));
});

Deno.test("area rules: precise takes 90 percent and more, and never 2 units of overlap", () => {
  assertEquals(PRECISE_SHARE, 0.9);
  assertEquals(AREA_MODES, ["touch", "precise"]);
  // Exactly 90 percent: 90 of the block's 100 units across, all of it down.
  const ninety = { x: 110, y: 0, w: 500, h: 500 };
  assertAlmostEquals(coveredShare(ninety, BLOCK), 0.9);
  assert(areaTakes("precise", "touch", ninety, BLOCK));
  assertFalse(areaTakes("precise", "touch", { x: 111, y: 0, w: 500, h: 500 }, BLOCK));
  assertFalse(areaTakes("precise", "touch", { x: 0, y: 0, w: 102, h: 102 }, BLOCK));
  assert(areaTakes("precise", "touch", { x: 0, y: 0, w: 200, h: 195 }, BLOCK), "95 percent");
  // The rule applies to every kind alike, a frame included.
  assert(areaTakes("precise", "contain", { x: 105, y: 100, w: 100, h: 100 }, BLOCK));
});

Deno.test("area rules: a block with no area is in only when held; an area of none takes nothing", () => {
  const line = { x: 10, y: 10, w: 0, h: 50 };
  assertEquals(coveredShare({ x: 0, y: 0, w: 20, h: 100 }, line), 1);
  assertEquals(coveredShare({ x: 0, y: 0, w: 20, h: 30 }, line), 0);
  assertFalse(areaTakes("touch", "touch", { x: 150, y: 150, w: 0, h: 0 }, BLOCK));
  assertFalse(areaTakes("precise", "touch", { x: 150, y: 150, w: 0, h: 0 }, BLOCK));
});

Deno.test("area rules: hostile: values that cannot be measured take nothing", () => {
  for (const value of [...NUMERIC_EDGES, NaN, Infinity, -Infinity, -1]) {
    const area = { x: 0, y: 0, w: value, h: 500 };
    for (const mode of AREA_MODES) {
      const taken = areaTakes(mode, "touch", area, BLOCK);
      if (!(Number.isFinite(value) && value >= 0)) assertFalse(taken, `${mode} ${value}`);
    }
    assertFalse(
      areaTakes("precise", "touch", { x: 0, y: 0, w: 500, h: 500 }, { ...BLOCK, h: NaN }),
    );
  }
});
