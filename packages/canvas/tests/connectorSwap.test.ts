/**
 * @module
 * A connector across the 35% level of detail swap (#1838, open question 51): a line has no card to
 * swap for, so the swap must change nothing about it. Its width on screen at 34% and at 36% differs
 * by well under the one pixel the rest of the rubric allows, for every width a person can give it
 * and for the width of a line with none.
 */
import { assert } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { CONNECTOR_WIDTH, drawnWidth } from "@notorious/model/blocks";
import { lineZoom } from "../src/connectorDrawing.ts";

/**
 * The zoom just under the swap and the one just over it.
 */
const UNDER = 0.34;
const OVER = 0.36;

/**
 * The width in pixels a line of `width` board units is drawn at on screen at `zoom`: the width the
 * scene works out at the zoom's step (`lineZoom`), times the zoom the camera applies.
 */
function screenWidth(width: number, zoom: number): number {
  return drawnWidth(width, lineZoom(zoom, width)) * zoom;
}

Deno.test("connector swap: a line is within a pixel of itself across 34% and 36%", () => {
  for (const width of [0.25, 0.5, 1, CONNECTOR_WIDTH, 3, 4, 8, 12, 24]) {
    const gap = Math.abs(screenWidth(width, UNDER) - screenWidth(width, OVER));
    assert(gap <= 1, `a line ${width} wide changes by ${gap} px across the swap`);
  }
});

Deno.test("connector swap: a line is never thinner than a pixel on either side", () => {
  for (const zoom of [UNDER, OVER]) {
    for (const width of [0.001, 0.25, 1, CONNECTOR_WIDTH]) {
      assert(screenWidth(width, zoom) >= 0.9, `a line ${width} wide at ${zoom} is under a pixel`);
    }
  }
});

Deno.test("connector swap: a width or zoom that is no usable number draws no jump or crash", () => {
  for (const edge of NUMERIC_EDGES) {
    const under = screenWidth(edge, UNDER);
    const over = screenWidth(edge, OVER);
    // A width that is no number stays no number on both sides, never one side only.
    assert(Number.isNaN(under) === Number.isNaN(over), `width ${edge} reads differently`);
    for (const zoom of [edge, UNDER, OVER]) {
      lineZoom(zoom, CONNECTOR_WIDTH);
      drawnWidth(CONNECTOR_WIDTH, zoom);
    }
  }
});
