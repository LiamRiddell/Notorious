/**
 * @module
 * Visual pass row V2 (#1872, #3453): the board's dots are 1.5 pixels at the `canvas-dot` token on
 * the `canvas` token, holding 1.3 to 1, at 25%, 100% and 400% in both themes. The grid is the
 * host's CSS background, so it is read from the CSS the scene writes, which carries the token by
 * name (the theme switch repaints it with no work of the grid's), and the tokens' own values are
 * held here.
 */
import { assert, assertEquals } from "@std/assert";
import { gridBackground, gridColor } from "../../packages/canvas/src/gridBackground.ts";
import { COLOR_TOKENS } from "../../packages/ui/src/colorTokens.ts";

/**
 * The relative luminance of 0xRRGGBB.
 */
function luminance(color: string): number {
  const channels = [1, 3, 5].map((start) => parseInt(color.slice(start, start + 2), 16) / 255);
  const [red = 0, green = 0, blue = 0] = channels.map((value) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  );
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/**
 * The contrast ratio of two colors.
 */
function contrast(one: string, other: string): number {
  const [high, low] = [luminance(one), luminance(other)].sort((first, second) => second - first);
  return ((high ?? 0) + 0.05) / ((low ?? 0) + 0.05);
}

Deno.test("grid dots (V2): 1.5 pixels at the canvas-dot token at 25%, 100% and 400%", () => {
  for (const zoom of [0.25, 1, 4]) {
    const grid = gridBackground("dots", { x: 0, y: 0, zoom }, gridColor(false));
    const layers = grid.image.split("radial-gradient(").length - 1;
    assert(layers >= 1, `a dot layer at ${zoom}`);
    // A 0.75 pixel radius at full strength is a 1.5 pixel dot, whatever the zoom.
    assert(
      grid.image.includes("var(--canvas-dot) 0.75px"),
      `${zoom}: ${grid.image}`,
    );
    assert(!grid.image.includes("linear-gradient"), "dots, not lines");
  }
});

Deno.test("grid dots (V2): the dot token holds 1.3 to 1 on the canvas token in both themes", () => {
  assertEquals(COLOR_TOKENS["canvas-dot"], {
    light: "#d4d3cf",
    dark: "#2b2b30",
  });
  for (const theme of ["light", "dark"] as const) {
    const ratio = contrast(
      COLOR_TOKENS["canvas-dot"][theme],
      COLOR_TOKENS["canvas"][theme],
    );
    assert(ratio >= 1.3, `${theme}: ${ratio.toFixed(2)} to 1`);
  }
});

Deno.test("grid dots (V2): a camera that is not finite or a style that is none draws no dot", () => {
  const hostile = [
    { x: Number.NaN, y: 0, zoom: 1 },
    { x: 0, y: Number.POSITIVE_INFINITY, zoom: 1 },
    { x: 0, y: 0, zoom: 0 },
    { x: 0, y: 0, zoom: -1 },
  ];
  for (const camera of hostile) {
    assertEquals(
      gridBackground("dots", camera, gridColor(false)).image,
      "none",
    );
  }
  assertEquals(gridBackground("none", { x: 0, y: 0, zoom: 1 }).image, "none");
});
