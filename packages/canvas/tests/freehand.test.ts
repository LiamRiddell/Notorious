/**
 * @module
 * The canvas's freehand outline (#167, ADR-0106): perfect-freehand behind the canvas's own
 * `freehandOutline`, which the scene's live line under the pen and the drawings plugin's drawing
 * both fill (ADR-0390). A line's outline surrounds it, a dot is a dot, and nothing it is handed (no
 * points, broken numbers, a width that is no size) breaks it.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { freehandOutline, measuredPressure } from "../src/freehand.ts";

Deno.test("freehand: a line's outline surrounds it, a dot is a dot, nothing draws nothing", () => {
  const outline = freehandOutline(
    [{ x: 0, y: 0, pressure: 0.5 }, { x: 100, y: 0, pressure: 0.5 }],
    { width: 8, pressure: false, highlighter: false, done: true },
  );
  assert(outline.length >= 6 && outline.length % 2 === 0);
  const ys = outline.filter((_, at) => at % 2 === 1);
  assert(Math.min(...ys) < 0 && Math.max(...ys) > 0, "the outline goes round the line");
  assert(ys.every((y) => Math.abs(y) <= 8), "within the width");
  const dot = freehandOutline([{ x: 5, y: 5, pressure: 0.5 }], {
    width: 6,
    pressure: false,
    highlighter: false,
    done: true,
  });
  assert(dot.length >= 6, "a dot");
  assertEquals(
    freehandOutline([], { width: 4, pressure: false, highlighter: false, done: true }),
    [],
  );
  for (const width of [0, -1, Number.NaN, Infinity]) {
    assertEquals(
      freehandOutline([{ x: 0, y: 0, pressure: 0.5 }], {
        width,
        pressure: false,
        highlighter: false,
        done: true,
      }),
      [],
      String(width),
    );
  }
  // Points that are not finite are left out; the rest still draw.
  const broken = freehandOutline(
    [{ x: Number.NaN, y: 0, pressure: 0.5 }, { x: 0, y: Infinity, pressure: 0.5 }, {
      x: 1,
      y: 1,
      pressure: Number.NaN,
    }],
    { width: 4, pressure: true, highlighter: false, done: true },
  );
  assert(broken.every(Number.isFinite));
  assert(measuredPressure([{ x: 0, y: 0, pressure: 0.8 }]));
  assertFalse(measuredPressure([{ x: 0, y: 0, pressure: 0.5 }]));
});
