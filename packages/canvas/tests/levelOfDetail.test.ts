import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import {
  BAR_TEXT_SIZE,
  type BlockForm,
  blockForm,
  CLOSE_ZOOM,
  FAR_HEIGHT,
  FAR_ZOOM,
  layerDraws,
  STEP_DOWN,
  textForm,
} from "../src/levelOfDetail.ts";

Deno.test("level of detail: each form starts at its threshold", () => {
  // Far by height on screen, or by zoom.
  assertEquals(blockForm(FAR_HEIGHT - 0.01, 0.25), "far");
  assertEquals(blockForm(FAR_HEIGHT, 0.25), "middle");
  assertEquals(blockForm(500, FAR_ZOOM - 0.001), "far");
  assertEquals(blockForm(500, FAR_ZOOM), "middle");
  // Close from the card layer's zoom, whatever the height.
  assertEquals(blockForm(500, CLOSE_ZOOM - 0.001), "middle");
  assertEquals(blockForm(500, CLOSE_ZOOM), "close");
  assertEquals(blockForm(1, CLOSE_ZOOM), "close");
  assertEquals(blockForm(500, 4), "close");
});

Deno.test("level of detail: a form steps down only below 90% of its threshold", () => {
  // Up at the threshold, down at STEP_DOWN of it.
  assertEquals(blockForm(FAR_HEIGHT * 0.95, 0.25, "middle"), "middle");
  assertEquals(blockForm(FAR_HEIGHT * STEP_DOWN - 0.01, 0.25, "middle"), "far");
  assertEquals(blockForm(FAR_HEIGHT * 0.95, 0.25, "far"), "far");
  assertEquals(blockForm(500, FAR_ZOOM * 0.95, "middle"), "middle");
  assertEquals(blockForm(500, FAR_ZOOM * STEP_DOWN - 0.001, "middle"), "far");
  assertEquals(blockForm(500, CLOSE_ZOOM * 0.95, "close"), "close");
  assertEquals(blockForm(500, CLOSE_ZOOM * STEP_DOWN - 0.001, "close"), "middle");
  assertEquals(blockForm(500, CLOSE_ZOOM * 0.95, "middle"), "middle");
  // Coming down from close keeps the middle's own step down too.
  assertEquals(blockForm(FAR_HEIGHT * 0.95, 0.25, "close"), "middle");
});

Deno.test("level of detail: a zoom hovering at a threshold never flickers", () => {
  // A zoom that wobbles 5% either side of each threshold, many times over, changes form once.
  for (const threshold of [FAR_ZOOM, CLOSE_ZOOM]) {
    let form: BlockForm = blockForm(500, threshold * 1.05);
    const changes: BlockForm[] = [];
    for (let step = 0; step < 200; step++) {
      const zoom = threshold * (step % 2 === 0 ? 0.95 : 1.05);
      const next = blockForm(500, zoom, form);
      if (next !== form) changes.push(next);
      form = next;
    }
    assertEquals(changes, [], `at ${threshold}`);
  }
});

Deno.test("level of detail: sizes and zooms that are not numbers are the smallest", () => {
  for (const value of [Number.NaN, 0, -0, -1, Number.NEGATIVE_INFINITY]) {
    assertEquals(blockForm(value, 0.25), "far", `height ${value}`);
    assertEquals(blockForm(500, value), "far", `zoom ${value}`);
    assertEquals(textForm(value), "bars", `text ${value}`);
    assertEquals(textForm(value, "glyphs"), "bars", `text ${value} after glyphs`);
  }
  // An endless block is as tall as any; an endless zoom is as close as any.
  assertEquals(blockForm(Number.POSITIVE_INFINITY, 0.25), "middle");
  assertEquals(blockForm(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY), "close");
  assertEquals(textForm(Number.POSITIVE_INFINITY), "glyphs");
  for (const value of NUMERIC_EDGES) {
    const form = blockForm(value, value);
    assert(form === "far" || form === "middle" || form === "close", String(value));
  }
});

Deno.test("level of detail: text under 4 pixels on screen is drawn as bars", () => {
  assertEquals(textForm(BAR_TEXT_SIZE - 0.01), "bars");
  assertEquals(textForm(BAR_TEXT_SIZE), "glyphs");
  // A 14 unit note's text: bars at 25%, glyphs at 30%.
  assertEquals(textForm(14 * 0.25), "bars");
  assertEquals(textForm(14 * 0.3), "glyphs");
  // Glyphs stay down to 90% of the threshold, bars until it.
  assertEquals(textForm(BAR_TEXT_SIZE * 0.95, "glyphs"), "glyphs");
  assertEquals(textForm(BAR_TEXT_SIZE * STEP_DOWN - 0.01, "glyphs"), "bars");
  assertEquals(textForm(BAR_TEXT_SIZE * 0.95, "bars"), "bars");
});

Deno.test("level of detail: the card layer keeps drawing down to 90% of its zoom", () => {
  const draws = (zoom: number) => zoom >= CLOSE_ZOOM;
  assertEquals(layerDraws(draws, CLOSE_ZOOM, false), true);
  assertEquals(layerDraws(draws, CLOSE_ZOOM * 0.95, false), false);
  assertEquals(layerDraws(draws, CLOSE_ZOOM * 0.95, true), true);
  assertEquals(layerDraws(draws, CLOSE_ZOOM * STEP_DOWN - 0.001, true), false);
  for (const zoom of [Number.NaN, 0, -1, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assertEquals(layerDraws(draws, zoom, true), draws(zoom), String(zoom));
  }
});
